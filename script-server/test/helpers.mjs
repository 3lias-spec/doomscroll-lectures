/* Test helpers: the script server running in Miniflare (the same runtime as Cloudflare), with a stand-in for Groq that
   records every request it gets. Nothing here needs or uses a real key. */
import { Miniflare, Response } from 'miniflare';
import { fileURLToPath } from 'node:url';

export const KEY = 'gsk_testonlyNOTaRealKey0123456789abcdef';
export const APP = 'https://app.example';
export const BASE = {
  GROQ_API_KEY: KEY,
  ALLOWED_ORIGINS: 'https://app.example',
  DAILY_REQUESTS_PER_PERSON: '3',
  DAILY_REQUESTS_TOTAL: '5',
  MAX_CHARS_PER_REQUEST: '2000',
  MAX_OUTPUT_TOKENS: '5000',
  MODELS: 'openai/gpt-oss-120b, openai/gpt-oss-20b'
};

/* Groq's streamed answer: Server-Sent Events, one "data:" line per piece, then [DONE] */
export function sse(model, pieces) {
  const ev = o => 'data: ' + JSON.stringify(o) + '\n\n';
  return ev({ id: 'chatcmpl-1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] })
    + pieces.map(p => ev({ id: 'chatcmpl-1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { content: p } }] })).join('')
    + ev({ id: 'chatcmpl-1', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 50, completion_tokens: pieces.length } } })
    + 'data: [DONE]\n\n';
}
export const PIECES = ['TITLE: Why the sky is blue\n', 'SCENE: hook | wave\n', 'T: Look up. Why blue?\n'];

/* Groq's answers, chosen by a marker in the last message */
export function groq(call) {
  let body = null; try { body = JSON.parse(call.body); } catch (e) { /* not JSON */ }
  const msgs = body && Array.isArray(body.messages) ? body.messages : [];
  const last = msgs.length ? String(msgs[msgs.length - 1].content || '') : '';
  const json = (status, obj, headers) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...(headers || {}) } });
  if (call.headers.authorization !== 'Bearer ' + KEY) return json(401, { error: { message: 'Invalid API Key', type: 'invalid_request_error', code: 'invalid_api_key' } });
  if (last.includes('NETFAIL')) throw new Error('connection reset');
  const org = ' in organization `org_01testorganization00000` service tier `on_demand`';
  if (last.includes('FAIL429TPM')) return json(429, { error: { message: 'Rate limit reached for model `openai/gpt-oss-120b`' + org + ' on tokens per minute (TPM): Limit 8000, Used 6000, Requested 3000. Please try again in 7.5s. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing', type: 'tokens', code: 'rate_limit_exceeded' } },
    { 'Retry-After': '8', 'x-ratelimit-reset-tokens': '7.5s', 'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': '0' });
  if (last.includes('FAIL429TPD')) return json(429, { error: { message: 'Rate limit reached for model `openai/gpt-oss-120b`' + org + ' on tokens per day (TPD): Limit 200000, Used 199000, Requested 3000. Please try again in 21m36s. Need more tokens? Visit https://console.groq.com/settings/billing to upgrade your plan.', type: 'tokens', code: 'rate_limit_exceeded' } },
    { 'Retry-After': '1296' });
  if (last.includes('FAIL413')) return json(413, { error: { message: 'Request too large for model `openai/gpt-oss-120b`' + org + ' on tokens per minute (TPM): Limit 8000, Requested 9500, please reduce your message size and try again.', type: 'tokens', code: 'rate_limit_exceeded' } });
  if (last.includes('FAIL404')) return json(404, { error: { message: 'The model `openai/gpt-oss-120b` has been decommissioned and is no longer supported.', type: 'invalid_request_error', code: 'model_decommissioned' } });
  if (last.includes('FAIL400')) return json(400, { error: { message: 'Please reduce the length of the messages or completion. ' + KEY, type: 'invalid_request_error', code: 'context_length_exceeded' } });
  if (last.includes('FAIL403')) return json(403, { error: { message: 'Organization has been restricted' + org, type: 'permissions_error', code: 'organization_restricted' } });
  if (last.includes('FAIL500')) return json(500, { error: { message: 'Internal Server Error', type: 'internal_server_error' } });
  if (last.includes('FAIL503')) return json(503, { error: { message: 'Service Unavailable' } }, { 'Retry-After': '20' });
  if (last.includes('FAILHTML')) return new Response('<html>bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
  return new Response(sse(body.model, PIECES), { status: 200, headers: { 'Content-Type': 'text/event-stream', 'x-groq-region': 'test', 'x-ratelimit-remaining-tokens': '4000', 'Set-Cookie': '__cf_bm=abc; path=/' } });
}

/* a fresh server (fresh allowance counters) with these settings; undefined removes a setting */
export async function start(over = {}, upstream = groq) {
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
    const res = await mf.dispatchFetch('https://scripts.test' + path, init);
    const text = await res.text();
    const r = { status: res.status, headers: res.headers, text, json: () => JSON.parse(text) };
    seen.push(r);
    return r;
  };
  const chat = (body, o = {}) => fetch('/v1/chat', {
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
  return { mf, calls, seen, fetch, chat, info, close: () => mf.dispose() };
}

/* what the app sends (engine/groqwriter.js), with the text to teach in the last message */
export const ask = (text, extra = {}) => ({
  model: 'openai/gpt-oss-120b',
  messages: [{ role: 'system', content: 'You write short teaching scripts.' }, { role: 'user', content: text }],
  stream: true, temperature: 0.7, max_completion_tokens: 4500, reasoning_effort: 'medium', include_reasoning: false,
  ...extra
});
export const text = n => 'x'.repeat(n);                                                           // exactly n characters
