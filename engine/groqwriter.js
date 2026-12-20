/* Doomscroll Lectures: the Groq writer. Big open AI models (OpenAI's open-weight GPT-OSS) on Groq's servers write the
   script in a few seconds, in one of two ways:
   - with the viewer's own free Groq API key. The key is kept only in this browser (its own storage entry, never in the
     settings or a saved video), is only ever sent to api.groq.com, and never appears in a message on screen;
   - through the app's own script server (script-server/, a Cloudflare Worker that keeps the app owner's Groq key), so
     everyone gets AI scripts with no key. Its address is written into the page when the app is built
     (<meta name="dsl-script-server">); without one, only a viewer's own key is used. The server gives each person a
     daily allowance; when it is used up (or the server isn't working), nothing more is asked of it until it resets,
     so the next writer takes over. Nothing but the request itself goes to the server: no key, no cookies, no referrer.
   - The text to teach is sent to Groq (through the server, or with the viewer's key); the page says so.
   - Groq's free plan allows 8,000 tokens a minute per model for question and answer together: the instructions fit the
     text to that (engine/aiprompt.js), and this file reports exactly what Groq said when a limit is hit. */
(function (root) {
  'use strict';
  const API = 'https://api.groq.com/openai/v1';
  const STORE = 'dsl.groqKey';
  const MODELS = Object.freeze([
    Object.freeze({ id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B', label: 'Best explanations' }),
    Object.freeze({ id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B', label: 'Faster' })
  ]);
  const KEY_RE = /^gsk_[A-Za-z0-9]{20,120}$/;
  const SERVER_RE = /^(https:\/\/[a-z0-9.-]+(?::\d{1,5})?|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?)\/?$/i;
  const INFO_TTL = 120000;
  const FIRST_MS = 60000, QUIET_MS = 30000;        // give up when nothing arrives for this long (first, then between pieces)
  // Groq's free plan counts the question plus the LONGEST answer asked for against 8,000 tokens a minute (and refuses a
  // request over it), so the answer's cap is sized from the question. A short text leaves room for careful reasoning.
  const TPM = 8000, MARGIN = 150, CHARS_PER_TOKEN = 3.2;
  const estimate = messages => Math.ceil(messages.reduce((n, m) => n + String((m && m.content) || '').length, 0) / CHARS_PER_TOKEN) + 30;

  class GroqError extends Error {
    constructor(code, message, extra) { super(message); this.name = 'GroqError'; this.code = code; Object.assign(this, extra || {}); }
  }
  const storage = () => { try { return root.localStorage || null; } catch (e) { return null; } };
  function getKey() { try { const s = storage(); return (s && s.getItem(STORE)) || ''; } catch (e) { return ''; } }
  function hasKey() { return KEY_RE.test(getKey()); }
  function looksLikeKey(k) { return KEY_RE.test(String(k || '').trim()); }
  function setKey(k) {
    k = String(k || '').trim();
    if (!KEY_RE.test(k)) throw new GroqError('format', 'That doesn\'t look like a Groq API key. Groq keys start with gsk_ and are about 56 characters long.');
    const s = storage();
    if (!s) throw new GroqError('storage', 'This browser won\'t let the page keep your key (a private window?). Use a normal window.');
    s.setItem(STORE, k);
  }
  function forget() { try { const s = storage(); if (s) s.removeItem(STORE); } catch (e) { /* nothing kept */ } }
  function hint() { const k = getKey(); return k ? '…' + k.slice(-4) : ''; }
  const modelName = id => (MODELS.find(m => m.id === id) || { name: String(id || '') }).name;

  /* ---------- the app's own script server ---------- */
  let server = '', sInfo = null, sInfoAt = 0, sBlock = null;
  /** set the server's address (https only, or this computer for tests); false when it isn't one */
  function useServer(url) {
    const m = SERVER_RE.exec(String(url || '').trim());
    server = m ? m[1].toLowerCase() : ''; sInfo = null; sInfoAt = 0; sBlock = null;
    return !!server;
  }
  const hasServer = () => !!server;
  const serverAddress = () => server;
  const nextMidnight = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };
  /** why the server is skipped right now ({ why: 'used' | 'setup' | 'blocked', until, message }), or null */
  function serverBlocked() { if (sBlock && Date.now() >= sBlock.until) sBlock = null; return sBlock; }
  const block = (why, until, message) => { sBlock = { why, until: until > Date.now() ? until : Date.now() + 600000, message: message || '' }; };
  const hours = ms => { const h = Math.max(0, ms) / 3600000; return h < 1 ? 'less than an hour' : 'about ' + Math.round(h) + (Math.round(h) === 1 ? ' hour' : ' hours'); };
  const MSG = {
    person: until => 'You\'ve used today\'s free AI scripts. They come back at midnight UTC (in ' + hours(until - Date.now()) + ').',
    total: until => 'Today\'s free AI scripts are used up for everyone. They come back at midnight UTC (in ' + hours(until - Date.now()) + ').',
    setup: 'The online AI writer isn\'t working right now (its server needs its setup checked).',
    blocked: 'The online AI writer only works in the app on its website.',
    net: 'Couldn\'t reach the online AI writer. Check your internet connection.'
  };
  /** what the server offers: { ready, models, left, perPerson, open, resetsAt }, or null when it can't be reached.
      Kept for two minutes; a used-up allowance or a server that isn't set up switches it off until that changes. */
  async function serverInfo(o) {
    o = o || {};
    if (!server) return null;
    if (sInfo && !o.fresh && Date.now() - sInfoAt < INFO_TTL) return sInfo;
    let j = null;
    try {
      const res = await root.fetch(server + '/v1/info', { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: o.signal });
      if (res.status === 403) { block('blocked', Date.now() + 86400000, MSG.blocked); return null; }
      if (!res.ok) return null;
      j = await res.json();
    } catch (e) { return null; }
    if (!j || typeof j !== 'object') return null;
    const n = v => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
    const reset = typeof j.resetsAt === 'string' && Date.parse(j.resetsAt) > Date.now() ? Date.parse(j.resetsAt) : nextMidnight();
    sInfo = {
      ready: j.ready === true,
      models: (Array.isArray(j.models) ? j.models : []).filter(m => typeof m === 'string' && /^[A-Za-z0-9][\w.:-]*(?:\/[\w.:-]+)?$/.test(m) && m.length < 120).slice(0, 8),
      left: n(j.left), perPerson: n(j.perPerson), open: j.open !== false, resetsAt: new Date(reset).toISOString()
    };
    sInfoAt = Date.now();
    if (!sInfo.ready) block('setup', Date.now() + 600000, MSG.setup);
    else if (sInfo.left === 0) block('used', reset, MSG.person(reset));
    else if (!sInfo.open) block('used', reset, MSG.total(reset));
    else if (sBlock && sBlock.why !== 'blocked') sBlock = null;
    return sInfo;
  }

  // Groq's own message, without its organisation id, URLs, or anything that looks like a key
  const tidy = m => String(m || '').replace(/gsk_[A-Za-z0-9]+/g, '[key]').replace(/\s*in organization `[^`]*`/g, '').replace(/\s*service tier `[^`]*`/g, '')
    .replace(/https?:\/\/\S+/g, '').replace(/\s*(Visit|Need more tokens\?)[^.]*\.?/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const secondsIn = t => { const m = String(t || '').match(/(?:(\d+)h)?(?:(\d+)m(?!s))?([\d.]+)s/); return m ? (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + parseFloat(m[3]) : NaN; };
  const wait = s => s >= 90 ? Math.ceil(s / 60) + ' minutes' : Math.ceil(s) + ' seconds';

  function errorFor(status, body, headers, via) {
    const e = (body && body.error) || {};
    const msg = tidy(e.message), code = String(e.code || '');
    const h = k => { try { return headers && headers.get ? headers.get(k) : null; } catch (x) { return null; } };
    const sv = via === 'server', who = sv ? 'The online AI writer\'s' : 'Groq\'s';
    if (sv) {
      if (code === 'person_limit' || code === 'total_limit') {
        const until = typeof e.resets_at === 'string' && Date.parse(e.resets_at) > Date.now() ? Date.parse(e.resets_at) : nextMidnight();
        const m = code === 'person_limit' ? MSG.person(until) : MSG.total(until);
        block('used', until, m);
        return new GroqError('used', m, { daily: true, server: true, resetsAt: new Date(until).toISOString(), retryAfter: (until - Date.now()) / 1000 });
      }
      if (code === 'not_set_up' || status === 401) { block('setup', Date.now() + 600000, MSG.setup); return new GroqError('setup', MSG.setup, { server: true }); }
      if (code === 'origin' || status === 403) { block('blocked', Date.now() + 86400000, MSG.blocked); return new GroqError('blocked', MSG.blocked, { server: true }); }
    }
    if (status === 401) return new GroqError('key', 'Groq didn\'t accept your key. Check it in Settings → Script writer, or make a new one at console.groq.com/keys.');
    if (status === 413 || /request too large/i.test(msg)) {
      const lim = msg.match(/Limit\s+(\d+)/i), req = msg.match(/Requested\s+(\d+)/i);
      return new GroqError('big', 'The text is too long for Groq\'s free plan in one go.', { limit: lim ? +lim[1] : 0, requested: req ? +req[1] : 0 });
    }
    if (status === 429) {
      const daily = /per day|\(TPD\)|\(RPD\)/i.test(msg);
      let after = parseFloat(h('retry-after'));
      if (!(after >= 0)) after = secondsIn((msg.match(/try again in ([\dhms.]+)/i) || [])[1]);
      if (!(after >= 0)) after = secondsIn(h('x-ratelimit-reset-tokens'));
      if (!(after >= 0)) after = daily ? 3600 : 30;
      return new GroqError('rate', daily ? who + ' free daily limit' + (sv ? ' with this model' : '') + ' is used up. It frees up again in about ' + wait(after) + '.' : who + ' free limit for this minute is used up.', { retryAfter: after, daily, server: sv });
    }
    if (status === 404 || /model_not_found|model_decommissioned/.test(code) || /decommissioned|does not exist/i.test(msg))
      return new GroqError('model', 'This Groq model isn\'t available (' + msg + ').');
    if (status === 403) return new GroqError('blocked', 'Groq refused the connection from this network' + (msg ? ' (' + msg + ')' : '') + '.');
    if (status >= 500) return new GroqError('server', sv ? 'The online AI writer is busy. Try again in a moment.' : 'Groq had a problem (' + (msg || 'error ' + status) + '). Try again in a moment.');
    return new GroqError('other', (sv ? 'The online AI writer' : 'Groq') + ' answered with an error' + (msg ? ': ' + msg : ' (' + status + ')') + '.');
  }

  /* via 'server': the app's script server, with no key at all; otherwise Groq itself, with the viewer's key */
  async function call(path, init, key, signal, via) {
    const sv = via === 'server';
    if (sv) {
      if (!server) throw new GroqError('setup', 'The online AI writer isn\'t set up in this copy of the app.', { server: true });
      const b = serverBlocked(); if (b) throw new GroqError(b.why, b.message || MSG.setup, { server: true, daily: b.why === 'used' });
    } else {
      key = key || getKey();
      if (!KEY_RE.test(key)) throw new GroqError('key', 'No Groq key is saved. Add one in Settings → Script writer.');
    }
    let res;
    try {
      res = await root.fetch((sv ? server + '/v1' : API) + path, Object.assign({
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
        headers: Object.assign(sv ? {} : { Authorization: 'Bearer ' + key }, init && init.body ? { 'Content-Type': 'application/json' } : {})
      }, init || {}));
    } catch (e) {
      if (signal && signal.aborted) throw new GroqError('cancelled', 'Cancelled.');
      throw new GroqError('net', sv ? MSG.net : 'Couldn\'t reach Groq. Check your internet connection.');
    }
    if (!res.ok) {
      let body = null; try { body = await res.json(); } catch (e) { /* not JSON */ }
      throw errorFor(res.status, body, res.headers, via);
    }
    return res;
  }

  /** check a key: which of our models it can use. Throws a GroqError (code key, net, blocked, server…). */
  async function check(key) {
    const res = await call('/models', { method: 'GET' }, String(key || '').trim());
    let list = []; try { list = ((await res.json()).data || []).map(m => m.id); } catch (e) { /* empty */ }
    return { models: MODELS.map(m => m.id).filter(id => list.includes(id)) };
  }

  /** write with Groq. o: { via ('server' for the app's script server, else the viewer's key), model, maxTokens, effort,
      temperature, signal, onText(textSoFar), stallMs }.
      Resolves { text, tokens, seconds, model, finish }; throws a GroqError. */
  async function write(messages, o) {
    o = o || {};
    const model = o.model || MODELS[0].id;
    const ac = new AbortController();
    let reader = null;
    const halt = () => { ac.abort(); if (reader) reader.cancel().catch(() => {}); };   // ends a pending read too
    const stop = () => halt();
    if (o.signal) { if (o.signal.aborted) throw new GroqError('cancelled', 'Cancelled.'); o.signal.addEventListener('abort', stop); }
    const t0 = Date.now();
    let last = t0, got = false, stalled = false;
    const quiet = Math.max(100, o.stallMs || QUIET_MS), first = Math.max(100, o.stallMs || FIRST_MS);
    const watch = setInterval(() => { if (Date.now() - last > (got ? quiet : first)) { stalled = true; halt(); } }, Math.min(1000, quiet / 3));
    const body = {
      model, messages, stream: true,
      temperature: o.temperature === undefined ? 0.7 : o.temperature
    };
    const est = estimate(messages), room = TPM - MARGIN - est;
    const effort = o.effort || (room >= 2800 ? 'medium' : 'low');     // careful reasoning whenever it fits: low reasoning slips in algebra
    body.max_completion_tokens = Math.max(1200, Math.min(o.maxTokens || (effort === 'medium' ? 4500 : 2800), room));
    if (/^openai\/gpt-oss/.test(model)) { body.reasoning_effort = effort; body.include_reasoning = false; }
    let text = '', tokens = 0, finish = '', usedModel = model;
    try {
      const res = await call(o.via === 'server' ? '/chat' : '/chat/completions', { method: 'POST', body: JSON.stringify(body) }, '', ac.signal, o.via);
      reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        last = Date.now();
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') { buf = ''; break; }
          let ev; try { ev = JSON.parse(data); } catch (e) { continue; }
          if (ev.error) throw errorFor(ev.error.code === 'rate_limit_exceeded' ? 429 : 500, ev, null, o.via);
          if (ev.model) usedModel = ev.model;
          const ch = (ev.choices || [])[0] || {};
          const piece = ch.delta && typeof ch.delta.content === 'string' ? ch.delta.content : '';
          if (piece) { text += piece; got = true; if (o.onText) o.onText(text); }
          if (ch.finish_reason) finish = ch.finish_reason;
          const u = (ev.x_groq && ev.x_groq.usage) || ev.usage;
          if (u && u.completion_tokens) tokens = u.completion_tokens;
        }
      }
      if (stalled) throw new GroqError('stall', (o.via === 'server' ? 'The online AI writer' : 'Groq') + ' stopped answering part-way.');
      if (o.signal && o.signal.aborted) throw new GroqError('cancelled', 'Cancelled.');
    } catch (e) {
      if (stalled) throw new GroqError('stall', (o.via === 'server' ? 'The online AI writer' : 'Groq') + ' stopped answering part-way.');
      if (o.signal && o.signal.aborted) throw new GroqError('cancelled', 'Cancelled.');
      if (e instanceof GroqError) throw e;
      throw new GroqError('net', 'The connection to ' + (o.via === 'server' ? 'the online AI writer' : 'Groq') + ' broke off.');
    } finally { clearInterval(watch); if (o.signal) o.signal.removeEventListener('abort', stop); }
    return { text, tokens: tokens || Math.round(text.length / 4), seconds: (Date.now() - t0) / 1000, model: usedModel, finish };
  }

  // the server's address, written into the page when the app is built
  try { const m = root.document && root.document.querySelector('meta[name="dsl-script-server"]'); if (m && m.content) useServer(m.content); } catch (e) { /* no page */ }

  root.DSLGroq = Object.freeze({ MODELS, GroqError, getKey, hasKey, looksLikeKey, setKey, forget, hint, modelName, check, write,
    useServer, hasServer, serverAddress, serverInfo, serverBlocked });
})(typeof self !== 'undefined' ? self : this);
