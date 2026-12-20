/* The script server: who may use it, what it sends to Groq, the daily allowance, and failures. */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, KEY, APP, ask, sse, PIECES, text } from './helpers.mjs';

const KEY_FREE = r => {
  assert.ok(!r.text.includes(KEY), 'the key must never be in an answer');
  assert.ok(!/gsk_/.test(r.text), 'nothing like a key in an answer');
  for (const [k, v] of r.headers) assert.ok(!String(v).includes(KEY), 'the key must never be in a header (' + k + ')');
};
const err = r => r.json().error;

describe('writing a script', () => {
  let s;
  before(async () => { s = await start({ DAILY_REQUESTS_PER_PERSON: '50', DAILY_REQUESTS_TOTAL: '100' }); });
  after(() => s.close());

  test("a valid request is written by Groq and its stream comes back unchanged", async () => {
    const r = await s.chat(ask('Why is the sky blue?'));
    assert.equal(r.status, 200);
    assert.equal(r.text, sse('openai/gpt-oss-120b', PIECES));
    assert.match(r.headers.get('content-type'), /^text\/event-stream/);
    assert.equal(r.headers.get('access-control-allow-origin'), APP);
    assert.match(r.headers.get('access-control-expose-headers'), /X-Scripts-Left/);
    assert.match(r.headers.get('access-control-expose-headers'), /Retry-After/);
    assert.equal(r.headers.get('x-scripts-left'), '49');
    assert.match(r.headers.get('x-scripts-reset'), /^\d{4}-\d\d-\d\dT00:00:00\.000Z$/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('vary'), 'Origin');
    assert.equal(r.headers.get('set-cookie'), null, "Groq's cookies are not passed on");
    assert.equal(r.headers.get('x-groq-region'), null);
  });

  test('Groq gets the key, a body rebuilt from the allowed fields, and nothing about the person', async () => {
    const before = s.calls.length;
    await s.chat(ask('Explain friction.', { tools: [{ type: 'function', function: { name: 'x' } }], user: 'someone', n: 3, include_reasoning: true, stream: false }));
    const c = s.calls[before];
    assert.equal(c.url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(c.method, 'POST');
    assert.equal(c.headers.authorization, 'Bearer ' + KEY);
    assert.equal(c.headers['content-type'], 'application/json');
    assert.equal(c.headers['cf-connecting-ip'], undefined);
    assert.equal(c.headers.origin, undefined);
    assert.equal(c.headers.cookie, undefined);
    const b = JSON.parse(c.body);
    assert.deepEqual(Object.keys(b).sort(), ['include_reasoning', 'max_completion_tokens', 'messages', 'model', 'reasoning_effort', 'stream', 'temperature']);
    assert.equal(b.stream, true);
    assert.equal(b.include_reasoning, false);
    assert.equal(b.max_completion_tokens, 4500);
    assert.equal(b.messages[1].content, 'Explain friction.');
  });

  test('the second model can be asked for, and a longer answer than allowed is capped', async () => {
    const before = s.calls.length;
    const r = await s.chat(ask('Explain gravity.', { model: 'openai/gpt-oss-20b', max_completion_tokens: 30000 }));
    assert.equal(r.status, 200);
    const b = JSON.parse(s.calls[before].body);
    assert.equal(b.model, 'openai/gpt-oss-20b');
    assert.equal(b.max_completion_tokens, 5000);
  });

  test('the info says what the server offers and what is left today', async () => {
    const r = await s.info({ ip: '198.51.100.20' });
    assert.equal(r.status, 200);
    const i = r.json();
    assert.equal(i.v, 1);
    assert.equal(i.ready, true);
    assert.deepEqual(i.models, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    assert.equal(i.perPerson, 50);
    assert.equal(i.left, 50);
    assert.equal(i.open, true);
    assert.equal(i.maxChars, 2000);
    assert.equal(i.maxTokens, 5000);
    assert.match(i.resetsAt, /T00:00:00\.000Z$/);
    assert.equal(r.headers.get('access-control-allow-origin'), APP);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  test('the front page says the server is ready, without the key', async () => {
    const r = await s.fetch('/', {});
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/plain/);
    assert.match(r.text, /^Doomscroll Lectures script server: ready\./);
    assert.match(r.text, /openai\/gpt-oss-120b/);
    assert.match(r.text, /https:\/\/app\.example/);
  });

  test('no answer ever contains the key', () => { assert.ok(s.seen.length >= 4); s.seen.forEach(KEY_FREE); });
});

describe('who may use it', () => {
  let s;
  before(async () => { s = await start(); });
  after(() => s.close());

  test('the browser check before a request is answered for the app', async () => {
    const r = await s.fetch('/v1/chat', { method: 'OPTIONS', headers: { Origin: APP, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), APP);
    assert.match(r.headers.get('access-control-allow-methods'), /POST/);
    assert.match(r.headers.get('access-control-allow-headers'), /Content-Type/i);
    assert.equal(r.headers.get('access-control-max-age'), '86400');
    assert.equal(r.headers.get('access-control-allow-credentials'), null);
  });

  test('another website gets no permission, and its requests never reach Groq', async () => {
    const pre = await s.fetch('/v1/chat', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(pre.status, 403);
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
    const before = s.calls.length;
    const r = await s.chat(ask('hello'), { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    assert.equal(err(r).code, 'origin');
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    assert.equal(s.calls.length, before);
  });

  test('look-alike addresses, folders (Origin: null) and requests without an Origin are refused', async () => {
    for (const o of ['https://app.example.evil.example', 'http://app.example', 'https://app.example:8443', 'https://xapp.example', 'https://app.example/', 'null']) {
      const r = await s.chat(ask('hello'), { origin: o });
      assert.equal(r.status, 403, o);
    }
    assert.equal((await s.chat(ask('hello'), { origin: null })).status, 403);
    assert.equal((await s.info({ origin: 'https://evil.example' })).status, 403);
  });

  test('the folder version can be let in when the owner chooses to', async () => {
    const s2 = await start({ ALLOWED_ORIGINS: 'https://app.example, null' });
    try {
      const r = await s2.chat(ask('hello from a folder'), { origin: 'null' });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('access-control-allow-origin'), 'null');
    } finally { await s2.close(); }
  });

  test('only POST writes, only GET reads the info, and other addresses do not exist', async () => {
    assert.equal((await s.fetch('/v1/chat', { headers: { Origin: APP } })).status, 405);
    assert.equal((await s.fetch('/v1/chat', { method: 'PUT', headers: { Origin: APP }, body: '{}' })).status, 405);
    assert.equal((await s.fetch('/v1/info', { method: 'POST', headers: { Origin: APP }, body: '{}' })).status, 405);
    assert.equal((await s.fetch('/v1/models', { headers: { Origin: APP } })).status, 404);
    assert.equal((await s.fetch('/openai/v1/chat/completions', { method: 'POST', headers: { Origin: APP }, body: '{}' })).status, 404);
    assert.equal((await s.fetch('/', { method: 'POST', body: 'x' })).status, 405);
  });

  test('every answer carries the safety headers', async () => {
    for (const r of [await s.fetch('/nope', {}), await s.fetch('/', {}), await s.chat(ask('hi'), { origin: 'https://evil.example' })]) {
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
      assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
      assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.equal(r.headers.get('x-frame-options'), 'DENY');
      assert.equal(r.headers.get('cache-control'), 'no-store');
    }
  });
});

describe('what is accepted', () => {
  let s;
  before(async () => { s = await start({ DAILY_REQUESTS_PER_PERSON: '50', DAILY_REQUESTS_TOTAL: '100' }); });
  after(() => s.close());

  test('broken requests are refused before Groq is asked, and cost nothing', async () => {
    const before = s.calls.length;
    const cases = [
      [{ type: 'text/plain' }, ask('hi'), 415],
      [{ raw: '{not json' }, null, 400],
      [{ raw: '' }, null, 400],
      [{ raw: '[1,2]' }, null, 400],
      [{}, ask('hi', { messages: [] }), 400],
      [{}, ask('hi', { messages: [{ role: 'tool', content: 'x' }] }), 400],
      [{}, ask('hi', { messages: [{ role: 'user', content: { evil: true } }] }), 400],
      [{}, ask('hi', { model: 'llama-3.3-70b-versatile' }), 404],
      [{}, ask(text(2001)), 413],
      [{ raw: '{"messages":[{"role":"user","content":"' + 'x'.repeat(300 * 1024) + '"}]}' }, null, 413],
      [{ raw: Buffer.from([0x7b, 0xff, 0xfe, 0x7d]) }, null, 400]
    ];
    for (const [o, body, status] of cases) {
      const r = await s.chat(body, o);
      assert.equal(r.status, status, JSON.stringify(o).slice(0, 60) + ' ' + JSON.stringify(body).slice(0, 80));
      assert.ok(err(r).message.length > 5);
      assert.equal(r.headers.get('access-control-allow-origin'), APP, 'the app can read why');
    }
    assert.equal(s.calls.length, before);
    assert.equal((await s.info()).json().left, 50, 'nothing was counted');
  });

  test('a model the server does not offer is answered like Groq does, so the app tries the other one', async () => {
    const r = await s.chat(ask('hi', { model: 'llama-3.3-70b-versatile' }));
    assert.equal(r.status, 404);
    assert.equal(err(r).code, 'model_not_found');
  });

  test('a text that is too long says so in a way the app can shorten', async () => {
    const r = await s.chat(ask(text(2001)));
    assert.equal(r.status, 413);
    assert.equal(err(r).code, 'too_big');
    assert.match(err(r).message, /too long/i);
  });

});

describe('the daily allowance', () => {
  test('each person gets DAILY_REQUESTS_PER_PERSON a day, then a clear answer with when it comes back', async () => {
    const s = await start({ DAILY_REQUESTS_TOTAL: '50' });
    try {
      for (let i = 0; i < 3; i++) {
        const r = await s.chat(ask('Part ' + i));
        assert.equal(r.status, 200);
        assert.equal(r.headers.get('x-scripts-left'), String(2 - i));
      }
      const before = s.calls.length;
      const r = await s.chat(ask('one more'));
      assert.equal(r.status, 429);
      assert.equal(err(r).code, 'person_limit');
      assert.match(err(r).message, /midnight UTC/);
      assert.match(err(r).resets_at, /T00:00:00\.000Z$/);
      const ra = Number(r.headers.get('retry-after'));
      assert.ok(ra > 0 && ra <= 86400, 'Retry-After until midnight: ' + ra);
      assert.equal(s.calls.length, before, 'Groq is not asked');
      assert.equal((await s.info()).json().left, 0);
      // another person still can
      assert.equal((await s.chat(ask('hello'), { ip: '198.51.100.9' })).status, 200);
      // the same home network on IPv6 counts as one person
      assert.equal((await s.chat(ask('a'), { ip: '2001:db8:5:6::1' })).status, 200);
      assert.equal((await s.chat(ask('b'), { ip: '2001:db8:5:6::ffff' })).headers.get('x-scripts-left'), '1');
    } finally { await s.close(); }
  });

  test('everyone together gets DAILY_REQUESTS_TOTAL a day', async () => {
    const s = await start({ DAILY_REQUESTS_PER_PERSON: '10', DAILY_REQUESTS_TOTAL: '4' });
    try {
      for (let i = 0; i < 4; i++) assert.equal((await s.chat(ask('x'), { ip: '192.0.2.' + (i + 1) })).status, 200);
      const r = await s.chat(ask('x'), { ip: '192.0.2.99' });
      assert.equal(r.status, 429);
      assert.equal(err(r).code, 'total_limit');
      assert.match(err(r).message, /everyone/);
      const i = (await s.info({ ip: '192.0.2.99' })).json();
      assert.equal(i.open, false);
      assert.equal(i.left, 10);
    } finally { await s.close(); }
  });

  test("a request Groq couldn't write is given back", async () => {
    const s = await start();
    try {
      for (const marker of ['FAIL429TPM', 'FAIL500', 'NETFAIL', 'FAIL413', 'FAIL400', 'FAIL404', 'FAIL429TPD', 'FAILHTML']) {
        const r = await s.chat(ask('text ' + marker));
        assert.notEqual(r.status, 200, marker);
      }
      assert.equal((await s.info()).json().left, 3, 'nothing was used up');
      assert.equal((await s.chat(ask('fine'))).status, 200);
    } finally { await s.close(); }
  });

  test('counts are kept under a daily fingerprint, never the address', async () => {
    const s = await start();
    try {
      await s.chat(ask('hello'), { ip: '203.0.113.77' });
      const ns = await s.mf.getDurableObjectNamespace('ALLOWANCE');
      const stub = ns.get(ns.idFromName('global'));
      assert.equal(await stub.rows(), 2, 'one row for the person, one for everyone');
      const dump = JSON.stringify(await stub.dump());
      assert.ok(!dump.includes('203.0.113.77'), 'no address is stored');
      assert.match(dump, /[0-9a-f]{64}/, 'a fingerprint is');
    } finally { await s.close(); }
  });

  test("a new day starts the counts again and deletes yesterday's", async () => {
    const s = await start();
    try {
      const ns = await s.mf.getDurableObjectNamespace('ALLOWANCE');
      const stub = ns.get(ns.idFromName('global'));
      const a = await stub.reserve({ day: '2026-01-01', ip: '198.51.100.50', perPerson: 2, total: 10 });
      const b = await stub.reserve({ day: '2026-01-01', ip: '198.51.100.50', perPerson: 2, total: 10 });
      const c = await stub.reserve({ day: '2026-01-01', ip: '198.51.100.50', perPerson: 2, total: 10 });
      assert.deepEqual([a.ok, a.left, b.ok, b.left, c.ok, c.why], [true, 1, true, 0, false, 'limit']);
      const d = await stub.reserve({ day: '2026-01-02', ip: '198.51.100.50', perPerson: 2, total: 10 });
      assert.equal(d.ok, true); assert.equal(d.left, 1);
      assert.equal(await stub.rows(), 2, "only today's two counters are kept (the person and the total)");
      // a late answer for yesterday gives nothing back to today
      await stub.refund({ day: '2026-01-01', ip: '198.51.100.50' });
      assert.equal((await stub.peek({ day: '2026-01-02', ip: '198.51.100.50', perPerson: 2, total: 10 })).left, 1);
    } finally { await s.close(); }
  });

  test('no allowance can be set to unlimited by mistake: bad settings fall back to safe ones', async () => {
    const s = await start({ DAILY_REQUESTS_PER_PERSON: 'lots', DAILY_REQUESTS_TOTAL: '-5', MAX_CHARS_PER_REQUEST: '999999999', MAX_OUTPUT_TOKENS: 'big', MODELS: 'not a model' });
    try {
      const i = (await s.info()).json();
      assert.equal(i.perPerson, 20);
      assert.equal(i.maxChars, 200000);
      assert.equal(i.maxTokens, 8192);
      assert.deepEqual(i.models, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
      const f = await s.fetch('/', {});
      assert.match(f.text, /190 for everyone together/);
    } finally { await s.close(); }
  });
});

describe("when Groq can't write", () => {
  let s;
  before(async () => { s = await start({ DAILY_REQUESTS_PER_PERSON: '100', DAILY_REQUESTS_TOTAL: '100' }); });
  after(() => s.close());

  test("Groq's minute limit is passed on with when to try again, without the organisation id", async () => {
    const r = await s.chat(ask('FAIL429TPM'));
    assert.equal(r.status, 429);
    assert.equal(err(r).code, 'rate_limit_exceeded');
    assert.equal(r.headers.get('retry-after'), '8');
    assert.equal(r.headers.get('x-ratelimit-reset-tokens'), '7.5s');
    assert.match(r.headers.get('access-control-expose-headers'), /x-ratelimit-reset-tokens/i);
    assert.match(err(r).message, /tokens per minute \(TPM\)/);
    assert.match(err(r).message, /try again in 7\.5s/);
    assert.ok(!/org_|organization|https?:/.test(r.text), 'no organisation id or links: ' + r.text);
  });

  test("Groq's daily limit keeps the words that say it is daily", async () => {
    const r = await s.chat(ask('FAIL429TPD'));
    assert.equal(r.status, 429);
    assert.match(err(r).message, /tokens per day \(TPD\)/);
    assert.equal(r.headers.get('retry-after'), '1296');
  });

  test('a request too large for the minute keeps its numbers, so the app can shorten the text', async () => {
    const r = await s.chat(ask('FAIL413'));
    assert.equal(r.status, 413);
    assert.match(err(r).message, /Limit 8000, Requested 9500/);
  });

  test('a model that is gone is answered as gone', async () => {
    const r = await s.chat(ask('FAIL404'));
    assert.equal(r.status, 404);
    assert.equal(err(r).code, 'model_not_found');
  });

  test("Groq's other refusals are passed on tidied, never with the key", async () => {
    const r = await s.chat(ask('FAIL400'));
    assert.equal(r.status, 400);
    assert.equal(err(r).code, 'input');
    assert.match(err(r).message, /reduce the length/);
    KEY_FREE(r);
  });

  test('Groq being down or unreachable is "busy", with when to try again if Groq said', async () => {
    for (const [m, ra] of [['FAIL500', null], ['FAIL503', '20'], ['NETFAIL', null], ['FAILHTML', null]]) {
      const r = await s.chat(ask(m));
      assert.equal(r.status, 502, m);
      assert.equal(err(r).code, 'busy', m);
      assert.equal(r.headers.get('retry-after'), ra, m);
      assert.ok(!/bad gateway|html/i.test(r.text), m);
    }
  });

  test('a key Groq rejects, or a blocked account, means the server is not set up', async () => {
    for (const m of ['FAIL403']) {
      const r = await s.chat(ask(m));
      assert.equal(r.status, 503);
      assert.equal(err(r).code, 'not_set_up');
    }
    const s2 = await start({ GROQ_API_KEY: 'gsk_aWrongKeyThatGroqDoesNotKnow000000000' });
    try {
      const r = await s2.chat(ask('hello'));
      assert.equal(r.status, 503);
      assert.equal(err(r).code, 'not_set_up');
      assert.match(err(r).message, /isn't set up/);
      KEY_FREE(r);
      assert.equal((await s2.info()).json().left, 3, 'given back');
    } finally { await s2.close(); }
  });

  test('without a key the server says it is not set up and never calls Groq', async () => {
    const s2 = await start({ GROQ_API_KEY: undefined });
    try {
      const r = await s2.chat(ask('hello'));
      assert.equal(r.status, 503);
      assert.equal(err(r).code, 'not_set_up');
      assert.equal(s2.calls.length, 0);
      assert.equal((await s2.info()).json().ready, false);
      const f = await s2.fetch('/', {});
      assert.match(f.text, /^Doomscroll Lectures script server: not set up yet\./);
      assert.match(f.text, /GROQ_API_KEY/);
    } finally { await s2.close(); }
  });

  test('no answer ever contains the key', () => { s.seen.forEach(KEY_FREE); });
});
