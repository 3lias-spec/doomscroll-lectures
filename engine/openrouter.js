/* Doomscroll Lectures: the OpenRouter writer. Each viewer signs in once with their own free OpenRouter account
   ("Sign in with OpenRouter", the PKCE flow: no password or secret passes through this page), and OpenRouter hands this
   browser a key for that account. Scripts are then written by OpenRouter's free AI models.
   - OpenRouter's terms: account holders must be 18 or older. The page says so where the sign-in is offered.
   - The key is kept only in this browser (its own storage entry), only ever sent to openrouter.ai, never shown.
   - The text to teach goes to OpenRouter and to the provider that runs the free model; some of those may keep it or
     train on it. The page says so too.
   - Free models come and go, so the list is read from OpenRouter and the best few are tried in order. */
(function (root) {
  'use strict';
  const API = 'https://openrouter.ai/api/v1', AUTH = 'https://openrouter.ai/auth';
  const STORE = 'dsl.orKey', PKCE = 'dsl.orPkce', LIST = 'dsl.orModels';
  const KEY_RE = /^sk-or-(?:v1-)?[A-Za-z0-9_-]{20,200}$/;
  const FIRST_MS = 90000, QUIET_MS = 40000;
  // strong free models first (as of late 2026); anything else free and not tiny comes after, the random free router last
  const PREFER = ['nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free', 'baidu/ernie-5.5-flash-preview:free',
    'google/gemma-4-26b-a4b-it:free', 'inclusionai/ling-3.2-flash:free', 'openai/gpt-oss-120b:free', 'qwen/qwen3-235b-a22b:free', 'deepseek/deepseek-chat-v3:free'];
  const TINY = /(?:^|[-/])(?:[0-3](?:\.\d)?b|nano|mini|tiny|small|lfm-3-1\.7b)(?:[-:]|$)/i;

  class ORError extends Error {
    constructor(code, message, extra) { super(message); this.name = 'ORError'; this.code = code; Object.assign(this, extra || {}); }
  }
  const storage = () => { try { return root.localStorage || null; } catch (e) { return null; } };
  const session = () => { try { return root.sessionStorage || null; } catch (e) { return null; } };
  function getKey() { try { const s = storage(); return (s && s.getItem(STORE)) || ''; } catch (e) { return ''; } }
  function hasKey() { return KEY_RE.test(getKey()); }
  function looksLikeKey(k) { return KEY_RE.test(String(k || '').trim()); }
  function setKey(k) {
    k = String(k || '').trim();
    if (!KEY_RE.test(k)) throw new ORError('format', 'That doesn\'t look like an OpenRouter key. They start with sk-or-.');
    const s = storage(); if (!s) throw new ORError('storage', 'This browser won\'t let the page keep your sign-in (a private window?). Use a normal window.');
    s.setItem(STORE, k);
  }
  function forget() { try { const s = storage(); if (s) { s.removeItem(STORE); s.removeItem(LIST); } } catch (e) { /* nothing kept */ } }
  /* sign-in works where OpenRouter can send the viewer back: a web address (https, or localhost), not a file */
  const canSignIn = () => { try { const l = root.location; return l.protocol === 'https:' || (l.protocol === 'http:' && /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(l.hostname)); } catch (e) { return false; } };
  const callbackUrl = () => root.location.origin + root.location.pathname;

  const b64url = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return root.btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const randomText = n => b64url(root.crypto.getRandomValues(new Uint8Array(n)));
  /** step 1: where to send the viewer to sign in. The proof (verifier) stays in this tab's session storage. */
  async function signInUrl() {
    if (!canSignIn()) throw new ORError('file', 'Signing in works on the website version of the app.');
    const verifier = randomText(48), state = randomText(16);
    const digest = new Uint8Array(await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const ss = session(); if (!ss) throw new ORError('storage', 'This browser won\'t let the page start a sign-in (a private window?). Use a normal window.');
    ss.setItem(PKCE, JSON.stringify({ verifier, state, at: Date.now() }));
    const q = new URLSearchParams({ callback_url: callbackUrl(), code_challenge: b64url(digest), code_challenge_method: 'S256', state, key_label: 'Doomscroll Lectures' });
    return AUTH + '?' + q.toString();
  }
  /** step 2, on the page OpenRouter sent the viewer back to: the code in the address becomes this browser's key.
      Returns null when the address has no sign-in to finish. */
  async function finishSignIn(search) {
    const q = new URLSearchParams(search || '');
    const code = q.get('code'), state = q.get('state');
    const ss = session(), raw = ss && ss.getItem(PKCE);
    if (!code && !q.has('error')) return null;
    if (ss) ss.removeItem(PKCE);
    if (!code) throw new ORError('denied', 'The sign-in was cancelled.');
    let p = null; try { p = JSON.parse(raw || 'null'); } catch (e) { p = null; }
    if (!p || !p.verifier) throw new ORError('state', 'This sign-in wasn\'t started from this tab. Press "Sign in with OpenRouter" again.');
    if (p.state && state !== p.state) throw new ORError('state', 'The sign-in didn\'t match. Press "Sign in with OpenRouter" again.');
    if (Date.now() - p.at > 15 * 60000) throw new ORError('expired', 'The sign-in took too long. Press "Sign in with OpenRouter" again.');
    let res;
    try {
      res = await root.fetch(API + '/auth/keys', { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, code_verifier: p.verifier, code_challenge_method: 'S256' }) });
    } catch (e) { throw new ORError('net', 'Couldn\'t reach OpenRouter to finish signing in. Check your internet connection and try again.'); }
    let body = null; try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok || !body || !looksLikeKey(body.key)) throw new ORError('exchange', 'OpenRouter didn\'t finish the sign-in' + (body && body.error && body.error.message ? ' (' + tidy(body.error.message) + ')' : '') + '. Try again.');
    setKey(body.key);
    return { ok: true };
  }

  const tidy = m => String(m || '').replace(/sk-or-[A-Za-z0-9_-]+/g, '[key]').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  function errorFor(status, body) {
    const e = (body && body.error) || {}, msg = tidy(e.message || (e.metadata && e.metadata.raw) || '');
    if (status === 401) return new ORError('key', 'Your OpenRouter sign-in no longer works (it was removed or expired). Sign in again in Settings → Script writer.');
    if (status === 402) return new ORError('credits', 'OpenRouter says this account can\'t use models right now (' + (msg || 'payment required') + ').');
    if (/data policy|privacy/i.test(msg)) return new ORError('policy', 'Your OpenRouter privacy settings block the free models that are available right now. You can allow them at openrouter.ai/settings/privacy, or let the app use another writer.');
    if (status === 429) {
      const daily = /per[- ]day|daily|free-models-per-day/i.test(msg);
      return new ORError('rate', daily ? 'Today\'s free OpenRouter videos are used up (about 50 a day). They come back tomorrow.' : 'OpenRouter\'s free models are busy right now.', { daily });
    }
    if (status === 404 || status === 400 && /model|endpoint/i.test(msg)) return new ORError('model', 'No free model was available' + (msg ? ' (' + msg + ')' : '') + '.');
    if (status === 403) return new ORError('blocked', 'OpenRouter refused this request' + (msg ? ' (' + msg + ')' : '') + '.');
    if (status >= 500) return new ORError('server', 'OpenRouter had a problem (' + (msg || 'error ' + status) + '). Try again in a moment.');
    return new ORError('other', 'OpenRouter answered with an error' + (msg ? ': ' + msg : ' (' + status + ')') + '.');
  }

  /** the free models to try, best first: from OpenRouter's public list (kept a day), else the built-in preference */
  async function freeModels(fresh) {
    const s = storage();
    try { const c = JSON.parse((s && s.getItem(LIST)) || 'null'); if (!fresh && c && Date.now() - c.at < 86400000 && Array.isArray(c.ids) && c.ids.length) return c.ids; } catch (e) { /* re-read */ }
    let ids = [];
    try {
      const res = await root.fetch(API + '/models', { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
      const list = res.ok ? ((await res.json()).data || []) : [];
      const free = list.filter(m => m && typeof m.id === 'string' && /:free$/.test(m.id) && !TINY.test(m.id) && (m.context_length || 0) >= 32000);
      const size = id => { const m = /(\d+(?:\.\d+)?)b(?:-a\d+b)?(?:[-:]|$)/i.exec(id); return m ? parseFloat(m[1]) : 20; };
      const rank = m => { const i = PREFER.indexOf(m.id); return i >= 0 ? 1000 - i : size(m.id); };
      ids = free.sort((a, b) => rank(b) - rank(a)).map(m => m.id).slice(0, 6);
    } catch (e) { ids = []; }
    if (!ids.length) ids = PREFER.slice(0, 4);
    try { if (s) s.setItem(LIST, JSON.stringify({ at: Date.now(), ids })); } catch (e) { /* not kept */ }
    return ids;
  }

  /** write with OpenRouter's free models. o: { signal, onText(textSoFar), stallMs, models }. Resolves { text, model, finish };
      throws an ORError (key, credits, policy, rate, model, server, net, stall, cancelled…). */
  async function write(messages, o) {
    o = o || {};
    const key = getKey();
    if (!KEY_RE.test(key)) throw new ORError('key', 'You aren\'t signed in to OpenRouter. Sign in in Settings → Script writer.');
    const models = (o.models || await freeModels()).slice(0, 3).concat('openrouter/free').filter((m, i, a) => a.indexOf(m) === i);
    const ac = new AbortController(); let reader = null;
    const halt = () => { ac.abort(); if (reader) reader.cancel().catch(() => {}); };
    if (o.signal) { if (o.signal.aborted) throw new ORError('cancelled', 'Cancelled.'); o.signal.addEventListener('abort', halt); }
    const t0 = Date.now(); let last = t0, got = false, stalled = false;
    const quiet = Math.max(100, o.stallMs || QUIET_MS), first = Math.max(100, o.stallMs || FIRST_MS);
    const watch = setInterval(() => { if (Date.now() - last > (got ? quiet : first)) { stalled = true; halt(); } }, Math.min(1000, quiet / 3));
    const body = { model: models[0], models, messages, stream: true, temperature: 0.7, max_tokens: 4000, reasoning: { effort: 'medium', exclude: true } };
    let text = '', finish = '', used = models[0];
    try {
      let res;
      try {
        res = await root.fetch(API + '/chat/completions', { method: 'POST', signal: ac.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-Title': 'Doomscroll Lectures' }, body: JSON.stringify(body) });
      } catch (e) { if (stalled) throw new ORError('stall', 'OpenRouter didn\'t answer.'); if (o.signal && o.signal.aborted) throw new ORError('cancelled', 'Cancelled.'); throw new ORError('net', 'Couldn\'t reach OpenRouter. Check your internet connection.'); }
      if (!res.ok) { let b = null; try { b = await res.json(); } catch (e) { /* not JSON */ } throw errorFor(res.status, b); }
      reader = res.body.getReader();
      const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        last = Date.now();
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;                       // ": OPENROUTER PROCESSING" keep-alives and blank lines
          const data = line.slice(5).trim();
          if (data === '[DONE]') { buf = ''; break; }
          let ev; try { ev = JSON.parse(data); } catch (e) { continue; }
          if (ev.error) throw errorFor(+ev.error.code || 500, ev);
          if (ev.model) used = ev.model;
          const ch = (ev.choices || [])[0] || {};
          const piece = ch.delta && typeof ch.delta.content === 'string' ? ch.delta.content : '';
          if (piece) { text += piece; got = true; if (o.onText) o.onText(text); }
          if (ch.finish_reason) finish = ch.finish_reason;
        }
      }
      if (stalled) throw new ORError('stall', 'OpenRouter stopped answering part-way.');
      if (o.signal && o.signal.aborted) throw new ORError('cancelled', 'Cancelled.');
    } catch (e) {
      if (stalled) throw new ORError('stall', 'OpenRouter stopped answering part-way.');
      if (o.signal && o.signal.aborted) throw new ORError('cancelled', 'Cancelled.');
      if (e instanceof ORError) throw e;
      throw new ORError('net', 'The connection to OpenRouter broke off.');
    } finally { clearInterval(watch); if (o.signal) o.signal.removeEventListener('abort', halt); }
    return { text, model: used, finish, seconds: (Date.now() - t0) / 1000 };
  }
  const modelName = id => String(id || '').replace(/:free$/, '').split('/').pop().replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).slice(0, 40);

  root.DSLOpenRouter = Object.freeze({ ORError, getKey, hasKey, looksLikeKey, setKey, forget, canSignIn, signInUrl, finishSignIn, freeModels, write, modelName });
})(typeof self !== 'undefined' ? self : this);
