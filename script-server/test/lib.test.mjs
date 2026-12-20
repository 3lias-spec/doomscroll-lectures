/* The small rules the script server is built from, tested on their own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ipKey, dayOf, nextReset, num, origins, originAllowed, parseModels, cleanChat, tidy, DEFAULT_MODELS } from '../src/lib.js';

const CFG = { models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'], maxChars: 1000, maxTokens: 5000 };
const ok = (over = {}) => ({
  model: 'openai/gpt-oss-120b',
  messages: [{ role: 'system', content: 'Write a script.' }, { role: 'user', content: 'Photosynthesis makes sugar from light.' }],
  stream: true, temperature: 0.7, max_completion_tokens: 4500, reasoning_effort: 'medium', include_reasoning: false, ...over
});

test('IPv4 addresses are used as they are; IPv6 addresses by their /64 network', () => {
  assert.equal(ipKey('203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey('2001:db8:1:2::1'), '2001:db8:1:2');
  assert.equal(ipKey('2001:0DB8:0001:0002:ffff:0:0:9'), '2001:db8:1:2');
  assert.equal(ipKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey(''), 'unknown');
  assert.equal(ipKey(null), 'unknown');
  assert.equal(ipKey('999.1.1.1'), 'unknown');
  assert.equal(ipKey('not an address'), 'unknown');
});

test('days run on UTC and the reset is the next UTC midnight', () => {
  const t = Date.UTC(2026, 11, 20, 23, 59, 59);
  assert.equal(dayOf(t), '2026-12-20');
  assert.equal(dayOf(t + 1000), '2026-12-21');
  assert.equal(nextReset(t), '2026-12-21T00:00:00.000Z');
  assert.equal(nextReset(Date.UTC(2026, 11, 31, 12)), '2027-01-01T00:00:00.000Z');
});

test('settings: whole numbers within limits, exact origins, and the model list', () => {
  assert.equal(num('12', 5, 0, 100), 12);
  assert.equal(num('1000', 5, 0, 100), 100);
  assert.equal(num('-3', 5, 0, 100), 5);
  assert.equal(num('2.5', 5, 0, 100), 5);
  assert.equal(num(undefined, 5, 0, 100), 5);
  assert.deepEqual(origins('https://3lias-spec.github.io/, null , javascript:alert(1), https://a.example:8443'), ['https://3lias-spec.github.io', 'null', 'https://a.example:8443']);
  assert.equal(originAllowed('https://a.example', ['https://a.example']), true);
  assert.equal(originAllowed('https://a.example.evil', ['https://a.example']), false);
  assert.equal(originAllowed('', ['']), false);
  assert.deepEqual(parseModels('openai/gpt-oss-120b, openai/gpt-oss-20b,openai/gpt-oss-120b'), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  assert.deepEqual(parseModels('qwen/qwen3.8-27b, bad model, ../../x, a/b/c'), ['qwen/qwen3.8-27b']);
  assert.deepEqual(parseModels(''), DEFAULT_MODELS);
  assert.deepEqual(parseModels(undefined), DEFAULT_MODELS);
  assert.deepEqual(DEFAULT_MODELS, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
});

test('a request like the app sends is accepted and rebuilt from scratch', () => {
  const r = cleanChat(ok({ tools: [{ type: 'function' }], response_format: { type: 'json_object' }, n: 5, seed: 1, user: 'x', logprobs: true }), CFG);
  assert.equal(r.error, undefined);
  assert.deepEqual(Object.keys(r.chat).sort(), ['include_reasoning', 'max_completion_tokens', 'messages', 'model', 'reasoning_effort', 'stream', 'temperature']);
  assert.equal(r.chat.model, 'openai/gpt-oss-120b');
  assert.equal(r.chat.stream, true);
  assert.equal(r.chat.include_reasoning, false);
  assert.equal(r.chat.reasoning_effort, 'medium');
  assert.equal(r.chat.temperature, 0.7);
  assert.equal(r.chat.max_completion_tokens, 4500);
  assert.deepEqual(r.chat.messages, [{ role: 'system', content: 'Write a script.' }, { role: 'user', content: 'Photosynthesis makes sugar from light.' }]);
  assert.equal(r.chars, 'Write a script.'.length + 'Photosynthesis makes sugar from light.'.length);
});

test('only the fields the server allows reach Groq, with safe values', () => {
  const r = cleanChat(ok({ stream: false, include_reasoning: true, temperature: 9, max_completion_tokens: 99999, reasoning_effort: 'extreme',
    messages: [{ role: 'user', content: 'Hi', name: 'x', tool_calls: [] }] }), CFG);
  assert.equal(r.chat.stream, true);
  assert.equal(r.chat.include_reasoning, false);
  assert.equal(r.chat.temperature, 0.7);
  assert.equal(r.chat.max_completion_tokens, 5000);
  assert.equal(r.chat.reasoning_effort, undefined);
  assert.deepEqual(r.chat.messages, [{ role: 'user', content: 'Hi' }]);
  assert.equal(cleanChat(ok({ max_completion_tokens: undefined, max_tokens: 1200 }), CFG).chat.max_completion_tokens, 1200);
  assert.equal(cleanChat(ok({ max_completion_tokens: undefined }), CFG).chat.max_completion_tokens, 4096);
  assert.equal(cleanChat(ok({ max_completion_tokens: 0 }), CFG).chat.max_completion_tokens, 4096);
  assert.equal(cleanChat(ok({ temperature: 0 }), CFG).chat.temperature, 0);
  assert.equal(cleanChat(ok({ reasoning_effort: 'low' }), CFG).chat.reasoning_effort, 'low');
});

test('the reasoning settings are only sent to the models that have them', () => {
  const r = cleanChat(ok({ model: 'qwen/qwen3.8-27b' }), { ...CFG, models: ['qwen/qwen3.8-27b'] });
  assert.equal(r.chat.model, 'qwen/qwen3.8-27b');
  assert.equal(r.chat.reasoning_effort, undefined);
  assert.equal(r.chat.include_reasoning, undefined);
});

test('a model the server does not offer is refused, and no model means the first one', () => {
  const r = cleanChat(ok({ model: 'llama-3.3-70b-versatile' }), CFG);
  assert.equal(r.error, 'model');
  assert.match(r.message, /isn't available/);
  assert.equal(cleanChat(ok({ model: undefined }), CFG).chat.model, 'openai/gpt-oss-120b');
  assert.equal(cleanChat(ok({ model: 42 }), CFG).error, 'model');
});

test('broken or oversized requests are refused with a plain reason', () => {
  const bad = (o, cfg = CFG) => { const r = cleanChat(o, cfg); assert.ok(r.error, JSON.stringify(o).slice(0, 80)); return r; };
  assert.equal(bad(null).error, 'input');
  assert.equal(bad([1, 2]).error, 'input');
  assert.equal(bad('text').error, 'input');
  assert.equal(bad(ok({ messages: undefined })).error, 'input');
  assert.equal(bad(ok({ messages: [] })).error, 'input');
  assert.equal(bad(ok({ messages: 'hello' })).error, 'input');
  assert.equal(bad(ok({ messages: [{ role: 'tool', content: 'x' }] })).error, 'input');
  assert.equal(bad(ok({ messages: [{ role: 'user', content: ['x'] }] })).error, 'input');
  assert.equal(bad(ok({ messages: [{ role: 'user' }] })).error, 'input');
  assert.equal(bad(ok({ messages: [null] })).error, 'input');
  assert.equal(bad(ok({ messages: [{ role: 'system', content: 'only instructions' }] })).error, 'input');
  assert.equal(bad(ok({ messages: [{ role: 'user', content: '   ' }] })).error, 'input');
  assert.equal(bad(ok({ messages: Array.from({ length: 13 }, () => ({ role: 'user', content: 'x' })) })).error, 'input');
  const big = bad(ok({ messages: [{ role: 'user', content: 'x'.repeat(1001) }] }));
  assert.equal(big.error, 'too_big');
  assert.match(big.message, /1,?000/);
  assert.equal(cleanChat(ok({ messages: [{ role: 'user', content: 'x'.repeat(1000) }] }), CFG).error, undefined);
});

test("Groq's messages are tidied: no organisation id, links or anything like a key", () => {
  const m = tidy('Rate limit reached for model `openai/gpt-oss-120b` in organization `org_01abc` service tier `on_demand` on tokens per day (TPD): Limit 200000, Used 199000, Requested 3000. Please try again in 21m36s. Need more tokens? Visit https://console.groq.com/settings/billing to upgrade your plan.');
  assert.equal(m, 'Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD): Limit 200000, Used 199000, Requested 3000. Please try again in 21m36s.');
  assert.equal(tidy('bad key gsk_abcdefghijklmnopqrstuvwxyz0123 here'), 'bad key [key] here');
  assert.equal(tidy('see <b>this</b>\u0000\n now'), 'see this now');
  assert.equal(tidy(undefined), '');
  assert.ok(tidy('x'.repeat(900)).length <= 300);
});

test('the deploy settings list exactly the one secret, and the config stays private', () => {
  const ex = readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8').split('\n').filter(l => /^[A-Z_]+=/.test(l));
  assert.deepEqual(ex, ['GROQ_API_KEY=']);
  const w = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  const cfg = JSON.parse(w.replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(cfg.name, 'doomscroll-scripts');
  assert.equal(cfg.main, 'src/index.js');
  assert.equal(cfg.workers_dev, true);
  assert.equal(cfg.preview_urls, false);
  assert.deepEqual(cfg.observability, { enabled: false });
  assert.equal(cfg.vars.ALLOWED_ORIGINS, 'https://3lias-spec.github.io');
  assert.equal(cfg.vars.GROQ_API_KEY, undefined);
  assert.ok(!/gsk_/.test(w), 'no key in the config');
  assert.deepEqual(cfg.migrations, [{ tag: 'v1', new_sqlite_classes: ['Allowance'] }]);
});
