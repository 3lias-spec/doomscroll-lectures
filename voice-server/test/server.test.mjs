/* The voice server: who may use it, what it sends to Speechify, the daily allowance, and failures. */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, KEY, APP, text } from './helpers.mjs';

const KEY_FREE = r => {
  assert.ok(!r.text.includes(KEY), 'the key must never be in an answer');
  for (const [k, v] of r.headers) assert.ok(!String(v).includes(KEY), 'the key must never be in a header (' + k + ')');
};

describe('voicing a line', () => {
  let s;
  before(async () => { s = await start(); });
  after(() => s.close());

  test('a valid line is voiced by Speechify and the answer comes back unchanged', async () => {
    const r = await s.speak({ text: 'Hello there, Momo.', voice: 'sabrina' });
    assert.equal(r.status, 200);
    const body = r.json();
    assert.equal(body.audio_format, 'mp3');
    assert.equal(Buffer.from(body.audio_data, 'base64').toString(), 'ID3fake-mp3:Hello there, Momo.');
    assert.equal(body.speech_marks.chunks.length, 3);
    assert.equal(r.headers.get('content-type'), 'application/json');
    assert.equal(r.headers.get('access-control-allow-origin'), APP);
    assert.match(r.headers.get('access-control-expose-headers'), /X-Voices-Left/);
    assert.equal(r.headers.get('x-voices-left'), String(1000 - 'Hello there, Momo.'.length));
    assert.match(r.headers.get('x-voices-reset'), /^\d{4}-\d\d-\d\dT00:00:00\.000Z$/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('vary'), 'Origin');
  });

  test('Speechify gets exactly the fixed model, format and the key, and nothing about the person', async () => {
    const before = s.calls.length;
    await s.speak({ text: 'Square the short sides.', voice: 'harper_32', extra: 'ignored', model: 'something-else' });
    const c = s.calls[before];
    assert.equal(c.url, 'https://api.speechify.ai/v1/audio/speech');
    assert.equal(c.method, 'POST');
    assert.equal(c.headers.authorization, 'Bearer ' + KEY);
    assert.equal(c.headers['content-type'], 'application/json');
    assert.equal(c.headers['cf-connecting-ip'], undefined);
    assert.equal(c.headers.origin, undefined);
    const b = JSON.parse(c.body);
    assert.deepEqual(Object.keys(b).sort(), ['audio_format', 'input', 'model', 'safety_identifier', 'voice_id']);
    assert.equal(b.input, 'Square the short sides.');
    assert.equal(b.voice_id, 'harper_32');
    assert.equal(b.model, 'simba-3.5');
    assert.equal(b.audio_format, 'mp3');
    assert.match(b.safety_identifier, /^[a-f0-9]{32}$/);
    assert.ok(!b.safety_identifier.includes('203'), 'the safety id is a fingerprint, not the address');
  });

  test('a language is passed on when the line is not English', async () => {
    const before = s.calls.length;
    const r = await s.speak({ text: 'Hej allihop!', voice: 'sabrina', lang: 'sv-SE' });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(s.calls[before].body).language, 'sv-SE');
  });

  test('spaces are tidied before voicing and counting', async () => {
    const before = s.calls.length;
    const r = await s.speak({ text: '  one\n\ttwo   three  ', voice: 'sabrina' }, { ip: '203.0.113.50' });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(s.calls[before].body).input, 'one two three');
    assert.equal(r.headers.get('x-voices-left'), String(1000 - 'one two three'.length));
  });

  test('no answer ever contains the key', () => { s.seen.forEach(KEY_FREE); });
});

describe('who may use it', () => {
  let s;
  before(async () => { s = await start(); });
  after(() => s.close());

  test('the browser check before a request is answered for the app', async () => {
    const r = await s.fetch('/v1/speak', { method: 'OPTIONS', headers: { Origin: APP, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), APP);
    assert.match(r.headers.get('access-control-allow-methods'), /POST/);
    assert.match(r.headers.get('access-control-allow-headers'), /Content-Type/i);
    assert.equal(r.headers.get('access-control-max-age'), '86400');
    assert.equal(r.headers.get('access-control-allow-credentials'), null);
  });

  test('another website gets no permission', async () => {
    const r = await s.fetch('/v1/speak', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  });

  test('a request from another website is refused before anything is voiced', async () => {
    const before = s.calls.length;
    const r = await s.speak({ text: 'hello', voice: 'sabrina' }, { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    assert.equal(r.json().error, 'origin');
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    assert.equal(s.calls.length, before);
  });

  test('look-alike addresses are refused', async () => {
    for (const o of ['https://app.example.evil.example', 'http://app.example', 'https://app.example:8443', 'https://xapp.example', 'https://app.example/']) {
      const r = await s.speak({ text: 'hello', voice: 'sabrina' }, { origin: o });
      assert.equal(r.status, 403, o);
    }
  });

  test('a request without an Origin is refused', async () => {
    const r = await s.speak({ text: 'hello', voice: 'sabrina' }, { origin: null });
    assert.equal(r.status, 403);
  });

  test('the app opened from a folder (Origin: null) may use it when that is allowed', async () => {
    const r = await s.speak({ text: 'hello from a folder', voice: 'sabrina' }, { origin: 'null' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), 'null');
  });

  test('folder use can be switched off', async () => {
    const s2 = await start({ ALLOWED_ORIGINS: 'https://app.example' });
    try {
      const r = await s2.speak({ text: 'hello', voice: 'sabrina' }, { origin: 'null' });
      assert.equal(r.status, 403);
    } finally { await s2.close(); }
  });

  test('only POST voices, only GET reads the info, and other addresses do not exist', async () => {
    assert.equal((await s.fetch('/v1/speak', { headers: { Origin: APP } })).status, 405);
    assert.equal((await s.fetch('/v1/speak', { method: 'PUT', headers: { Origin: APP }, body: '{}' })).status, 405);
    assert.equal((await s.fetch('/v1/info', { method: 'POST', headers: { Origin: APP }, body: '{}' })).status, 405);
    assert.equal((await s.fetch('/v1/voices', { headers: { Origin: APP } })).status, 404);
    assert.equal((await s.fetch('/v1/audio/speech', { method: 'POST', headers: { Origin: APP }, body: '{}' })).status, 404);
  });

  test('every answer carries the safety headers', async () => {
    const r = await s.fetch('/nope', {});
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.match(r.headers.get('strict-transport-security'), /max-age=\d+/);
  });

  test('no answer ever contains the key', () => { s.seen.forEach(KEY_FREE); });
});

describe('checking what is sent', () => {
  let s;
  before(async () => { s = await start(); });
  after(() => s.close());
  const bad = async (body, o, code = 'input', status = 400) => {
    const before = s.calls.length;
    const r = await s.speak(body, o);
    assert.equal(r.status, status, JSON.stringify(body) + ' -> ' + r.text);
    assert.equal(r.json().error, code);
    assert.equal(typeof r.json().message, 'string');
    assert.equal(r.headers.get('access-control-allow-origin'), APP, 'the app can read why');
    assert.equal(s.calls.length, before, 'nothing went to Speechify');
    return r;
  };

  test('broken or missing text is refused', async () => {
    await bad(null, { raw: '{not json' });
    await bad(null, { raw: '[]' });
    await bad({ voice: 'sabrina' });
    await bad({ text: '', voice: 'sabrina' });
    await bad({ text: '   \n ', voice: 'sabrina' });
    await bad({ text: 42, voice: 'sabrina' });
    await bad({ text: ['a'], voice: 'sabrina' });
  });
  test('text over the limit for one request is refused', async () => {
    const r = await bad({ text: text(501), voice: 'sabrina' });
    assert.match(r.json().message, /500/);
    const ok = await s.speak({ text: text(500), voice: 'sabrina' }, { ip: '198.51.100.200' });
    assert.equal(ok.status, 200);
  });
  test('markup and control characters are refused', async () => {
    await bad({ text: '<speak>hi</speak>', voice: 'sabrina' });
    await bad({ text: 'a > b', voice: 'sabrina' });
    await bad({ text: 'bell\u0007', voice: 'sabrina' });
    await bad({ text: 'nul\u0000', voice: 'sabrina' });
    await bad({ text: 'del\u007f', voice: 'sabrina' });
  });
  test('only the listed voices can be used', async () => {
    await bad({ text: 'hi', voice: 'george' }, {}, 'voice');
    await bad({ text: 'hi', voice: '' }, {}, 'voice');
    await bad({ text: 'hi' }, {}, 'voice');
    await bad({ text: 'hi', voice: '../v1/voices' }, {}, 'voice');
    await bad({ text: 'hi', voice: { id: 'sabrina' } }, {}, 'voice');
  });
  test('languages must look like en-US or sv', async () => {
    for (const lang of ['english', 'en_US', 'en-us-x', 'EN-US', '../', 1, 'en-USA']) await bad({ text: 'hi', voice: 'sabrina', lang });
    for (const lang of ['sv', 'pt-BR', 'yue-HK']) {
      const r = await s.speak({ text: 'hi', voice: 'sabrina', lang }, { ip: '198.51.100.201' });
      assert.equal(r.status, 200, lang);
    }
  });
  test('only JSON is accepted', async () => {
    await bad(null, { type: 'text/plain', raw: JSON.stringify({ text: 'hi', voice: 'sabrina' }) }, 'input', 415);
    await bad(null, { type: 'application/x-www-form-urlencoded', raw: 'text=hi&voice=sabrina' }, 'input', 415);
  });
  test('a huge request is refused without reading it all', async () => {
    await bad(null, { raw: JSON.stringify({ text: 'x', voice: 'sabrina', pad: text(20000) }) }, 'input', 413);
  });
  test('no answer ever contains the key', () => { s.seen.forEach(KEY_FREE); });
});

describe('the daily allowance', () => {
  test('one person gets their daily characters, then a clear "come back tomorrow"', async () => {
    const s = await start();
    try {
      for (let i = 0; i < 3; i++) assert.equal((await s.speak({ text: text(300), voice: 'sabrina' }, { ip: '198.51.100.1' })).status, 200);
      const r = await s.speak({ text: text(300), voice: 'sabrina' }, { ip: '198.51.100.1' });
      assert.equal(r.status, 429);
      const j = r.json();
      assert.equal(j.error, 'limit');
      assert.equal(j.left, 100);
      assert.match(j.resetsAt, /T00:00:00\.000Z$/);
      assert.ok(Date.parse(j.resetsAt) > Date.now() && Date.parse(j.resetsAt) <= Date.now() + 86400000);
      assert.equal(r.headers.get('access-control-allow-origin'), APP);
      const exact = await s.speak({ text: text(100), voice: 'sabrina' }, { ip: '198.51.100.1' });
      assert.equal(exact.status, 200);
      assert.equal(exact.headers.get('x-voices-left'), '0');
      assert.equal((await s.speak({ text: 'a', voice: 'sabrina' }, { ip: '198.51.100.1' })).status, 429);
      assert.equal((await s.speak({ text: text(300), voice: 'sabrina' }, { ip: '198.51.100.2' })).status, 200, 'someone else is not affected');
      assert.equal(s.calls.length, 5);
    } finally { await s.close(); }
  });

  test('an IPv6 home network (/64) shares one allowance', async () => {
    const s = await start();
    try {
      assert.equal((await s.speak({ text: text(500), voice: 'sabrina' }, { ip: '2001:db8:1:2::1' })).status, 200);
      assert.equal((await s.speak({ text: text(500), voice: 'sabrina' }, { ip: '2001:db8:1:2::1' })).status, 200);
      assert.equal((await s.speak({ text: text(10), voice: 'sabrina' }, { ip: '2001:0db8:0001:0002:ffff:0:0:9' })).status, 429, 'same /64');
      assert.equal((await s.speak({ text: text(500), voice: 'sabrina' }, { ip: '2001:db8:1:3::1' })).status, 200, 'another /64');
    } finally { await s.close(); }
  });

  test('when everyone together has used today\'s total, it closes for the day', async () => {
    const s = await start();
    try {
      for (const ip of ['198.51.100.10', '198.51.100.11', '198.51.100.12']) assert.equal((await s.speak({ text: text(500), voice: 'sabrina' }, { ip })).status, 200);
      for (const ip of ['198.51.100.10', '198.51.100.11', '198.51.100.12']) assert.equal((await s.speak({ text: text(500), voice: 'sabrina' }, { ip })).status, 200);
      const r = await s.speak({ text: 'hello', voice: 'sabrina' }, { ip: '198.51.100.13' });
      assert.equal(r.status, 429);
      assert.equal(r.json().error, 'closed');
      assert.equal(r.json().left, 1000);
    } finally { await s.close(); }
  });

  test('many requests at once cannot get more than the allowance', async () => {
    const s = await start();
    try {
      const rs = await Promise.all(Array.from({ length: 10 }, () => s.speak({ text: text(300), voice: 'sabrina' }, { ip: '198.51.100.20' })));
      assert.equal(rs.filter(r => r.status === 200).length, 3);
      assert.equal(rs.filter(r => r.status === 429).length, 7);
      assert.equal(s.calls.length, 3);
    } finally { await s.close(); }
  });

  test('a failed voicing is given back', async () => {
    const s = await start();
    try {
      const ip = '198.51.100.30';
      for (const t of ['FAIL500 x', 'FAIL429 x', 'NETFAIL x', 'FAIL401 x', 'FAIL400 x']) {
        const r = await s.speak({ text: t + text(300), voice: 'sabrina' }, { ip });
        assert.notEqual(r.status, 200, t);
      }
      const ok = await s.speak({ text: text(10), voice: 'sabrina' }, { ip });
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get('x-voices-left'), '990', 'only the line that worked was counted');
    } finally { await s.close(); }
  });

  test('the info says how much is left and which voices there are', async () => {
    const s = await start();
    try {
      await s.speak({ text: text(250), voice: 'sabrina' }, { ip: '198.51.100.40' });
      const r = await s.info({ ip: '198.51.100.40' });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('access-control-allow-origin'), APP);
      const j = r.json();
      assert.equal(j.ready, true);
      assert.equal(j.model, 'simba-3.5');
      assert.deepEqual(j.voices, [{ id: 'sabrina', name: 'Sabrina', gender: 'female' }, { id: 'harper_32', name: 'Harper', gender: 'female' }, { id: 'imogen_32', name: 'Imogen', gender: 'female' }]);
      assert.deepEqual(j.defaults, { t: 'sabrina', s: 'harper_32' });
      assert.equal(j.perPerson, 1000);
      assert.equal(j.left, 750);
      assert.equal(j.open, true);
      assert.equal(j.maxChars, 500);
      assert.match(j.resetsAt, /T00:00:00\.000Z$/);
      assert.equal((await s.info({ ip: '198.51.100.41' })).json().left, 1000);
      assert.equal((await s.info({ origin: 'https://evil.example' })).status, 403);
    } finally { await s.close(); }
  });

  test('a new day starts with a fresh allowance and yesterday\'s counts are deleted', async () => {
    const s = await start();
    try {
      const ns = await s.mf.getDurableObjectNamespace('ALLOWANCE');
      const stub = ns.get(ns.idFromName('global'));
      const a = await stub.reserve({ day: '2026-01-01', ip: '198.51.100.50', chars: 900, perPerson: 1000, total: 3000 });
      assert.equal(a.ok, true); assert.equal(a.left, 100);
      const b = await stub.reserve({ day: '2026-01-01', ip: '198.51.100.50', chars: 200, perPerson: 1000, total: 3000 });
      assert.equal(b.ok, false); assert.equal(b.why, 'limit');
      const c = await stub.reserve({ day: '2026-01-02', ip: '198.51.100.50', chars: 200, perPerson: 1000, total: 3000 });
      assert.equal(c.ok, true); assert.equal(c.left, 800);
      assert.equal(await stub.rows(), 2, 'only today\'s two counters are kept (the person and the total)');
      assert.notEqual(a.sid, c.sid, 'the fingerprint changes every day');
    } finally { await s.close(); }
  });

  test('no allowance can be set to unlimited by mistake: bad settings fall back to safe ones', async () => {
    const s = await start({ DAILY_CHARS_PER_PERSON: 'lots', DAILY_CHARS_TOTAL: '-5', MAX_CHARS_PER_REQUEST: '999999' });
    try {
      const j = (await s.info()).json();
      assert.equal(j.perPerson, 4000);
      assert.equal(j.maxChars, 2000);
      const r = await s.speak({ text: text(2001), voice: 'sabrina' });
      assert.equal(r.status, 400);
      const t = await s.speak({ text: text(10), voice: 'sabrina' });
      assert.equal(t.status, 200);
      assert.equal(t.headers.get('x-voices-left'), '3990');
    } finally { await s.close(); }
  });
});

describe('when Speechify or the setup has a problem', () => {
  let s;
  before(async () => { s = await start(); });
  after(() => s.close());
  const cases = [
    ['FAIL429', 503, 'busy'], ['FAIL500', 503, 'busy'], ['FAIL502', 503, 'busy'], ['FAIL503', 503, 'busy'], ['NETFAIL', 503, 'busy'],
    ['FAIL401', 503, 'config'], ['FAIL403', 503, 'config'], ['FAIL402', 503, 'closed'],
    ['FAIL400', 400, 'input'], ['FAIL404', 400, 'input'], ['FAIL413', 400, 'input']
  ];
  for (const [marker, status, code] of cases) {
    test(marker + ' becomes "' + code + '" with a plain message and no details from Speechify', async () => {
      const r = await s.speak({ text: marker + ' hello', voice: 'sabrina' }, { ip: '198.51.100.60' });
      assert.equal(r.status, status);
      const j = r.json();
      assert.equal(j.error, code);
      assert.ok(j.message.length > 10);
      assert.ok(!/fail \d|detail that mentions|request_id|r2/.test(r.text), 'Speechify\'s own error text is not passed on');
      assert.equal(r.headers.get('access-control-allow-origin'), APP);
      if (marker === 'FAIL429') assert.equal(r.headers.get('retry-after'), '7');
    });
  }
  test('no answer ever contains the key', () => { s.seen.forEach(KEY_FREE); });
});

describe('before the key is added', () => {
  let s;
  before(async () => { s = await start({ SPEECHIFY_API_KEY: undefined }); });
  after(() => s.close());
  test('voicing says the server is not set up yet, and counts nothing', async () => {
    const r = await s.speak({ text: 'hello', voice: 'sabrina' });
    assert.equal(r.status, 503);
    assert.equal(r.json().error, 'config');
    assert.equal(s.calls.length, 0);
    assert.equal((await s.info()).json().ready, false);
    assert.equal((await s.info()).json().left, 1000);
  });
  test('the front page says what is missing', async () => {
    const r = await s.fetch('/', {});
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/plain/);
    assert.match(r.text, /SPEECHIFY_API_KEY/);
    assert.match(r.text, /not set up/i);
  });
});

describe('the front page', () => {
  test('says it is ready and shows the settings, never the key', async () => {
    const s = await start();
    try {
      const r = await s.fetch('/', {});
      assert.equal(r.status, 200);
      assert.match(r.text, /ready/i);
      assert.match(r.text, /sabrina/);
      assert.match(r.text, /1000/);
      assert.match(r.text, /3000/);
      KEY_FREE(r);
      assert.equal(s.calls.length, 0, 'opening the page costs nothing');
    } finally { await s.close(); }
  });
});
