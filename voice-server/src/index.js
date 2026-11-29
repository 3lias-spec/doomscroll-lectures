/* Doomscroll Lectures voice server (Cloudflare Workers).

   The app's built-in real voices come from Speechify (model simba-3.5). Speechify needs an API key, and a key put
   inside a web page can be copied by anyone, so the key lives here instead, as an encrypted Cloudflare secret
   (SPEECHIFY_API_KEY), and the app asks this server to voice one line at a time.

   - Only the app may use it: requests must come from one of ALLOWED_ORIGINS (the app's web address, and "null" for
     the app opened from a downloaded folder). Browsers enforce this; scripts can fake it, which is why the allowance
     below is what really protects the account.
   - A daily allowance: DAILY_CHARS_PER_PERSON characters per person (an IPv4 address, or an IPv6 /64 network) and
     DAILY_CHARS_TOTAL for everyone together. Characters are counted before Speechify is asked and given back if
     voicing fails. Counts are kept in a Durable Object under a salted fingerprint that changes every day; addresses
     are never stored, and yesterday's counts are deleted.
   - Only plain text, only the listed VOICES, at most MAX_CHARS_PER_REQUEST characters, fixed model and format.
   - Nothing is logged and no text is kept: Speechify's answer is passed straight back to the app.
   - Speechify's own error details never reach the app, and the key is never in any answer. */
import { DurableObject } from 'cloudflare:workers';
import { ipKey, dayOf, nextReset, parseVoices, num, origins, originAllowed, cleanText, cleanLang } from './lib.js';

const SPEECHIFY = 'https://api.speechify.ai/v1/audio/speech';
const MODEL = 'simba-3.5', FORMAT = 'mp3';
const MAX_BODY = 16 * 1024, TIMEOUT_MS = 60000;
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
    key: typeof env.SPEECHIFY_API_KEY === 'string' ? env.SPEECHIFY_API_KEY.trim() : '',
    origins: origins(env.ALLOWED_ORIGINS),
    perPerson: num(env.DAILY_CHARS_PER_PERSON, 4000, 0, 10000000),
    total: num(env.DAILY_CHARS_TOTAL, 15000, 0, 100000000),
    maxChars: num(env.MAX_CHARS_PER_REQUEST, 800, 50, 2000),
    voices: parseVoices(env.VOICES)
  };
}
const cors = origin => ({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'X-Voices-Left, X-Voices-Reset, Retry-After', Vary: 'Origin' });
const json = (status, obj, extra) => new Response(JSON.stringify(obj), { status, headers: { ...SAFE, 'Content-Type': 'application/json', ...(extra || {}) } });
const stubOf = env => env.ALLOWANCE.get(env.ALLOWANCE.idFromName('global'));
const whoOf = request => ipKey(request.headers.get('CF-Connecting-IP'));

/** the body as text, or null when it is bigger than max (stops reading as soon as it is) */
async function readCapped(request, max) {
  if (!request.body) return '';
  const reader = request.body.getReader(), parts = []; let size = 0;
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
  limit: 'You have used today\'s real voices. They come back at midnight UTC; until then the app uses its built-in voice.',
  closed: 'Today\'s real voices are used up for everyone. They come back at midnight UTC; until then the app uses its built-in voice.',
  busy: 'The voice service is busy. Trying again in a moment usually works.',
  config: 'Real voices aren\'t set up on this server yet (its Speechify key is missing or not working).',
  input: 'Speechify couldn\'t voice this line.'
};
function fromSpeechify(res, c) {
  const st = res.status;
  if (st === 429 || st >= 500) {
    const ra = res.headers.get('Retry-After'), extra = { ...c };
    if (ra && /^\d{1,4}$/.test(ra)) extra['Retry-After'] = ra;
    return json(503, { error: 'busy', message: MSG.busy }, extra);
  }
  if (st === 401 || st === 403) return json(503, { error: 'config', message: MSG.config }, c);
  if (st === 402) return json(503, { error: 'closed', message: 'Real voices are used up for now on this server. Until they are topped up, the app uses its built-in voice.' }, c);
  return json(400, { error: 'input', message: MSG.input }, c);
}

async function speak(request, env, cfg, c) {
  if (!cfg.key) return json(503, { error: 'config', message: MSG.config }, c);
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return json(415, { error: 'input', message: 'Send the line as JSON.' }, c);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return json(413, { error: 'input', message: 'That request is too big.' }, c);
  let raw;
  try { raw = await readCapped(request, MAX_BODY); } catch (e) { return json(400, { error: 'input', message: 'That request couldn\'t be read.' }, c); }
  if (raw === null) return json(413, { error: 'input', message: 'That request is too big.' }, c);
  let body = null;
  try { body = JSON.parse(raw); } catch (e) { body = null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'input', message: 'That request couldn\'t be read.' }, c);
  const t = cleanText(body.text, cfg.maxChars);
  if (t.error) return json(400, { error: 'input', message: t.message }, c);
  const voice = typeof body.voice === 'string' ? cfg.voices.find(v => v.id === body.voice) : null;
  if (!voice) return json(400, { error: 'voice', message: 'That voice isn\'t available. Pick another one in the Voice studio.' }, c);
  const l = cleanLang(body.lang);
  if (l.error) return json(400, { error: 'input', message: l.message }, c);

  const now = Date.now(), day = dayOf(now), resetsAt = nextReset(now), ip = whoOf(request), chars = t.text.length;
  const stub = stubOf(env);
  const r = await stub.reserve({ day, ip, chars, perPerson: cfg.perPerson, total: cfg.total });
  if (!r.ok) return json(429, { error: r.why, message: MSG[r.why], left: r.left, resetsAt }, c);
  const giveBack = () => stub.refund({ day, ip, chars });
  let res;
  try {
    res = await fetch(SPEECHIFY, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ input: t.text, voice_id: voice.id, model: MODEL, audio_format: FORMAT, safety_identifier: r.sid, ...(l.lang ? { language: l.lang } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (e) {
    await giveBack();
    return json(503, { error: 'busy', message: MSG.busy }, c);
  }
  if (!res.ok) {
    await giveBack();
    try { if (res.body) await res.body.cancel(); } catch (e) { /* nothing to read */ }
    return fromSpeechify(res, c);
  }
  return new Response(res.body, { status: 200, headers: { ...SAFE, ...c, 'Content-Type': 'application/json', 'X-Voices-Left': String(r.left), 'X-Voices-Reset': resetsAt } });
}

async function info(request, env, cfg, c) {
  const now = Date.now();
  const p = await stubOf(env).peek({ day: dayOf(now), ip: whoOf(request), perPerson: cfg.perPerson, total: cfg.total });
  const v = cfg.voices;
  return json(200, {
    v: 1, ready: !!cfg.key, model: MODEL, voices: v,
    defaults: { t: v[0] ? v[0].id : '', s: (v[1] || v[0] || {}).id || '' },
    perPerson: cfg.perPerson, left: p.left, open: p.open, maxChars: cfg.maxChars, resetsAt: nextReset(now)
  }, c);
}

function frontPage(cfg) {
  const lines = cfg.key ? [
    'Doomscroll Lectures voice server: ready.',
    'It voices lines for the app with Speechify (' + MODEL + '). Nothing that is voiced is kept here.',
    'Voices: ' + (cfg.voices.map(v => v.id + ' (' + v.name + ')').join(', ') || 'none listed: add some to VOICES'),
    'Daily allowance: ' + cfg.perPerson + ' characters per person, ' + cfg.total + ' for everyone together (it starts again at midnight UTC).',
    'At most ' + cfg.maxChars + ' characters per request.',
    'App addresses allowed: ' + (cfg.origins.join(', ') || 'none: add the app\'s address to ALLOWED_ORIGINS')
  ] : [
    'Doomscroll Lectures voice server: not set up yet.',
    'Add your Speechify API key as the secret SPEECHIFY_API_KEY',
    '(Cloudflare dashboard: Workers & Pages, this Worker, Settings, Variables and Secrets), then reload this page.'
  ];
  return new Response(lines.join('\n') + '\n', { status: 200, headers: { ...SAFE, 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function handle(request, env) {
  const cfg = settings(env), path = new URL(request.url).pathname, method = request.method;
  if (path === '/') return method === 'GET' || method === 'HEAD' ? frontPage(cfg) : json(405, { error: 'method', message: 'Not allowed.' }, { Allow: 'GET' });
  if (path !== '/v1/speak' && path !== '/v1/info') return json(404, { error: 'not_found', message: 'There is nothing here.' });
  const origin = request.headers.get('Origin');
  const allowed = originAllowed(origin, cfg.origins) ? origin : null;
  if (method === 'OPTIONS') {
    if (!allowed) return new Response(null, { status: 403, headers: { ...SAFE, Vary: 'Origin' } });
    return new Response(null, { status: 204, headers: { ...SAFE, ...cors(allowed), 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  if (!allowed) return json(403, { error: 'origin', message: 'This voice server only works inside Doomscroll Lectures.' }, { Vary: 'Origin' });
  const c = cors(allowed);
  if (path === '/v1/info') return method === 'GET' ? info(request, env, cfg, c) : json(405, { error: 'method', message: 'Not allowed.' }, { ...c, Allow: 'GET' });
  return method === 'POST' ? speak(request, env, cfg, c) : json(405, { error: 'method', message: 'Not allowed.' }, { ...c, Allow: 'POST' });
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch (e) { return json(503, { error: 'busy', message: 'The voice server had a problem. Try again in a moment.' }); }
  }
};

/* The daily counts: one table of (day, fingerprint, characters) plus a row '*' for everyone together.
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
      this.sql.exec('CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, who TEXT NOT NULL, chars INTEGER NOT NULL, PRIMARY KEY (day, who)) WITHOUT ROWID');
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
  used(day, who) { return (this.sql.exec('SELECT chars FROM usage WHERE day = ? AND who = ?', day, who).toArray()[0] || { chars: 0 }).chars; }
  add(day, who, n) {
    if (n >= 0) this.sql.exec('INSERT INTO usage (day, who, chars) VALUES (?, ?, ?) ON CONFLICT (day, who) DO UPDATE SET chars = chars + excluded.chars', day, who, n);
    else this.sql.exec('UPDATE usage SET chars = MAX(0, chars + ?) WHERE day = ? AND who = ?', n, day, who);
  }
  async reserve({ day, ip, chars, perPerson, total }) {
    const fp = await this.fingerprint(day, ip);
    // nothing below waits, so no other request can slip in between the check and the count
    const d = this.today(day), who = d === day ? fp : await this.fingerprint(d, ip);
    const mine = this.used(d, who), all = this.used(d, '*'), left = Math.max(0, perPerson - mine);
    if (chars > left) return { ok: false, why: 'limit', left };
    if (all + chars > total) return { ok: false, why: 'closed', left };
    this.add(d, who, chars); this.add(d, '*', chars);
    return { ok: true, left: left - chars, sid: who.slice(0, 32) };
  }
  async refund({ day, ip, chars }) {
    if (day !== this.day) return;                    // that day is over (or this counter restarted): nothing to give back
    const who = await this.fingerprint(day, ip);
    if (day !== this.day) return;
    this.add(day, who, -chars); this.add(day, '*', -chars);
  }
  async peek({ day, ip, perPerson, total }) {
    const fp = await this.fingerprint(day, ip);
    const d = this.today(day), who = d === day ? fp : await this.fingerprint(d, ip);
    return { left: Math.max(0, perPerson - this.used(d, who)), open: this.used(d, '*') < total };
  }
  /** how many counters are kept (for checks) */
  async rows() { return this.sql.exec('SELECT COUNT(*) AS n FROM usage').toArray()[0].n; }
}
