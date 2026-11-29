/* Doomscroll Lectures: built-in real voices (Speechify, model Simba 3.5), through the app's own voice server.
   - Nobody needs a key: the app's owner keeps their Speechify key on a small server (voice-server/, a Cloudflare
     Worker), and this file asks that server to voice one line at a time. The server's address is set when the app
     is built (a <meta name="dsl-voice-server"> tag); without one, real voices are simply not offered.
   - The server gives each person a daily allowance of characters. When it is used up, lines fail with "limit"
     (or "closed" when everyone's total for the day is used up) and nothing more is asked until the reset time, so
     the app can switch to its built-in voice.
   - The words of a lecture go to the voice server and on to Speechify to be voiced. Nothing else is sent: no
     cookies, no referrer, no account.
   - A conversation is voiced line by line, each in its speaker's voice, with a short pause between lines. Every
     word keeps who said it, and turns say when each line starts and ends. Voiced lines can be kept (a cache passed
     in by the app), so a line is never voiced, or counted, twice.
   - Requests run two at a time, busy answers and network blips are retried, and a lecture's requests can be
     cancelled. */
(function (root) {
  'use strict';
  const SR = 24000, SLOTS = 2, TIMEOUT_MS = 90000, MAX_B64 = 40e6, INFO_TTL = 120000;
  const PART_GAP = 0.12, LINE_GAP = 0.22, FORMATS = ['wav', 'mp3', 'ogg', 'aac', 'pcm'];
  const URL_RE = /^(https:\/\/[a-z0-9.-]+(?::\d{1,5})?|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?)\/?$/i;
  const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  // language codes -> the language tags Speechify expects (English needs none: the voices speak it already)
  const LANGS = { sv: 'sv-SE', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', pt: 'pt-BR', nl: 'nl-NL', da: 'da-DK', nb: 'nb-NO', no: 'nb-NO', nn: 'nb-NO',
    fi: 'fi-FI', pl: 'pl-PL', cs: 'cs-CZ', sk: 'sk-SK', hu: 'hu-HU', ro: 'ro-RO', el: 'el-GR', tr: 'tr-TR', ru: 'ru-RU', uk: 'uk-UA', ar: 'ar-SA', he: 'he-IL',
    hi: 'hi-IN', bn: 'bn-IN', ta: 'ta-IN', te: 'te-IN', mr: 'mr-IN', ur: 'ur-PK', fa: 'fa-IR', id: 'id-ID', ms: 'ms-MY', th: 'th-TH', vi: 'vi-VN', ja: 'ja-JP',
    ko: 'ko-KR', zh: 'zh-CN', ca: 'ca-ES', hr: 'hr-HR', bg: 'bg-BG', sr: 'sr-RS', sl: 'sl-SI', lt: 'lt-LT', lv: 'lv-LV', et: 'et-EE', tl: 'fil-PH', fil: 'fil-PH', sw: 'sw-KE', af: 'af-ZA' };

  class RVError extends Error {
    constructor(code, message, extra) { super(message); this.name = 'RVError'; this.code = code; Object.assign(this, extra || {}); }
  }
  const MSG = {
    off: 'Real voices aren\'t set up in this copy of the app.',
    limit: 'You\'ve used today\'s real voices. They come back tomorrow.',
    closed: 'Today\'s real voices are used up for everyone. They come back tomorrow.',
    busy: 'The voice service is busy. Try again in a moment.',
    config: 'Real voices aren\'t working right now (the voice server needs its setup checked).',
    origin: 'Real voices work only in the app on its website, not from a downloaded folder.',
    voice: 'That voice isn\'t available any more. Pick another one in the Voice studio.',
    input: 'This line couldn\'t be voiced.',
    net: 'Couldn\'t reach the voice server. Check your internet connection.',
    bad: 'The voice server sent an answer the app couldn\'t use.',
    cancelled: 'Cancelled.'
  };
  const fail = (code, extra) => new RVError(code, MSG[code], extra);

  /* ---------- setup and state ---------- */
  let base = '', opts = {}, infoCache = null, block = null, left = null, resetsAt = '', maxChars = 0, model = 'simba-3.5';
  function configure(url, o) {
    const m = URL_RE.exec(String(url || '').trim());
    if (!m) return false;
    base = m[1].toLowerCase(); opts = o || {}; infoCache = null; block = null; left = null; resetsAt = ''; maxChars = 0;
    return true;
  }
  const ready = () => !!base;
  const nextMidnight = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString(); };
  function blocked() { if (block && Date.now() >= block.until) block = null; return block; }
  function setBlock(why, at, l) {
    const reset = at || nextMidnight(), until = Date.parse(reset);
    block = isFinite(until) && until > Date.now() ? { why, until, reset, left: Number.isFinite(l) ? l : null } : null;
  }
  const blockError = () => fail(block.why, { resetsAt: new Date(block.until).toISOString() });
  /* the server refusing this page (another address, or the app opened from a folder) pauses real voices for the day;
     a server that isn't set up properly, for ten minutes; no connection, for two. Meanwhile the app uses its built-in
     voice, which works offline. */
  const later = ms => new Date(Date.now() + ms).toISOString();
  function pauseFor(e) {
    if (e.code === 'limit' || e.code === 'closed') setBlock(e.code, e.resetsAt, e.left);
    else if (e.code === 'origin') setBlock('origin', later(12 * 3600e3));
    else if (e.code === 'config') setBlock('config', later(10 * 60e3));
    else if (e.code === 'net') setBlock('net', later(2 * 60e3));
  }
  const unblock = () => { block = null; };
  const status = () => ({ left, resetsAt, blocked: blocked() ? { why: block.why, until: block.until } : null });

  /* ---------- text and languages ---------- */
  const tidy = s => String(s == null ? '' : s).replace(/[<>]/g, ' ').replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim();
  function langTag(code) {
    const c = String(code || '').trim();
    const m = /^([a-z]{2,3})(?:[-_]([a-z]{2}))?$/i.exec(c);
    if (!m) return '';
    const l = m[1].toLowerCase();
    if (l === 'en') return '';
    if (m[2]) return l + '-' + m[2].toUpperCase();
    return LANGS[l] || l;
  }
  /** text -> parts of at most max characters, split at sentence ends, then at commas, then at spaces */
  function splitText(text, max) {
    if (text.length <= max) return [text];
    const pack = (pieces, sep, deeper) => {
      const out = []; let cur = '';
      for (const p of pieces) {
        if (p.length > max) { if (cur) { out.push(cur); cur = ''; } out.push(...deeper(p)); continue; }
        if (!cur) cur = p; else if (cur.length + sep.length + p.length <= max) cur += sep + p; else { out.push(cur); cur = p; }
      }
      if (cur) out.push(cur);
      return out;
    };
    const hard = s => { const out = []; for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max)); return out; };
    const byWord = s => pack(s.split(' '), ' ', hard);
    const byClause = s => pack(s.split(/(?<=[,;:，；、])\s+/), ' ', byWord);
    return pack(text.split(/(?<=[.!?。！？…])\s+/), ' ', byClause);
  }

  /* ---------- audio ---------- */
  function b64bytes(b64) {
    if (typeof b64 !== 'string' || !b64 || b64.length > MAX_B64) throw fail('bad');
    let bin; try { bin = root.atob(b64); } catch (e) { throw fail('bad'); }
    const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function resample(x, rate) {
    if (rate === SR) return x;
    const n = Math.max(1, Math.round(x.length * SR / rate)), out = new Float32Array(n), k = rate / SR;
    for (let i = 0; i < n; i++) { const p = i * k, a = Math.floor(p), b = Math.min(x.length - 1, a + 1), f = p - a; out[i] = (x[a] || 0) * (1 - f) + (x[b] || 0) * f; }
    return out;
  }
  /** a WAV file (16-bit or float, any rate, any channels) -> one channel of 24 kHz samples */
  function decodeWav(u) {
    const v = new DataView(u.buffer, u.byteOffset, u.byteLength), tag = o => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
    if (u.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw fail('bad');
    let fmt = null, data = null;
    for (let o = 12; o + 8 <= u.length;) {
      const id = tag(o), size = v.getUint32(o + 4, true), body = o + 8;
      if (id === 'fmt ' && size >= 16) fmt = { kind: v.getUint16(body, true), ch: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
      else if (id === 'data') data = { at: body, size: Math.min(size, u.length - body) };
      o = body + size + (size & 1);
    }
    if (!fmt || !data || !fmt.ch || !fmt.rate || fmt.rate > 192000) throw fail('bad');
    const float = fmt.kind === 3 && fmt.bits === 32, pcm16 = fmt.kind === 1 && fmt.bits === 16;
    if (!float && !pcm16) throw fail('bad');
    const step = (fmt.bits / 8) * fmt.ch, n = Math.floor(data.size / step), out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < fmt.ch; c++) { const at = data.at + i * step + c * fmt.bits / 8; s += float ? v.getFloat32(at, true) : v.getInt16(at, true) / 32768; }
      out[i] = s / fmt.ch;
    }
    if (!n) throw fail('bad');
    return resample(out, fmt.rate);
  }
  function decodePcm16(u) {
    const n = u.length >> 1; if (!n) throw fail('bad');
    const v = new DataView(u.buffer, u.byteOffset, n * 2), out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = v.getInt16(i * 2, true) / 32768;
    return out;
  }
  /* compressed audio (mp3 and friends) is decoded by the browser, at 24 kHz; the bytes are copied first, because
     decoding takes over the buffer it is given and the bytes may be kept */
  async function decodeCompressed(u) {
    const AC = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    if (!AC) throw fail('bad');
    const ctx = new AC(1, 1, SR), copy = u.slice().buffer;
    const buf = await new Promise((res, rej) => { const p = ctx.decodeAudioData(copy, res, rej); if (p && typeof p.then === 'function') p.then(res, rej); });
    const ch = buf.numberOfChannels, n = buf.length, out = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
    return resample(out, buf.sampleRate);
  }
  async function decode(u, format) {
    try {
      if (format === 'wav') return decodeWav(u);
      if (format === 'pcm') return decodePcm16(u);
      return await (opts.decode ? opts.decode(u, format) : decodeCompressed(u));
    } catch (e) { throw e instanceof RVError ? e : fail('bad'); }
  }
  /* silence off both ends (a little kept); cut = seconds taken off the front */
  function trimSilence(pcm, keep = 0.05, thr = 0.004) {
    let a = 0, z = pcm.length;
    while (a < z && Math.abs(pcm[a]) < thr) a++; while (z > a && Math.abs(pcm[z - 1]) < thr) z--;
    const pad = Math.round(SR * keep); a = Math.max(0, a - pad); z = Math.min(pcm.length, z + pad);
    if (z <= a) return { pcm, cut: 0 };
    return { pcm: a === 0 && z === pcm.length ? pcm : pcm.slice(a, z), cut: a / SR };
  }
  const r3 = x => Math.round(x * 1000) / 1000;
  /** Speechify's speech marks (times in ms, words possibly nested in sentences) -> [{ w, s, e }] in seconds */
  function marksToWords(m) {
    const out = [];
    const walk = node => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node.chunks) && node.chunks.length) { node.chunks.forEach(walk); return; }
      const w = String(node.value == null ? '' : node.value).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      const s = node.start_time, e = node.end_time;
      if (!w || typeof s !== 'number' || typeof e !== 'number' || !isFinite(s) || !isFinite(e) || s < 0) return;
      out.push({ w: w.slice(0, 60), s: r3(s / 1000), e: r3(Math.max(e, s + 10) / 1000) });
    };
    walk(m);
    return out.sort((a, b) => a.s - b.s);
  }
  function finish(pcm0, words0, who) {
    const t = trimSilence(pcm0), len = t.pcm.length / SR;
    const words = words0.map(w => { const s = Math.min(len, Math.max(0, r3(w.s - t.cut))); return { w: w.w, s, e: Math.min(len, Math.max(s, r3(w.e - t.cut))), who }; });
    return { pcm: t.pcm, words };
  }
  /** pieces -> one stretch of audio, gap seconds between them; words and turns move with their piece */
  function join(parts, gap, whoOf) {
    const g = Math.round(SR * gap), len = parts.reduce((a, p) => a + p.pcm.length, 0) + g * Math.max(0, parts.length - 1);
    const pcm = new Float32Array(len), words = [], turns = []; let o = 0;
    parts.forEach((p, j) => {
      pcm.set(p.pcm, o); const off = o / SR, who = whoOf ? whoOf(j) : null;
      p.words.forEach(w => words.push({ w: w.w, s: r3(w.s + off), e: r3(w.e + off), who: who || w.who }));
      turns.push({ who: who || 't', s: r3(off), e: r3(off + p.pcm.length / SR) });
      o += p.pcm.length + g;
    });
    return { pcm, words, turns };
  }

  /* ---------- requests: two at a time, cancellable by lecture ---------- */
  const queue = [], live = new Set(); let running = 0;
  const scopeOf = s => String(s == null ? '' : s);
  const inScope = (task, sc) => sc === '' || task.scope === sc || task.scope.startsWith(sc + ':');
  function pump() {
    while (running < SLOTS && queue.length) {
      const task = queue.shift(); running++; live.add(task);
      task.run().then(task.resolve, task.reject).finally(() => { running--; live.delete(task); pump(); });
    }
  }
  function enqueue(scope, fn) {
    return new Promise((resolve, reject) => {
      const task = { scope: scopeOf(scope), ac: new AbortController(), resolve, reject };
      task.run = () => fn(task.ac.signal);
      queue.push(task); pump();
    });
  }
  function cancel(scope) {
    const sc = scopeOf(scope);
    for (let i = queue.length - 1; i >= 0; i--) if (inScope(queue[i], sc)) { const t = queue[i]; queue.splice(i, 1); t.reject(fail('cancelled')); }
    live.forEach(t => { if (inScope(t, sc)) t.ac.abort(); });
  }
  const wait = (ms, signal) => new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(fail('cancelled')); }, { once: true });
  });
  const said = m => String(m || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  function errorFor(status, body, headers) {
    const code = body && typeof body.error === 'string' ? body.error : '';
    const ra = headers && headers.get ? parseInt(headers.get('Retry-After') || '', 10) : NaN, retryAfter = isFinite(ra) ? Math.min(15, Math.max(0, ra)) : null;
    if (code === 'limit' || code === 'closed') return fail(code, { resetsAt: typeof body.resetsAt === 'string' ? body.resetsAt : '', left: Number.isFinite(body.left) ? body.left : null });
    if (code === 'voice') return fail('voice');
    if (code === 'origin') return fail('origin');
    if (code === 'config' || code === 'method' || code === 'not_found') return fail('config');
    if (code === 'input') return new RVError('input', said(body.message) || MSG.input);
    if (code === 'busy' || status === 429 || status >= 500) return fail('busy', { retry: true, retryAfter });
    return fail('bad');
  }
  async function send(method, path, body, signal) {
    if (!base) throw fail('off');
    const ac = new AbortController(); let timedOut = false;
    const stop = () => ac.abort();
    if (signal) { if (signal.aborted) throw fail('cancelled'); signal.addEventListener('abort', stop, { once: true }); }
    const timer = setTimeout(() => { timedOut = true; ac.abort(); }, TIMEOUT_MS);
    try {
      let res;
      try {
        res = await root.fetch(base + path, { method, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ac.signal,
          headers: Object.assign({ Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
      } catch (e) {
        if (signal && signal.aborted) throw fail('cancelled');
        throw fail('net', { retry: true, timedOut });
      }
      const l = res.headers && res.headers.get ? res.headers.get('X-Voices-Left') : null;
      if (l != null && /^\d+$/.test(l)) left = +l;
      const rs = res.headers && res.headers.get ? res.headers.get('X-Voices-Reset') : null;
      if (rs) resetsAt = rs;
      let data = null; try { data = await res.json(); } catch (e) { data = null; }
      if (!res.ok) throw errorFor(res.status, data, res.headers);
      if (!data || typeof data !== 'object') throw fail('bad');
      return data;
    } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop); }
  }
  /* busy answers are asked again up to 3 times (with growing pauses), network blips twice */
  async function withRetries(make, signal) {
    let busy = 0, net = 0;
    const pause = n => (opts.backoffMs != null ? opts.backoffMs : 1500) * Math.pow(2, n) * (0.75 + Math.random() * 0.5);
    for (;;) {
      try { return await make(); }
      catch (e) {
        if (e.code === 'busy' && busy < 3) { await wait(e.retryAfter != null ? e.retryAfter * 1000 : pause(busy), signal); busy++; continue; }
        if (e.code === 'net' && net < 2) { await wait(pause(net), signal); net++; continue; }
        pauseFor(e);
        throw e;
      }
    }
  }

  /* ---------- the server's info: voices, the allowance, limits ---------- */
  async function info(o) {
    if (!base) throw fail('off');
    if (infoCache && !(o && o.fresh) && Date.now() - infoCache.at < INFO_TTL) return infoCache.data;
    let d;
    try { d = await send('GET', '/v1/info', null, null); }
    catch (e) {
      // from a folder the browser hides a refusal (no permission for "null") behind a plain network error
      if (e.code === 'net' && opts.fromFolder) setBlock('origin', later(12 * 3600e3)); else pauseFor(e);
      throw e;
    }
    if (blocked() && (block.why === 'origin' || block.why === 'config' || block.why === 'net')) block = null;    // it answers this page again
    const voices = (Array.isArray(d.voices) ? d.voices : []).filter(v => v && ID_RE.test(String(v.id || ''))).slice(0, 40)
      .map(v => ({ id: String(v.id), name: tidy(v.name).slice(0, 30) || String(v.id), gender: v.gender === 'female' || v.gender === 'male' ? v.gender : '' }));
    const data = {
      ready: d.ready !== false, model: typeof d.model === 'string' ? d.model.slice(0, 40) : 'simba-3.5', voices,
      defaults: { t: d.defaults && ID_RE.test(String(d.defaults.t || '')) ? d.defaults.t : '', s: d.defaults && ID_RE.test(String(d.defaults.s || '')) ? d.defaults.s : '' },
      perPerson: Number.isFinite(d.perPerson) ? d.perPerson : null, left: Number.isFinite(d.left) ? d.left : null, open: d.open !== false,
      maxChars: Number.isFinite(d.maxChars) && d.maxChars >= 50 ? Math.min(2000, d.maxChars) : 800, resetsAt: typeof d.resetsAt === 'string' ? d.resetsAt : ''
    };
    model = data.model; maxChars = data.maxChars; if (data.left != null) left = data.left; if (data.resetsAt) resetsAt = data.resetsAt;
    /* a pause ends on a new day, or (for one person's limit) when there is more left than when it was refused; a few
       characters left are not enough to end it, since the line that was refused needed more */
    if (!data.open) setBlock('closed', data.resetsAt, data.left);
    else if (data.left === 0) setBlock('limit', data.resetsAt, 0);
    else if (blocked() && ((data.resetsAt && block.reset && data.resetsAt !== block.reset) || (block.why === 'limit' && block.left != null && data.left > block.left))) block = null;
    infoCache = { at: Date.now(), data };
    return data;
  }
  /** the voices for the two characters: the server's choice when it has those voices, else the first two (women first) */
  function pickDefaults(inf) {
    const list = (inf && Array.isArray(inf.voices) ? inf.voices : []).filter(v => v && v.id);
    const has = id => list.some(v => v.id === id), d = (inf && inf.defaults) || {};
    if (has(d.t) && has(d.s)) return { t: d.t, s: d.s };
    const fem = list.filter(v => v.gender === 'female'), pool = fem.length >= 2 ? fem : list;
    const t = has(d.t) ? d.t : (pool[0] || list[0] || {}).id || '';
    const s = has(d.s) && d.s !== t ? d.s : ((pool.find(v => v.id !== t) || list.find(v => v.id !== t) || {}).id || t);
    return { t, s };
  }

  /* ---------- voicing ---------- */
  async function keyFor(voiceId, lang, text) {
    const sub = root.crypto && root.crypto.subtle;
    if (!sub) return '';
    const d = new Uint8Array(await sub.digest('SHA-256', new TextEncoder().encode(JSON.stringify([model, voiceId, lang || '', text]))));
    return 'rv:' + Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
  }
  async function one(text, voiceId, o) {
    const key = o.cache ? await keyFor(voiceId, o.lang, text) : '';
    if (key) {
      let hit = null; try { hit = await o.cache.get(key); } catch (e) { hit = null; }
      if (hit && hit.audio instanceof Uint8Array && hit.audio.length && FORMATS.includes(hit.format) && Array.isArray(hit.words)) {
        try { return finish(await decode(hit.audio, hit.format), hit.words, o.who); } catch (e) { /* voice it again */ }
      }
    }
    if (blocked()) throw blockError();
    const body = { text, voice: voiceId }; if (o.lang) body.lang = o.lang;
    // checked again when its turn comes: lines waiting behind a refused one are not sent
    const data = await enqueue(o.scope, signal => blocked() ? Promise.reject(blockError()) : withRetries(() => send('POST', '/v1/speak', body, signal), signal));
    const format = String(data.audio_format || '').toLowerCase();
    if (!FORMATS.includes(format)) throw fail('bad');
    const audio = b64bytes(data.audio_data), words = marksToWords(data.speech_marks);
    const pcm = await decode(audio, format);
    if (key) { try { await o.cache.set(key, { audio, format, words, at: Date.now() }); } catch (e) { /* not kept */ } }
    return finish(pcm, words, o.who);
  }
  function precheck(text, voiceId) {
    if (!base) throw fail('off');
    if (!text) throw fail('input', { message: 'There is nothing to voice.' });
    if (!ID_RE.test(String(voiceId || ''))) throw fail('voice');
  }
  async function ensureInfo() { if (!maxChars) { try { await info(); } catch (e) { maxChars = 800; } } }
  /** one speaker: text -> { pcm (24 kHz), words [{ w, s, e, who }], chars }. o: { scope, lang, cache, who } */
  async function line(text, voiceId, o) {
    o = Object.assign({}, o || {}); o.who = o.who === 's' ? 's' : 't';
    text = tidy(text);
    precheck(text, voiceId);
    if (blocked()) throw blockError();
    await ensureInfo();
    const parts = await Promise.all(splitText(text, maxChars || 800).map(p => one(p, voiceId, o)));
    const r = parts.length === 1 ? parts[0] : join(parts, PART_GAP, () => o.who);
    return { pcm: r.pcm, words: r.words, chars: text.length };
  }
  /** a conversation: lines [{ who, text, voiceId }] -> { pcm, words (who said each), turns, chars }. o: { scope, lang, cache, gap } */
  async function scene(lines, o) {
    o = o || {};
    if (!base) throw fail('off');
    lines = (Array.isArray(lines) ? lines : []).map(l => ({ who: l && l.who === 's' ? 's' : 't', text: tidy(l && l.text), voiceId: String((l && l.voiceId) || '') })).filter(l => l.text);
    if (!lines.length) throw fail('input', { message: 'There is nothing to voice in this scene.' });
    lines.forEach(l => precheck(l.text, l.voiceId));
    if (blocked()) throw blockError();
    const parts = await Promise.all(lines.map(l => line(l.text, l.voiceId, Object.assign({}, o, { who: l.who }))));
    const r = join(parts, o.gap != null ? +o.gap : LINE_GAP, j => lines[j].who);
    r.chars = lines.reduce((a, l) => a + l.text.length, 0);
    return r;
  }

  const api = { configure, url: () => base, ready, info, pickDefaults, line, scene, cancel, status, unblock, langTag, RVError, MSG,
    _: { decodeWav, marksToWords, splitText, trimSilence, join, errorFor, tidy } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLReal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
