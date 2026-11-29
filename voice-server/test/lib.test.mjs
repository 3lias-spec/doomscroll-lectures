/* The small rules the server is built from, tested on their own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { ipKey, dayOf, nextReset, parseVoices, num, origins, originAllowed, cleanText, cleanLang } from '../src/lib.js';

test('IPv4 addresses are used as they are; IPv6 addresses by their /64 network', () => {
  assert.equal(ipKey('203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey('2001:db8:1:2::1'), '2001:db8:1:2');
  assert.equal(ipKey('2001:0DB8:0001:0002:ffff:0:0:9'), '2001:db8:1:2');
  assert.equal(ipKey('::1'), '0:0:0:0');
  assert.equal(ipKey('fe80::1%eth0'), 'fe80:0:0:0');
  assert.equal(ipKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey(''), 'unknown');
  assert.equal(ipKey(null), 'unknown');
  assert.equal(ipKey('not an address'), 'unknown');
});

test('days run on UTC and the reset is the next UTC midnight', () => {
  const t = Date.UTC(2026, 10, 29, 23, 59, 59);
  assert.equal(dayOf(t), '2026-11-29');
  assert.equal(dayOf(t + 1000), '2026-11-30');
  assert.equal(nextReset(t), '2026-11-30T00:00:00.000Z');
  assert.equal(nextReset(Date.UTC(2026, 11, 31, 12)), '2027-01-01T00:00:00.000Z');
});

test('the voice list is read from "id:Name:gender" entries and junk is skipped', () => {
  assert.deepEqual(parseVoices('sabrina:Sabrina:female, harper_32:Harper:female,imogen_32:Imogen'), [
    { id: 'sabrina', name: 'Sabrina', gender: 'female' }, { id: 'harper_32', name: 'Harper', gender: 'female' }, { id: 'imogen_32', name: 'Imogen', gender: '' }]);
  assert.deepEqual(parseVoices('bad id:X, ok:<b>Name</b>:female, ../x:Y, fine:Fine:robot, fine:Again'), [{ id: 'fine', name: 'Fine', gender: '' }]);
  assert.deepEqual(parseVoices(''), []);
  assert.deepEqual(parseVoices(undefined), []);
  assert.equal(parseVoices(Array.from({ length: 80 }, (_, i) => 'v' + i).join(',')).length, 40, 'at most 40 voices');
});

test('numbers from the settings: whole numbers in range, otherwise the safe default', () => {
  assert.equal(num('1000', 4000, 0, 1e7), 1000);
  assert.equal(num(' 250 ', 4000, 0, 1e7), 250);
  assert.equal(num('lots', 4000, 0, 1e7), 4000);
  assert.equal(num('-5', 4000, 0, 1e7), 4000);
  assert.equal(num('1e9', 4000, 0, 1e7), 4000);
  assert.equal(num('12.5', 4000, 0, 1e7), 4000);
  assert.equal(num(undefined, 4000, 0, 1e7), 4000);
  assert.equal(num('999999', 800, 50, 2000), 2000, 'too big is capped');
  assert.equal(num('10', 800, 50, 2000), 50, 'too small is raised');
});

test('allowed origins: exact matches only, "null" only when listed', () => {
  const list = origins('https://app.example, null ,https://other.example/ , bad origin');
  assert.deepEqual(list, ['https://app.example', 'null', 'https://other.example']);
  assert.equal(originAllowed('https://app.example', list), true);
  assert.equal(originAllowed('null', list), true);
  assert.equal(originAllowed('https://other.example', list), true);
  for (const o of ['https://app.example.evil', 'http://app.example', 'https://APP.example', '', null, undefined, 'https://app.example:443x'])
    assert.equal(originAllowed(o, list), false, String(o));
  assert.equal(originAllowed('null', origins('https://app.example')), false);
});

test('text: spaces tidied; markup, control characters and over-long text refused', () => {
  assert.deepEqual(cleanText('  a\n b\t c ', 500), { text: 'a b c' });
  assert.equal(cleanText('', 500).error, 'input');
  assert.equal(cleanText('   ', 500).error, 'input');
  assert.equal(cleanText(5, 500).error, 'input');
  assert.equal(cleanText('<b>', 500).error, 'input');
  assert.equal(cleanText('x\u0001', 500).error, 'input');
  assert.equal(cleanText('x'.repeat(501), 500).error, 'input');
  assert.deepEqual(cleanText('x'.repeat(500), 500), { text: 'x'.repeat(500) });
  assert.deepEqual(cleanText('Ça va? 你好! a² + b² = c²', 500), { text: 'Ça va? 你好! a² + b² = c²' });
});

test('languages look like en-US, pt-BR or sv', () => {
  assert.deepEqual(cleanLang(undefined), { lang: '' });
  assert.deepEqual(cleanLang(''), { lang: '' });
  assert.deepEqual(cleanLang('sv-SE'), { lang: 'sv-SE' });
  assert.deepEqual(cleanLang('sv'), { lang: 'sv' });
  assert.deepEqual(cleanLang('yue-HK'), { lang: 'yue-HK' });
  for (const bad of ['english', 'en_US', 'EN-US', 'en-us', 'en-USA', 1, {}, '../']) assert.equal(cleanLang(bad).error, 'input', String(bad));
});

test('the server never writes to the log, and the setup keeps the key secret', () => {
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8') + readFileSync(new URL('../src/lib.js', import.meta.url), 'utf8');
  assert.ok(!/console\./.test(src), 'no console logging (nothing about people or their text is kept)');
  const cfg = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  const json = JSON.parse(cfg.replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(json.main, 'src/index.js');
  assert.equal(json.observability.enabled, false, 'request logs are off');
  assert.equal(json.workers_dev, true);
  assert.equal(json.vars.SPEECHIFY_API_KEY, undefined, 'the key is never a plain setting');
  assert.ok(!/sk[-_]/.test(cfg), 'no key-like text in the settings file');
  assert.deepEqual(json.durable_objects.bindings, [{ name: 'ALLOWANCE', class_name: 'Allowance' }]);
  assert.deepEqual(json.migrations, [{ tag: 'v1', new_sqlite_classes: ['Allowance'] }]);
  for (const k of ['ALLOWED_ORIGINS', 'DAILY_CHARS_PER_PERSON', 'DAILY_CHARS_TOTAL', 'MAX_CHARS_PER_REQUEST', 'VOICES']) assert.equal(typeof json.vars[k], 'string', k);
  assert.equal(json.vars.ALLOWED_ORIGINS, 'https://3lias-spec.github.io', 'only the website by default');
  const example = readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8');
  assert.match(example, /^SPEECHIFY_API_KEY=/m, 'the deploy button asks for the key');
  assert.ok(existsSync(new URL('../.gitignore', import.meta.url)));
  assert.match(readFileSync(new URL('../.gitignore', import.meta.url), 'utf8'), /^\.dev\.vars$/m, 'a real key file is never committed');
});
