/* Doomscroll Lectures script server (Cloudflare Workers).

   The app's best scripts are written by big open AI models (OpenAI's open-weight GPT-OSS) on Groq. Groq needs an API
   key, and a key put inside a web page can be copied by anyone, so the key lives here instead, as an encrypted
   Cloudflare secret (GROQ_API_KEY), and the app asks this server to write one part of a script at a time.

   - Only the app may use it: requests must come from one of ALLOWED_ORIGINS (the app's web address). Browsers enforce
     this; scripts can fake it, which is why the allowance below is what really protects the account.
   - A daily allowance: DAILY_REQUESTS_PER_PERSON requests per person (an IPv4 address, or an IPv6 /64 network) and
     DAILY_REQUESTS_TOTAL for everyone together. A request is counted before Groq is asked and given back if Groq
     couldn't write it. Counts are kept in a Durable Object under a salted fingerprint that changes every day;
     addresses are never stored, and yesterday's counts are deleted.
   - Only chat requests, only the listed MODELS, at most MAX_CHARS_PER_REQUEST characters and MAX_OUTPUT_TOKENS tokens:
     the request is rebuilt from the allowed fields, so nothing else of Groq's can be reached through it.
   - Nothing is logged and no text is kept: Groq's answer is streamed straight back to the app.
   - Groq's own error messages reach the app only tidied (no organisation id or links), and the key is never in any
     answer. */
import { DurableObject } from 'cloudflare:workers';
import { ipKey, dayOf, nextReset, num, origins, originAllowed, parseModels, cleanChat, tidy } from './lib.js';

const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
const MAX_BODY = 256 * 1024, ERR_MAX = 16 * 1024, FIRST_BYTE_MS = 90000;
const SAFE = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000'
};

function settings(env) {
  return {
    key: typeof env.GROQ_API_KEY === 'string' ? env.GROQ_API_KEY.trim() : '',
    origins: origins(env.ALLOWED_ORIGINS),
    perPerson: num(env.DAILY_REQUESTS_PER_PERSON, 20, 0, 100000),
    total: num(env.DAILY_REQUESTS_TOTAL, 190, 0, 10000000),
    maxChars: num(env.MAX_CHARS_PER_REQUEST, 40000, 500, 200000),
    maxTokens: num(env.MAX_OUTPUT_TOKENS, 8192, 256, 65536),
    models: parseModels(env.MODELS)
  };
}
const EXPOSE = 'X-Scripts-Left, X-Scripts-Reset, Retry-After, x-ratelimit-reset-tokens, x-ratelimit-reset-requests';
const cors = origin => ({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': EXPOSE, Vary: 'Origin' });
const json = (status, obj, extra) => new Response(JSON.stringify(obj), { status, headers: { ...SAFE, 'Content-Type': 'application/json', ...(extra || {}) } });
const fail = (status, code, message, extra, more) => json(status, { error: { code, message, ...(more || {}) } }, extra);
const stubOf = env => env.ALLOWANCE.get(env.ALLOWANCE.idFromName('global'));
const whoOf = request => ipKey(request.headers.get('CF-Connecting-IP'));

/** the body as text, or null when it is bigger than max (stops reading as soon as it is); throws on broken UTF-8 */
async function readCapped(stream, max) {
  if (!stream) return '';
  const reader = stream.getReader(), parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch (e) { /* already closed */ } return null; }
    parts.push(value);
  }
  const all = new Uint8Array(size); let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(all);
}

const MSG = {
  limit: 'You have used today\'s free AI scripts. They come back at midnight UTC; until then the app\'s other script writers take over.',
  closed: 'Today\'s free AI scripts are used up for everyone. They come back at midnight UTC; until then the app\'s other script writers take over.',
  busy: 'The AI script writer is busy. Trying again in a moment usually works.',
  config: 'The AI script writer isn\'t set up on this server yet (its Groq key is missing or not working).'
};
/* Groq's refusal, as the app understands it (the same status codes and words Groq uses), tidied */
async function fromGroq(res, c) {
  const st = res.status;
  let e = {};
  try { const b = JSON.parse(await readCapped(res.body, ERR_MAX) || ''); if (b && b.error && typeof b.error === 'object') e = b.error; } catch (x) { e = {}; }
  const msg = tidy(typeof e.message === 'string' ? e.message : '');
  const pass = {}, ra = (res.headers.get('Retry-After') || '').trim();
  if (/^\d{1,6}$/.test(ra)) pass['Retry-After'] = ra;
  for (const h of ['x-ratelimit-reset-tokens', 'x-ratelimit-reset-requests']) {
    const v = (res.headers.get(h) || '').trim(); if (/^[\dhms.]{1,20}$/.test(v)) pass[h] = v;
  }
  if (st === 401 || st === 403) return fail(503, 'not_set_up', MSG.config, c);
  if (st === 429) return fail(429, 'rate_limit_exceeded', msg || 'Groq\'s free limit is used up for now.', { ...c, ...pass });
  if (st === 413) return fail(413, 'request_too_large', msg || 'The text is too long for one request.', c);
  if (st === 404) return fail(404, 'model_not_found', msg || 'That model isn\'t available.', c);
  if (st >= 500) return fail(502, 'busy', MSG.busy, { ...c, ...(pass['Retry-After'] ? { 'Retry-After': pass['Retry-After'] } : {}) });
  return fail(400, 'input', msg || 'Groq couldn\'t write this.', c);
}

async function write(request, env, cfg, c) {
  if (!cfg.key) return fail(503, 'not_set_up', MSG.config, c);
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return fail(415, 'input', 'Send the request as JSON.', c);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return fail(413, 'too_big', 'That request is too big.', c);
  let raw;
  try { raw = await readCapped(request.body, MAX_BODY); } catch (e) { return fail(400, 'input', 'That request couldn\'t be read.', c); }
  if (raw === null) return fail(413, 'too_big', 'That request is too big.', c);
  let body = null;
  try { body = JSON.parse(raw); } catch (e) { body = null; }
  const r0 = cleanChat(body, cfg);
  if (r0.error === 'model') return fail(404, 'model_not_found', r0.message, c);
  if (r0.error === 'too_big') return fail(413, 'too_big', r0.message, c);
  if (r0.error) return fail(400, 'input', r0.message, c);

  const now = Date.now(), day = dayOf(now), resetsAt = nextReset(now), ip = whoOf(request);
  const stub = stubOf(env);
  const r = await stub.reserve({ day, ip, perPerson: cfg.perPerson, total: cfg.total });
  if (!r.ok) {
    const wait = String(Math.max(1, Math.ceil((Date.parse(resetsAt) - now) / 1000)));
    return fail(429, r.why === 'limit' ? 'person_limit' : 'total_limit', MSG[r.why], { ...c, 'Retry-After': wait }, { left: r.left, resets_at: resetsAt });
  }
  const giveBack = () => stub.refund({ day, ip });
  let res;
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), FIRST_BYTE_MS);    // only until Groq starts answering
  try {
    res = await fetch(GROQ, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfg.key, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(r0.chat),
      signal: ac.signal
    });
  } catch (e) {
    await giveBack();
    return fail(502, 'busy', MSG.busy, c);
  } finally { clearTimeout(timer); }
  if (!res.ok) {
    await giveBack();
    return fromGroq(res, c);
  }
  return new Response(res.body, { status: 200, headers: { ...SAFE, ...c, 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Scripts-Left': String(r.left), 'X-Scripts-Reset': resetsAt } });
}

async function info(request, env, cfg, c) {
  const now = Date.now();
  const p = await stubOf(env).peek({ day: dayOf(now), ip: whoOf(request), perPerson: cfg.perPerson, total: cfg.total });
  return json(200, { v: 1, ready: !!cfg.key, models: cfg.models, perPerson: cfg.perPerson, left: p.left, open: p.open, maxChars: cfg.maxChars, maxTokens: cfg.maxTokens, resetsAt: nextReset(now) }, c);
}

function frontPage(cfg) {
  const lines = cfg.key ? [
    'Doomscroll Lectures script server: ready.',
    'It writes scripts for the app with Groq (models: ' + cfg.models.join(', ') + '). Nothing that is written is kept here.',
    'Daily allowance: ' + cfg.perPerson + ' requests per person, ' + cfg.total + ' for everyone together (it starts again at midnight UTC).',
    'At most ' + cfg.maxChars + ' characters and ' + cfg.maxTokens + ' answer tokens per request.',
    'App addresses allowed: ' + (cfg.origins.join(', ') || 'none: add the app\'s address to ALLOWED_ORIGINS')
  ] : [
    'Doomscroll Lectures script server: not set up yet.',
    'Add your Groq API key as the secret GROQ_API_KEY',
    '(Cloudflare dashboard: Workers & Pages, this Worker, Settings, Variables and Secrets), then reload this page.'
  ];
  return new Response(lines.join('\n') + '\n', { status: 200, headers: { ...SAFE, 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function handle(request, env) {
  const cfg = settings(env), path = new URL(request.url).pathname, method = request.method;
  if (path === '/') return method === 'GET' || method === 'HEAD' ? frontPage(cfg) : fail(405, 'method', 'Not allowed.', { Allow: 'GET' });
  if (path !== '/v1/chat' && path !== '/v1/info') return fail(404, 'not_found', 'There is nothing here.');
  const origin = request.headers.get('Origin');
  const allowed = originAllowed(origin, cfg.origins) ? origin : null;
  if (method === 'OPTIONS') {
    if (!allowed) return new Response(null, { status: 403, headers: { ...SAFE, Vary: 'Origin' } });
    return new Response(null, { status: 204, headers: { ...SAFE, ...cors(allowed), 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  if (!allowed) return fail(403, 'origin', 'This script server only works inside Doomscroll Lectures.', { Vary: 'Origin' });
  const c = cors(allowed);
  if (path === '/v1/info') return method === 'GET' ? info(request, env, cfg, c) : fail(405, 'method', 'Not allowed.', { ...c, Allow: 'GET' });
  return method === 'POST' ? write(request, env, cfg, c) : fail(405, 'method', 'Not allowed.', { ...c, Allow: 'POST' });
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch (e) { return fail(503, 'busy', 'The script server had a problem. Try again in a moment.'); }
  }
};

/* The daily counts: one table of (day, fingerprint, requests) plus a row '*' for everyone together.
   A fingerprint is an HMAC of the day and the person's address with a random secret made here once, so the
   same person gets a different, unlinkable fingerprint every day, and nobody can work back to an address. */
const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array(s.match(/../g).map(h => parseInt(h, 16)));
export class Allowance extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.day = '';
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec('CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, who)) WITHOUT ROWID');
      this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
      let salt = (this.sql.exec("SELECT v FROM meta WHERE k = 'salt'").toArray()[0] || {}).v;
      if (!salt) { salt = hex(crypto.getRandomValues(new Uint8Array(32))); this.sql.exec("INSERT INTO meta (k, v) VALUES ('salt', ?)", salt); }
      this.mac = await crypto.subtle.importKey('raw', unhex(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    });
  }
  async fingerprint(day, ip) {
    return hex(new Uint8Array(await crypto.subtle.sign('HMAC', this.mac, new TextEncoder().encode(day + '|' + ip))));
  }
  /* days only move forward: a late request from just before midnight counts towards the new day */
  today(day) {
    if (!this.day || day > this.day) { this.sql.exec('DELETE FROM usage WHERE day < ?', day); this.day = day; }
    return this.day;
  }
  used(day, who) { return (this.sql.exec('SELECT n FROM usage WHERE day = ? AND who = ?', day, who).toArray()[0] || { n: 0 }).n; }
  add(day, who, k) {
    if (k >= 0) this.sql.exec('INSERT INTO usage (day, who, n) VALUES (?, ?, ?) ON CONFLICT (day, who) DO UPDATE SET n = n + excluded.n', day, who, k);
    else this.sql.exec('UPDATE usage SET n = MAX(0, n + ?) WHERE day = ? AND who = ?', k, day, who);
  }
  async reserve({ day, ip, perPerson, total }) {
    const fp = await this.fingerprint(day, ip);
    // nothing below waits, so no other request can slip in between the check and the count
    const d = this.today(day), who = d === day ? fp : await this.fingerprint(d, ip);
    const mine = this.used(d, who), all = this.used(d, '*'), left = Math.max(0, perPerson - mine);
    if (left < 1) return { ok: false, why: 'limit', left: 0 };
    if (all + 1 > total) return { ok: false, why: 'closed', left };
    this.add(d, who, 1); this.add(d, '*', 1);
    return { ok: true, left: left - 1 };
  }
  async refund({ day, ip }) {
    if (day !== this.day) return;                    // that day is over (or this counter restarted): nothing to give back
    const who = await this.fingerprint(day, ip);
    if (day !== this.day) return;
    this.add(day, who, -1); this.add(day, '*', -1);
  }
  async peek({ day, ip, perPerson, total }) {
    const fp = await this.fingerprint(day, ip);
    const d = this.today(day), who = d === day ? fp : await this.fingerprint(d, ip);
    return { left: Math.max(0, perPerson - this.used(d, who)), open: this.used(d, '*') < total };
  }
  /** for checks: how many counters are kept, and what they are (fingerprints and counts only) */
  async rows() { return this.sql.exec('SELECT COUNT(*) AS c FROM usage').toArray()[0].c; }
  async dump() { return this.sql.exec('SELECT day, who, n FROM usage ORDER BY day, who').toArray(); }
}
