/* The voice server's small rules, kept apart from Cloudflare's runtime so they can be tested on their own. */

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const NAME_RE = /^[\p{L}\p{N} .'-]{1,30}$/u;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
const ORIGIN_RE = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/;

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

/** "id:Name:gender, ..." -> [{ id, name, gender }]; anything odd is left out, at most 40 voices */
export function parseVoices(str) {
  const out = [];
  for (const entry of String(str == null ? '' : str).split(',')) {
    const [id = '', name = '', gender = ''] = entry.split(':').map(x => x.trim());
    if (!ID_RE.test(id) || out.some(v => v.id === id)) continue;
    const nm = name || id;
    if (!NAME_RE.test(nm)) continue;
    out.push({ id, name: nm, gender: gender === 'female' || gender === 'male' ? gender : '' });
    if (out.length >= 40) break;
  }
  return out;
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

/** a line to voice: spaces tidied; empty text, markup, control characters and over-long text are refused */
export function cleanText(s, max) {
  if (typeof s !== 'string') return { error: 'input', message: 'There is no text to voice.' };
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return { error: 'input', message: 'There is no text to voice.' };
  if (/[<>]/.test(t)) return { error: 'input', message: 'The text can\'t contain < or >.' };
  if (/[\u0000-\u001f\u007f-\u009f]/.test(t)) return { error: 'input', message: 'The text contains characters that can\'t be voiced.' };
  if (t.length > max) return { error: 'input', message: 'One request can voice at most ' + max + ' characters.' };
  return { text: t };
}

/** an optional language like en-US, pt-BR or sv */
export function cleanLang(v) {
  if (v === undefined || v === null || v === '') return { lang: '' };
  if (typeof v !== 'string' || !LANG_RE.test(v)) return { error: 'input', message: 'The language should look like en-US.' };
  return { lang: v };
}
