/* Test helpers: the voice server running in Miniflare (the same runtime as Cloudflare), with a stand-in for
   Speechify that records every request it gets. */
import { Miniflare, Response } from 'miniflare';
import { fileURLToPath } from 'node:url';

export const KEY = 'test-only-not-a-real-key-0123456789';
export const APP = 'https://app.example';
export const BASE = {
  SPEECHIFY_API_KEY: KEY,
  ALLOWED_ORIGINS: 'https://app.example, null',
  DAILY_CHARS_PER_PERSON: '1000',
  DAILY_CHARS_TOTAL: '3000',
  MAX_CHARS_PER_REQUEST: '500',
  VOICES: 'sabrina:Sabrina:female, harper_32:Harper:female, imogen_32:Imogen:female'
};

/* word marks like Speechify's: character offsets into the input, times in milliseconds */
export function marks(text) {
  const chunks = []; let t = 120; const re = /\S+/g; let m;
  while ((m = re.exec(text))) {
    const d = 55 * m[0].length + 80;
    chunks.push({ start: m.index, end: m.index + m[0].length, start_time: t, end_time: t + d, value: m[0] });
    t += d + 40;
  }
  return { start: 0, end: text.length, start_time: 0, end_time: t + 150, value: text, chunks };
}
export const fakeMp3 = text => Buffer.from('ID3fake-mp3:' + text).toString('base64');

/* Speechify's answers, chosen by a marker in the text */
export function speechify(call) {
  let body = null; try { body = JSON.parse(call.body); } catch (e) { /* not JSON */ }
  const input = body && typeof body.input === 'string' ? body.input : '';
  const json = (status, obj, headers) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...(headers || {}) } });
  if (call.headers.authorization !== 'Bearer ' + KEY) return json(401, { error: 'unauthorized', request_id: 'r1' });
  if (input.includes('NETFAIL')) throw new Error('connection reset');
  for (const code of [400, 401, 402, 403, 404, 413, 429, 500, 502, 503]) {
    if (input.includes('FAIL' + code)) return json(code, { error: 'fail ' + code, message: 'detail that mentions ' + KEY.slice(0, 4), request_id: 'r2' }, code === 429 ? { 'Retry-After': '7' } : {});
  }
  return json(200, { audio_data: fakeMp3(input), audio_format: 'mp3', billable_characters_count: input.length, speech_marks: marks(input) },
    { 'Speechify-Request-Id': 'req-123', 'RateLimit-Remaining': '99' });
}

/* a fresh server (fresh allowance counters) with these settings; undefined removes a setting */
export async function start(over = {}, upstream = speechify) {
  const calls = [], seen = [];
  const bindings = { ...BASE, ...over };
  Object.keys(bindings).forEach(k => { if (bindings[k] === undefined) delete bindings[k]; });
  const mf = new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: fileURLToPath(new URL('../src/index.js', import.meta.url)),
    compatibilityDate: '2026-07-01',
    durableObjects: { ALLOWANCE: { className: 'Allowance', useSQLite: true } },
    bindings,
    outboundService: async req => {
      const call = { url: req.url, method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() };
      calls.push(call);
      return upstream(call);
    }
  });
  await mf.ready;
  /* every answer is kept, so a test can check that none of them ever contains the key */
  const fetch = async (path, init) => {
    const res = await mf.dispatchFetch('https://voices.test' + path, init);
    const text = await res.text();
    const r = { status: res.status, headers: res.headers, text, json: () => JSON.parse(text) };
    seen.push(r);
    return r;
  };
  const speak = (body, o = {}) => fetch('/v1/speak', {
    method: o.method || 'POST',
    headers: {
      ...(o.origin === null ? {} : { Origin: o.origin || APP }),
      'Content-Type': o.type || 'application/json',
      'CF-Connecting-IP': o.ip || '203.0.113.7',
      ...(o.headers || {})
    },
    body: o.raw !== undefined ? o.raw : JSON.stringify(body)
  });
  const info = (o = {}) => fetch('/v1/info', { headers: { ...(o.origin === null ? {} : { Origin: o.origin || APP }), 'CF-Connecting-IP': o.ip || '203.0.113.7' } });
  return { mf, calls, seen, fetch, speak, info, close: () => mf.dispose() };
}

export const words = n => Array.from({ length: n }, (_, i) => 'w' + (i % 10)).join(' ');      // n words, 3n - 1 characters
export const text = n => 'x'.repeat(n);                                                           // exactly n characters
