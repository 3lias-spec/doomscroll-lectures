/* Doomscroll Lectures: real voices, online, by ElevenLabs (Eleven v4).
   - Each viewer connects their own ElevenLabs account by pasting its API key. The key is kept only in this browser
     (its own storage entry), only ever sent to api.elevenlabs.io in the xi-api-key header, and never shown again.
   - ElevenLabs' terms: account holders must be 18 or older; the free plan is for non-commercial use and needs credit
     to ElevenLabs (the app puts "Voices: ElevenLabs" on its videos). The page says so where the key is asked for.
   - The text of a lecture is sent to ElevenLabs to be voiced. Nothing else is.
   - A conversation scene goes out as one text-to-dialogue request, so the two characters answer each other naturally;
     the answer's character timings become word timings (who said each word) and turns (when each line starts/ends).
   - Requests run two at a time, busy answers are retried after a pause, and a lecture's requests can be cancelled. */
(function (root) {
  'use strict';
  const API = 'https://api.elevenlabs.io';
  const STORE = 'dsl.elKey', LIST = 'dsl.elVoices';
  const KEY_RE = /^(?:sk_[A-Za-z0-9]{32,96}|[a-f0-9]{32})$/;
  const ID_RE = /^[A-Za-z0-9]{1,64}$/;
  const SR = 24000, MAX_CHARS = 1900, MAX_B64 = 40e6, SLOTS = 2, TIMEOUT_MS = 120000, CHUNK_GAP = 0.25;
  const BEST = 'eleven_v4', FALLBACK = 'eleven_v3';
  // when the viewer hasn't picked voices: calm and clear for the teacher, bright and playful for the student
  const T_PREF = ['alice', 'matilda', 'sarah', 'laura', 'lily', 'jessica', 'aria', 'charlotte'];
  const S_PREF = ['jessica', 'laura', 'lily', 'charlotte', 'sarah', 'aria', 'matilda', 'alice'];

  class ELError extends Error {
    constructor(code, message, extra) { super(message); this.name = 'ELError'; this.code = code; Object.assign(this, extra || {}); }
  }
  const storage = () => { try { return root.localStorage || null; } catch (e) { return null; } };
  function getKey() { try { const s = storage(); return (s && s.getItem(STORE)) || ''; } catch (e) { return ''; } }
  const looksLikeKey = k => KEY_RE.test(String(k || '').trim());
  const hasKey = () => KEY_RE.test(getKey());
  function setKey(k) {
    k = String(k || '').trim();
    if (!KEY_RE.test(k)) throw new ELError('format', 'That doesn\'t look like an ElevenLabs API key. Keys start with sk_ (copy it from ElevenLabs → Developers → API keys).');
    const s = storage(); if (!s) throw new ELError('storage', 'This browser won\'t let the page keep your key (a private window?). Use a normal window.');
    if (s.getItem(STORE) !== k) s.removeItem(LIST);
    s.setItem(STORE, k);
  }
  function forget() { try { const s = storage(); if (s) { s.removeItem(STORE); s.removeItem(LIST); } } catch (e) { /* nothing kept */ } }

  const tidy = m => String(m || '').replace(/sk_[A-Za-z0-9]{6,}/g, '[key]').replace(/\b[a-f0-9]{32}\b/gi, '[key]').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
  function errorFor(status, body) {
    const d = body && body.detail;
    let st = '', msg = '', loc = '';
    if (d && typeof d === 'object' && !Array.isArray(d)) { st = String(d.status || d.code || d.type || ''); msg = String(d.message || ''); }
    else if (Array.isArray(d)) { msg = d.map(x => (x && (x.msg || x.message)) || '').join('; '); loc = JSON.stringify(d.map(x => x && x.loc)); st = 'validation'; }
    else if (typeof d === 'string') msg = d;
    else if (body && typeof body.message === 'string') msg = body.message;
    msg = tidy(msg);
    const all = st + ' ' + msg;
    if (/quota|insufficient_credits|credit_limit/i.test(st) || /exceeds your quota|credits remaining|not enough credits/i.test(msg)) {
      const m = /have (\d+) credits? remaining, while (\d+) credits? are required/i.exec(msg);
      return new ELError('quota', m ? 'This needs ' + m[2] + ' ElevenLabs characters, but your account has ' + m[1] + ' left this month. They refill every month, or a paid plan at elevenlabs.io gives more.'
        : 'Your ElevenLabs characters for this month are used up. They refill every month, or a paid plan at elevenlabs.io gives more.');
    }
    if (/missing_permissions/i.test(st) || /missing the permission/i.test(msg)) {
      const p = /permission (\w+)/i.exec(msg);
      return new ELError('permission', 'Your ElevenLabs key is missing a permission' + (p ? ' (' + p[1] + ')' : '') + '. In ElevenLabs → Developers → API keys, allow "Text to Speech" and "Voices: Read" for this key.');
    }
    if (/unusual_activity|free_users_not_allowed|abuse|account_suspended/i.test(all)) return new ELError('blocked', 'ElevenLabs has paused this account' + (msg ? ' (' + msg + ')' : '') + '. Check your account at elevenlabs.io.');
    if (status === 401 || /invalid_api_key|unauthori[sz]ed/i.test(st)) return new ELError('key', 'ElevenLabs didn\'t accept your key (mistyped, deleted or turned off). Paste it again in Settings → Real voices.');
    if (/voice_not_found|voice_does_not_exist/i.test(st) || ((status === 400 || status === 404) && /voice/i.test(msg))) return new ELError('voice', 'One of the chosen ElevenLabs voices isn\'t in your account anymore. Pick another one in the Voice studio.');
    if ((status === 400 || status === 422) && /model/i.test(msg + ' ' + loc + ' ' + st)) return new ELError('model', 'ElevenLabs can\'t use that model here' + (msg ? ' (' + msg + ')' : '') + '.');
    if (status === 429) return new ELError('busy', 'ElevenLabs is busy right now.', { retry: true });
    if (status >= 500) return new ELError('server', 'ElevenLabs had a problem (' + (msg || 'error ' + status) + '). Try again in a moment.', { retry: true });
    if (status === 403) return new ELError('blocked', 'ElevenLabs refused this request' + (msg ? ' (' + msg + ')' : '') + '.');
    if (status === 400 || status === 422) return new ELError('input', 'ElevenLabs couldn\'t voice this text' + (msg ? ' (' + msg + ')' : '') + '.');
    return new ELError('other', 'ElevenLabs answered with an error' + (msg ? ': ' + msg : ' (' + status + ')') + '.');
  }

  /* ---------- audio and timings ---------- */
  function decodePcm(b64) {
    if (typeof b64 !== 'string' || !b64 || b64.length > MAX_B64) throw new ELError('bad', 'ElevenLabs sent no usable audio.');
    let bin;
    try { bin = root.atob(b64); } catch (e) { throw new ELError('bad', 'ElevenLabs sent no usable audio.'); }
    const n = bin.length >> 1; if (!n) throw new ELError('bad', 'ElevenLabs sent no usable audio.');
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v >= 32768) v -= 65536; out[i] = v / 32768; }
    return out;
  }
  /* silence off both ends (a little kept); cut = seconds taken off the front */
  function trimSilence(pcm, keep = 0.05, thr = 0.004) {
    let a = 0, z = pcm.length;
    while (a < z && Math.abs(pcm[a]) < thr) a++; while (z > a && Math.abs(pcm[z - 1]) < thr) z--;
    const pad = Math.round(SR * keep); a = Math.max(0, a - pad); z = Math.min(pcm.length, z + pad);
    return { pcm: a === 0 && z === pcm.length ? pcm : pcm.slice(a, z), cut: a / SR };
  }
  const r3 = x => Math.round(x * 1000) / 1000;
  const okAlign = a => a && Array.isArray(a.characters) && Array.isArray(a.character_start_times_seconds) && Array.isArray(a.character_end_times_seconds) &&
    a.characters.length === a.character_start_times_seconds.length && a.characters.length === a.character_end_times_seconds.length;
  /** character timings -> { words: [{ w, s, e, who }], turns: [{ who, s, e }] }. Each character belongs to a line (from the
      voice segments, or found by the line's text); words never run across two lines. */
  function timings(al, segs, lines) {
    if (!okAlign(al)) return { words: null, turns: null };
    const ch = al.characters.map(c => String(c)), st = al.character_start_times_seconds.map(Number), en = al.character_end_times_seconds.map(Number), n = ch.length;
    const owner = new Int32Array(n).fill(-1);
    if (Array.isArray(segs) && segs.length) {
      segs.forEach(sg => { const j = sg.dialogue_input_index | 0; for (let i = Math.max(0, sg.character_start_index | 0); i < Math.min(n, sg.character_end_index | 0); i++) owner[i] = j; });
    } else {
      const S = ch.join(''); let at = 0;
      lines.forEach((l, j) => {
        const t = String(l.text || ''); let k = S.indexOf(t, at);
        if (k < 0) k = at;                                         // not found as typed: take the next stretch of the same length
        for (let i = k; i < Math.min(n, k + t.length); i++) owner[i] = j;
        at = Math.min(n, k + t.length);
      });
    }
    for (let i = 0; i < n; i++) if (owner[i] < 0) owner[i] = i ? owner[i - 1] : 0;
    const words = []; let cur = null;
    const close = () => {
      if (!cur) return;
      const txt = cur.c.join(''), w = txt.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (w) {
        let f = 0, l = cur.c.length - 1; while (f < l && !/[\p{L}\p{N}]/u.test(cur.c[f])) f++; while (l > f && !/[\p{L}\p{N}]/u.test(cur.c[l])) l--;
        const line = lines[cur.o] || lines[lines.length - 1] || { who: 't' };
        words.push({ w, s: r3(st[cur.i[f]]), e: r3(Math.max(en[cur.i[l]], st[cur.i[f]] + 0.01)), who: line.who === 's' ? 's' : 't' });
      }
      cur = null;
    };
    for (let i = 0; i < n; i++) {
      if (/\s/.test(ch[i])) { close(); continue; }
      if (cur && owner[i] !== cur.o) close();
      if (!cur) cur = { c: [], i: [], o: owner[i] };
      cur.c.push(ch[i]); cur.i.push(i);
    }
    close();
    const turns = lines.map((l, j) => {
      let s = Infinity, e = -Infinity;
      if (Array.isArray(segs) && segs.length) segs.forEach(sg => { if ((sg.dialogue_input_index | 0) === j) { s = Math.min(s, +sg.start_time_seconds); e = Math.max(e, +sg.end_time_seconds); } });
      else for (let i = 0; i < n; i++) if (owner[i] === j && !/\s/.test(ch[i])) { s = Math.min(s, st[i]); e = Math.max(e, en[i]); }
      return { who: l.who === 's' ? 's' : 't', s, e };
    });
    for (let j = 0; j < turns.length; j++) if (!isFinite(turns[j].s)) { const prev = j ? turns[j - 1].e : 0; turns[j].s = prev; turns[j].e = prev; }
    turns.forEach(t => { t.s = r3(t.s); t.e = r3(Math.max(t.e, t.s)); });
    return { words, turns };
  }
  /** lines -> groups of whole lines, each at most max characters (a line longer than that goes alone) */
  function chunkLines(lines, max) {
    const out = []; let cur = [], len = 0;
    lines.forEach(l => { const n = String(l.text || '').length; if (cur.length && len + n > max) { out.push(cur); cur = []; len = 0; } cur.push(l); len += n; });
    if (cur.length) out.push(cur);
    return out;
  }
  function shiftAll(r, by) {
    if (r.words) r.words.forEach(w => { w.s = r3(Math.max(0, w.s + by)); w.e = r3(Math.max(w.s, w.e + by)); });
    if (r.turns) r.turns.forEach(t => { t.s = r3(Math.max(0, t.s + by)); t.e = r3(Math.max(t.s, t.e + by)); });
  }

  /* ---------- requests: two at a time, cancellable by lecture ---------- */
  const queue = []; let running = 0;
  const live = new Set();
  const scopeOf = s => String(s == null ? '' : s);
  const inScope = (task, scope) => task.scope === scope || task.scope.startsWith(scope + ':');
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
    for (let i = queue.length - 1; i >= 0; i--) if (sc === '' || inScope(queue[i], sc)) { const t = queue[i]; queue.splice(i, 1); t.reject(new ELError('cancelled', 'Cancelled.')); }
    live.forEach(t => { if (sc === '' || inScope(t, sc)) t.ac.abort(); });
  }
  const wait = (ms, signal) => new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(new ELError('cancelled', 'Cancelled.')); }, { once: true });
  });
  async function send(method, path, body, signal) {
    const key = getKey();
    if (!KEY_RE.test(key)) throw new ELError('key', 'ElevenLabs isn\'t connected. Add your key in Settings → Real voices.');
    const ac = new AbortController(); let timedOut = false;
    const stop = () => ac.abort();
    if (signal) { if (signal.aborted) throw new ELError('cancelled', 'Cancelled.'); signal.addEventListener('abort', stop, { once: true }); }
    const timer = setTimeout(() => { timedOut = true; ac.abort(); }, TIMEOUT_MS);
    try {
      let res;
      try {
        res = await root.fetch(API + path, { method, signal: ac.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors',
          headers: Object.assign({ 'xi-api-key': key, Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
      } catch (e) {
        if (signal && signal.aborted) throw new ELError('cancelled', 'Cancelled.');
        if (timedOut) throw new ELError('net', 'ElevenLabs didn\'t answer in time. Try again.', { retry: true });
        throw new ELError('net', 'Couldn\'t reach ElevenLabs. Check your internet connection.');
      }
      let data = null; try { data = await res.json(); } catch (e) { data = null; }
      if (!res.ok) throw errorFor(res.status, data);
      if (!data || typeof data !== 'object') throw new ELError('bad', 'ElevenLabs sent an answer the app couldn\'t read.');
      return data;
    } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop); }
  }
  /* one request with retries: busy (429) up to 4 more times, server trouble twice; the model falls back once */
  let modelFix = null;
  const modelFor = m => modelFix && (!m || m === BEST) ? modelFix : (m || BEST);
  async function withRetries(make, o, signal) {
    let model = modelFor(o.model), busy = 0, server = 0;
    for (;;) {
      try { return await make(model); }
      catch (e) {
        if (e.code === 'model' && model === BEST) { modelFix = FALLBACK; model = FALLBACK; continue; }
        if (e.code === 'busy' && busy < 4) { await wait((o.backoffMs || 1500) * Math.pow(2, busy++) * (0.75 + Math.random() * 0.5), signal); continue; }
        if (e.retry && e.code !== 'busy' && server < 2) { server++; await wait((o.backoffMs || 1500) * (1 + server), signal); continue; }
        throw e;
      }
    }
  }
  function finish(data, lines, solo) {
    const pcm0 = decodePcm(data.audio_base64);
    const tm = timings(data.alignment || data.normalized_alignment, solo ? null : data.voice_segments, lines);
    const t = trimSilence(pcm0);
    const r = { pcm: t.pcm, words: tm.words, turns: solo ? null : tm.turns };
    shiftAll(r, -t.cut);
    const len = t.pcm.length / SR;
    if (r.words) r.words.forEach(w => { w.s = Math.min(w.s, len); w.e = Math.min(Math.max(w.e, w.s), len); });
    if (r.turns) r.turns.forEach(x => { x.s = Math.min(x.s, len); x.e = Math.min(Math.max(x.e, x.s), len); });
    return r;
  }
  function join(parts) {
    const gap = Math.round(SR * CHUNK_GAP), len = parts.reduce((a, p) => a + p.pcm.length, 0) + gap * (parts.length - 1);
    const pcm = new Float32Array(len); let o = 0; const words = parts.every(p => p.words) ? [] : null, turns = parts.every(p => p.turns) ? [] : null;
    parts.forEach(p => {
      pcm.set(p.pcm, o); const off = o / SR;
      if (words) p.words.forEach(w => words.push({ w: w.w, s: r3(w.s + off), e: r3(w.e + off), who: w.who }));
      if (turns) p.turns.forEach(t => turns.push({ who: t.who, s: r3(t.s + off), e: r3(t.e + off) }));
      o += p.pcm.length + gap;
    });
    return { pcm, words, turns };
  }
  const textOf = ls => ls.map(l => l.text).join(' ');
  /** a conversation: lines [{ who, text, voiceId }] -> { pcm (24 kHz), words, turns, chars }. o: { scope, model, backoffMs } */
  async function dialogue(lines, o) {
    o = o || {};
    if (!hasKey()) throw new ELError('key', 'ElevenLabs isn\'t connected. Add your key in Settings → Real voices.');
    lines = (lines || []).map(l => ({ who: l.who === 's' ? 's' : 't', text: String(l.text || '').replace(/\s+/g, ' ').trim(), voiceId: String(l.voiceId || '') })).filter(l => l.text);
    if (!lines.length) throw new ELError('input', 'There is nothing to voice in this scene.');
    if (lines.some(l => !ID_RE.test(l.voiceId))) throw new ELError('voice', 'Pick an ElevenLabs voice for each character in the Voice studio.');
    const chunks = chunkLines(lines, MAX_CHARS), parts = [];
    for (let k = 0; k < chunks.length; k++) {
      const ls = chunks[k];
      const prev = k ? textOf(chunks[k - 1]).slice(-100) : '', next = k + 1 < chunks.length ? textOf(chunks[k + 1]).slice(0, 100) : '';
      const data = await enqueue(o.scope, signal => withRetries(model => send('POST', '/v1/text-to-dialogue/with-timestamps?output_format=pcm_' + SR, Object.assign({
        inputs: ls.map(l => ({ text: l.text, voice_id: l.voiceId })), model_id: model, apply_text_normalization: 'auto'
      }, prev ? { previous_text: prev } : {}, next ? { future_text: next } : {}), signal), o, signal));
      parts.push(finish(data, ls, false));
    }
    const r = parts.length === 1 ? parts[0] : join(parts);
    r.chars = lines.reduce((a, l) => a + l.text.length, 0);
    return r;
  }
  /** one speaker: text -> { pcm, words (all one speaker's), turns: null, chars }. o: { scope, model, speed, who } */
  async function speak(text, voiceId, o) {
    o = o || {};
    if (!ID_RE.test(String(voiceId || ''))) throw new ELError('voice', 'Pick an ElevenLabs voice in the Voice studio.');
    if (!hasKey()) throw new ELError('key', 'ElevenLabs isn\'t connected. Add your key in Settings → Real voices.');
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text) throw new ELError('input', 'There is nothing to voice.');
    const speed = Math.min(1.2, Math.max(0.7, +o.speed || 1));
    const data = await enqueue(o.scope, signal => withRetries(model => send('POST', '/v1/text-to-speech/' + voiceId + '/with-timestamps?output_format=pcm_' + SR, {
      text, model_id: model, apply_text_normalization: 'auto', voice_settings: { speed }
    }, signal), o, signal));
    const r = finish(data, [{ who: o.who === 's' ? 's' : 't', text }], true);
    r.chars = text.length;
    return r;
  }

  /* ---------- account and voices ---------- */
  const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  async function voices(opts) {
    const s = storage();
    if (!(opts && opts.fresh)) { try { const c = JSON.parse((s && s.getItem(LIST)) || 'null'); if (c && Date.now() - c.at < 86400000 && Array.isArray(c.list)) return c.list; } catch (e) { /* read again */ } }
    const data = await send('GET', '/v1/voices', null, null);
    const list = (Array.isArray(data.voices) ? data.voices : []).filter(v => v && ID_RE.test(String(v.voice_id || ''))).slice(0, 500).map(v => {
      const lb = v.labels && typeof v.labels === 'object' ? v.labels : {};
      return { id: String(v.voice_id), name: clean(v.name, 80) || 'Unnamed voice', category: clean(v.category, 20), gender: clean(lb.gender, 20).toLowerCase(), age: clean(lb.age, 20).toLowerCase(),
        accent: clean(lb.accent, 30), desc: clean(lb.descriptive || lb.description, 40), useCase: clean(lb.use_case, 30) };
    });
    try { if (s) s.setItem(LIST, JSON.stringify({ at: Date.now(), list })); } catch (e) { /* not kept */ }
    return list;
  }
  /** { tier, used, limit, left, resetAt } or null when the key may not read the account */
  async function account() {
    let d;
    try { d = await send('GET', '/v1/user/subscription', null, null); }
    catch (e) { if (e.code === 'permission' || e.code === 'blocked') return null; throw e; }
    const used = Math.max(0, +d.character_count || 0), limit = Math.max(0, +d.character_limit || 0);
    return { tier: clean(d.tier, 30), used, limit, left: Math.max(0, limit - used), resetAt: d.next_character_count_reset_unix ? +d.next_character_count_reset_unix * 1000 : null };
  }
  function pickDefaults(list) {
    list = Array.isArray(list) ? list : [];
    const first = v => String(v.name || '').toLowerCase().split(/[\s\-–—(,|]+/)[0];
    const named = n => (list.find(v => first(v) === n) || {}).id || '';
    let t = named('yuki'), s = named('momo');
    const fem = list.filter(v => v.gender === 'female'), pool = fem.length ? fem : list;
    const byPref = (pref, not) => { for (const p of pref) { const v = pool.find(x => first(x) === p && x.id !== not); if (v) return v.id; } const v = pool.find(x => x.id !== not) || list.find(x => x.id !== not); return v ? v.id : ''; };
    if (!t) t = byPref(T_PREF, s);
    if (!s) s = byPref(S_PREF, t);
    return { t, s };
  }

  const api = { looksLikeKey, hasKey, setKey, forget, voices, account, pickDefaults, dialogue, speak, cancel, ELError, BEST,
    _: { tidy, errorFor, decodePcm, timings, chunkLines, trimSilence }, _resetModel: () => { modelFix = null; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLEleven = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
