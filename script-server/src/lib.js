/* The script server's small rules, kept apart from Cloudflare's runtime so they can be tested on their own. */

const ORIGIN_RE = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,60}(?:\/[a-z0-9][a-z0-9._:-]{0,80})?$/i;
const ROLES = new Set(['system', 'user', 'assistant']);
const EFFORTS = new Set(['low', 'medium', 'high']);
export const DEFAULT_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
export const MAX_MESSAGES = 12;

const v4ok = s => s.split('.').every(p => /^\d{1,3}$/.test(p) && +p <= 255);
/** IPv6 -> its 8 groups (lowercase, no leading zeros), or null */
function v6groups(s) {
  let tail = [];
  const v4 = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);         // ...:1.2.3.4 at the end counts as two groups
  if (v4) {
    if (!v4ok(v4[2])) return null;
    const b = v4[2].split('.').map(Number);
    tail = [((b[0] << 8) | b[1]).toString(16), ((b[2] << 8) | b[3]).toString(16)];
    s = v4[1].endsWith('::') ? v4[1] : v4[1].slice(0, -1);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = h => (h ? h.split(':') : []);
  const left = part(halves[0]), right = part(halves.length === 2 ? halves[1] : '').concat(tail);
  if (![...left, ...right].every(g => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  let groups;
  if (halves.length === 2) {
    const fill = 8 - left.length - right.length;
    if (fill < 1) return null;
    groups = [...left, ...Array(fill).fill('0'), ...right];
  } else groups = left.concat(tail);
  if (groups.length !== 8) return null;
  return groups.map(g => parseInt(g, 16).toString(16));
}
/** whose allowance a request counts against: an IPv4 address, or an IPv6 /64 network (one home or phone) */
export function ipKey(ip) {
  let s = String(ip == null ? '' : ip).trim();
  const pct = s.indexOf('%'); if (pct >= 0) s = s.slice(0, pct);
  if (!s) return 'unknown';
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) return v4ok(s) ? s : 'unknown';
  if (!s.includes(':')) return 'unknown';
  const g = v6groups(s);
  if (!g) return 'unknown';
  if (g.slice(0, 5).every(x => x === '0') && g[5] === 'ffff') {      // an IPv4 address written as IPv6
    const a = parseInt(g[6], 16), b = parseInt(g[7], 16);
    return [a >> 8, a & 255, b >> 8, b & 255].join('.');
  }
  return g.slice(0, 4).join(':');
}

/* days run on UTC; the allowance starts again at midnight UTC */
export const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
export function nextReset(ms) {
  const d = new Date(ms);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
}

/** a whole number from the settings, kept between min and max; anything else gives the safe default */
export function num(str, def, min, max) {
  const s = String(str == null ? '' : str).trim();
  if (!/^\d{1,15}$/.test(s)) return def;
  return Math.min(max, Math.max(min, parseInt(s, 10)));
}

/** "https://a.example, null" -> the exact origins allowed to use the server */
export function origins(str) {
  return String(str == null ? '' : str).split(',').map(x => x.trim().replace(/\/+$/, ''))
    .filter(x => x === 'null' || ORIGIN_RE.test(x));
}
export const originAllowed = (origin, list) => typeof origin === 'string' && origin !== '' && list.includes(origin);

/** "openai/gpt-oss-120b, openai/gpt-oss-20b" -> the models the app may use (at most 8); none valid -> the defaults */
export function parseModels(str) {
  const out = [];
  for (const m of String(str == null ? '' : str).split(',').map(x => x.trim())) {
    if (MODEL_RE.test(m) && !out.includes(m)) out.push(m);
    if (out.length >= 8) break;
  }
  return out.length ? out : DEFAULT_MODELS.slice();
}

const reasoning = model => /^openai\/gpt-oss/.test(model);
const fmt = n => n.toLocaleString('en-US');

/** The app's request, checked and rebuilt from the allowed fields only (nothing else ever reaches Groq).
    cfg: { models, maxChars, maxTokens }. Returns { chat, chars } or { error: 'input' | 'too_big' | 'model', message }. */
export function cleanChat(body, cfg) {
  const bad = message => ({ error: 'input', message });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('That request couldn\'t be read.');
  let model = cfg.models[0];
  if (body.model !== undefined) {
    if (typeof body.model !== 'string' || !cfg.models.includes(body.model)) return { error: 'model', message: 'The model ' + String(body.model).slice(0, 60) + ' isn\'t available on this script server.' };
    model = body.model;
  }
  const ms = body.messages;
  if (!Array.isArray(ms) || !ms.length) return bad('There is no text to write about.');
  if (ms.length > MAX_MESSAGES) return bad('That request has too many parts.');
  const messages = []; let chars = 0, asked = false;
  for (const m of ms) {
    if (!m || typeof m !== 'object' || !ROLES.has(m.role) || typeof m.content !== 'string') return bad('That request couldn\'t be read.');
    messages.push({ role: m.role, content: m.content });
    chars += m.content.length;
    if (m.role === 'user' && m.content.trim()) asked = true;
  }
  if (!asked) return bad('There is no text to write about.');
  if (chars > cfg.maxChars) return { error: 'too_big', message: 'That text is too long for one request (at most ' + fmt(cfg.maxChars) + ' characters).' };
  const t = body.temperature, want = body.max_completion_tokens !== undefined ? body.max_completion_tokens : body.max_tokens;
  const chat = {
    model, messages, stream: true,
    temperature: typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= 2 ? t : 0.7,
    max_completion_tokens: Number.isInteger(want) && want >= 1 ? Math.min(want, cfg.maxTokens) : Math.min(4096, cfg.maxTokens)
  };
  if (reasoning(model)) {
    if (EFFORTS.has(body.reasoning_effort)) chat.reasoning_effort = body.reasoning_effort;
    chat.include_reasoning = false;
  }
  return { chat, chars };
}

/** Groq's own message for the app: no organisation id, links, markup, control characters or anything like a key */
export function tidy(m) {
  return String(m == null ? '' : m)
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/gsk_[A-Za-z0-9]+/g, '[key]')
    .replace(/\s*in organization `[^`]*`/g, '')
    .replace(/\s*service tier `[^`]*`/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s*Need more tokens\?/g, '')
    .replace(/\s*\b(?:Visit|Upgrade)\b[^.]*\.?/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 300);
}
