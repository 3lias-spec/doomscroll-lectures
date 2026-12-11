/* Doomscroll Lectures: the built-in voices, Phonon 31m by Gradium (Apache-2.0), run by the phonon-tts package
   (MIT OR Apache-2.0). vendor/phonon/phonon-worker.js is the package's own worker.js and the modules it imports,
   bundled into one plain script by esbuild (nothing else changed), so it starts as an ordinary worker both from the
   website and from the downloaded folder, where the package's page-side module can't load.

   This file starts that worker and speaks its messages ("init", "add_voice", "generate", "cancel" in; "chunk",
   "result", "error", "progress" out). The worker reads the model's files with fetch(); a few lines added in front of
   its message handler (SHIM) answer those reads from the files this page hands over, the app's own copy, and refuse
   every other address, so the voice never downloads anything from anywhere.

   prep() makes a line ready for this voice (it reads text as it is written, with no dictionary): the reading rules
   every voice shares (engine/g2p.js speech()), a comma after a year that opens a sentence (without one it can slur the
   year into the next word: "1973 Swiss France"), letters used as names in maths said as letters ("What is C?", not
   "What is key?"), and a few words it gets wrong, respelled. wordTimes() estimates when each word is said, for the
   captions: the model doesn't report it, so the audio's own pauses are matched to the text's sentence and comma breaks
   and the words in between share the time by their length. */
(function (root) {
  'use strict';
  const SR = 24000;
  const FILE = 'https://phonon.invalid/model/';            // names the worker asks for; answered by SHIM, never fetched

  /* the shim, appended after the worker's code: it wraps the handler the package just installed */
  const SHIM = `;(() => {
  const files = new Map(), handle = self.onmessage;
  self.fetch = (u) => {
    const k = String(u && u.url ? u.url : u), b = files.get(k);
    if (!b) return Promise.reject(new TypeError('blocked: the voice only reads the files the app gives it (' + k.slice(0, 80) + ')'));
    files.delete(k);
    return Promise.resolve(new Response(b, { headers: { 'content-length': String(b.byteLength) } }));
  };
  self.onmessage = (e) => {
    const d = e.data;
    if (d && d.type === 'init' && d.files) { for (const k of Object.keys(d.files)) files.set(k, d.files[k]); delete d.files; }
    return handle(e);
  };
})();`;

  /* ---------- the text ---------- */
  const g2p = () => (typeof module !== 'undefined' && module.exports ? require('./g2p.js') : root.DSLG2P) || null;
  const RESPELL = [[/\bhypotenuses\b/gi, 'hypa-tenuses'], [/\bhypotenuse\b/gi, 'hypa-tenuse']];      // all 14 voices said this right in 56 of 56 test clips
  const INTRO = /(^|[.!?]\s+|,\s+)((?:[Ii]n|[Bb]y|[Ff]rom|[Bb]etween|[Dd]uring|[Uu]ntil|[Aa]fter|[Bb]efore|[Ss]ince|[Aa]round|[Tt]hroughout)\b[^,.;:!?]{0,40}?\b(?:1\d{3}|20\d{2})s?)\s+(?=(?:\p{Lu}|(?:the|a|an|it|its|they|their|he|she|his|her|we|this|these|those|there|many|most|some|several|both|all)\b))/gu;
  const LETTER = /(^|[\s(\[])([b-hj-z])(?=[\s,.;:!?)\]]|$)/g;
  // the letter A, not the word "a" (before the single letters are capitalised): before an operator or a variable ("u plus
  // a t", "4 a c"), or after a number or a variable at the end of a clause ("m a."); "a 10 minute walk", "In 1990 a war"
  // and "a t-shirt" keep the word
  const LETTER_A = new RegExp(['\\ba(?=\\s+(?:is|equals|plus|minus|times|over|squared|cubed|divided by|sub|bar|hat|prime)\\b|\\s*,\\s*b\\b|\\s+and\\s+b\\b|\\s+(?:to\\s+)?[b-z](?=[\\s,.;:!?)\\]]|$))',
    '(?<=(?:^|\\s)(?:\\d+|[b-z]|by|and|or|plus|minus|times|equals|over|of|from)\\s)a(?=\\s*(?:$|[.,;:!?]))',         // "m a.", "divide by a."
    '(?<=\\b(?:[Ss]ides?|[Aa]ngle|[Ll]etter|[Vv]itamin|[Oo]ption|[Vv]ariable)\\s)a\\b',                               // "vitamin a"
    '(?<=\\b(?:[Pp]oint|[Pp]lan|[Tt]ype|[Pp]art|[Gg]rade|[Cc]all|[Cc]alled|[Vv]alue)\\s)a(?=\\s+(?:of|lies|has|was)\\b)'].join('|'), 'g');   // "point a lies…"
  function prep(text) {
    const G = g2p();
    let t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    t = t.replace(/\be\.g\.,?/gi, 'for example,').replace(/\bi\.e\.,?/gi, 'that is,').replace(/\betc\./gi, 'et cetera.');
    if (G && G.reading) t = G.reading(t, 'en'); else if (G && G.speech) t = G.speech(t, 'en');
    t = t.replace(INTRO, '$1$2, ');
    t = t.replace(LETTER_A, 'A').replace(LETTER, (m, pre, ch) => pre + ch.toUpperCase());
    for (const [re, to] of RESPELL) t = t.replace(re, to);
    return t;
  }

  /* ---------- when each word is said ---------- */
  /* the words as the captions count them, each with a share of the time: its length, and a pause after a comma or a
     sentence end (where the audio usually has a gap) */
  function tokens(text) {
    const out = [];
    for (const raw of String(text || '').split(/\s+/)) {
      const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); if (!w) continue;
      const stop = /[.!?…]["”’)]*$/.test(raw) ? 2 : /[,;:—–]["”’)]*$/.test(raw) ? 1 : 0;
      out.push({ w, len: 1 + (w.match(/[aeiouyåäöéèáíóú]+/gi) || ['x']).length * 1.6 + w.length * 0.12, stop });
    }
    return out;
  }
  /* the audio's quiet parts (10 ms frames): where the speech starts and ends, and the pauses inside it longer than
     0.12 s, as [start, end] in seconds */
  function pauses(pcm, sr) {
    const hop = Math.round(sr * 0.01), n = Math.floor(pcm.length / hop), loud = new Uint8Array(n);
    for (let i = 0; i < n; i++) { let e = 0; for (let k = i * hop; k < (i + 1) * hop; k++) e += pcm[k] * pcm[k]; loud[i] = Math.sqrt(e / hop) >= 0.008 ? 1 : 0; }
    let f = 0, l = n - 1; while (f < n && !loud[f]) f++; while (l >= f && !loud[l]) l--;
    const gaps = []; let q = -1;
    for (let i = f; i <= l; i++) { if (!loud[i] && q < 0) q = i; if (loud[i] && q >= 0) { if (i - q >= 12) gaps.push([q * hop / sr, i * hop / sr]); q = -1; } }
    return f > l ? { a: 0, z: pcm.length / sr, gaps: [], silent: true } : { a: f * hop / sr, z: Math.min(pcm.length / sr, (l + 1) * hop / sr), gaps };
  }
  /** text + its audio -> [{ w, s, e }] (seconds) */
  function wordTimes(text, pcm, sr) {
    sr = sr || SR;
    const ws = tokens(text); if (!ws.length) return [];
    const dur = pcm.length / sr, q = pauses(pcm, sr), gaps = q.gaps;
    // speech runs from where the sound starts to where it ends
    let a = q.a, z = q.z;
    if (q.silent || z - a < 0.05) { a = 0; z = Math.max(dur, 0.05 * ws.length); }
    // the inner pauses, longest first, go to the breaks they best fit (sentence ends before commas), in order
    const breaks = ws.map((w, i) => i < ws.length - 1 && w.stop ? i : -1).filter(i => i >= 0);
    const total = ws.reduce((s, w) => s + w.len, 0);
    const at = i => { let s = 0; for (let k = 0; k <= i; k++) s += ws[k].len; return a + (z - a) * s / total; };     // where break i falls if time is shared evenly
    const pick = [];
    for (const g of gaps.filter(g => g[0] > a && g[1] < z).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))) {
      const mid = (g[0] + g[1]) / 2;
      let best = -1, bd = Infinity;
      for (const b of breaks) {
        if (pick.some(p => p.b === b)) continue;
        const d = Math.abs(at(b) - mid) / (ws[b].stop === 2 ? 1.6 : 1);
        if (d < bd && d < (z - a) * 0.35) { bd = d; best = b; }
      }
      if (best >= 0) pick.push({ b: best, g });
    }
    pick.sort((x, y) => x.b - y.b);
    // keep only matches that are in order in both the text and the audio
    const anchors = []; let lastT = a;
    for (const p of pick) { if (p.g[0] >= lastT) { anchors.push(p); lastT = p.g[1]; } }
    // share each stretch between anchors by the words' lengths
    const out = new Array(ws.length);
    let i0 = 0, t0 = a;
    const fill = (i1, t1, t1End) => {
      const seg = ws.slice(i0, i1 + 1), sum = seg.reduce((s, w) => s + w.len, 0) || 1; let t = t0;
      seg.forEach((w, k) => { const d = (t1 - t0) * w.len / sum; out[i0 + k] = { w: w.w, s: +t.toFixed(3), e: +(t + d).toFixed(3) }; t += d; });
      i0 = i1 + 1; t0 = t1End;
    };
    for (const p of anchors) fill(p.b, p.g[0], p.g[1]);
    fill(ws.length - 1, z, z);
    return out;
  }

  /* ---------- speed ----------
     A faster or slower voice at the same pitch (WSOLA): 40 ms slices of the speech, laid down half-overlapping at the
     new pace, each taken from where it best continues the one before, so the voice doesn't warble. */
  function stretch(x, rate) {
    if (!(rate > 0) || Math.abs(rate - 1) < 0.02 || x.length < 2048) return x;
    const N = 960, H = N >> 1, tol = 240, outLen = Math.floor(x.length / rate), y = new Float32Array(outLen + N), win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    let prev = -1;
    for (let o = 0; o < outLen; o += H) {
      const target = Math.min(Math.round(o * rate), x.length - N);
      if (target < 0) break;
      let best = target;
      if (prev >= 0 && prev + H + N <= x.length) {
        // the slice whose start best matches how the last one naturally goes on (normalised, so loud parts don't win)
        const nat = prev + H; let bc = -Infinity;
        for (let d = -tol; d <= tol; d += 2) {
          const p = target + d; if (p < 0 || p + N > x.length) continue;
          let c = 0, e = 1e-9; for (let i = 0; i < N; i += 4) { c += x[p + i] * x[nat + i]; e += x[p + i] * x[p + i]; }
          c /= Math.sqrt(e);
          if (c > bc) { bc = c; best = p; }
        }
      }
      for (let i = 0; i < N; i++) y[o + i] += x[best + i] * win[i];
      prev = best;
    }
    return y.subarray(0, outLen);
  }

  /* ---------- the worker ---------- */
  const RELAXED_SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 61, 1, 59, 0, 253, 12,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 133, 2, 11]);           // the package's own probe (simd.js)
  const relaxedSimd = () => { try { return WebAssembly.validate(RELAXED_SIMD_PROBE); } catch (e) { return false; } };
  /**
   * Start one voice worker. src: the worker's code; wasm: the bytes of the build this browser runs (see relaxedSimd);
   * files: { weights, tokenizer, config } as ArrayBuffers; voices: { name: ArrayBuffer }.
   * Returns { gen(text, voice, opts) -> Promise<Float32Array>, cancel(), terminate(), dead }.
   */
  async function start({ src, wasm, files, voices, timeoutMs }) {
    const url = URL.createObjectURL(new Blob([src, '\n', SHIM], { type: 'text/javascript' }));
    const w = new Worker(url); let seq = 0; const wait = new Map();
    const api = {
      dead: false,
      call(msg, transfer, onChunk) {
        return new Promise((res, rej) => {
          if (api.dead) return rej(new Error('The voice stopped.'));
          const id = ++seq; wait.set(id, { res, rej, onChunk }); msg.id = id;
          w.postMessage(msg, transfer || []);
        });
      },
      terminate() { api.dead = true; w.terminate(); URL.revokeObjectURL(url); wait.forEach(p => p.rej(new Error('cancelled'))); wait.clear(); }
    };
    w.onmessage = e => {
      const m = e.data || {}, p = wait.get(m.id); if (!p) return;
      if (m.type === 'chunk') { p.onChunk && p.onChunk(m.pcm); return; }
      if (m.type === 'progress') return;
      wait.delete(m.id);
      if (m.type === 'result') p.res(m.value); else p.rej(new Error(String(m.message || 'The voice failed.').slice(0, 300)));
    };
    w.onerror = e => { api.dead = true; const err = new Error('The voice ran out of memory or stopped' + (e && e.message ? ' (' + String(e.message).slice(0, 120) + ')' : '') + '. Close other tabs and try again.'); wait.forEach(p => p.rej(err)); wait.clear(); };
    const relaxed = relaxedSimd(), names = Object.keys(voices || {});
    const fileMap = { [FILE + 'model.q8.gguf']: files.weights, [FILE + 'tokenizer.json']: files.tokenizer, [FILE + 'config.json']: files.config };
    names.forEach(n => { fileMap[FILE + 'voices/' + n + '.safetensors'] = voices[n]; });
    const options = {
      lang: 'en', rewrites: 'default', conditions: [], quant: 'q8', preload: names, cache: false, threads: 1, device: 'cpu',
      model: { weights: { q8: FILE + 'model.q8.gguf' }, tokenizer: FILE + 'tokenizer.json', config: FILE + 'config.json', voices: Object.fromEntries(names.map(n => [n, FILE + 'voices/' + n + '.safetensors'])) },
      [relaxed ? 'wasmUrl' : 'simdWasmUrl']: wasm
    };
    let timer = null;
    try {
      const info = await Promise.race([api.call({ type: 'init', options, files: fileMap }, Object.values(fileMap).filter(b => b instanceof ArrayBuffer)),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('The voice did not start.')), timeoutMs || 120000); })]);
      api.info = info;
    } catch (e) { api.terminate(); throw e; } finally { clearTimeout(timer); }
    /* one text in one voice -> its samples (24 kHz) */
    api.gen = async (text, voice, o) => {
      const parts = [];
      const id0 = seq + 1;
      const p = api.call({ type: 'generate', text: String(text), voice, temperature: 0.3, seed: (o && o.seed) || 4242424242424242n }, [], pcm => parts.push(pcm));
      api.lastId = id0;
      const stats = await p;
      if (stats && stats.cancelled) throw new Error('cancelled');
      const n = parts.reduce((s, q) => s + q.length, 0), out = new Float32Array(n); let k = 0;
      for (const q of parts) { out.set(q, k); k += q.length; }
      return out;
    };
    api.cancel = () => { if (api.lastId) w.postMessage({ type: 'cancel', id: api.lastId }); };
    api.addVoice = (name, bytes) => api.call({ type: 'add_voice', name, source: bytes }, [bytes]);
    return api;
  }

  const api = Object.freeze({ SR, SHIM, FILE, prep, tokens, pauses, wordTimes, stretch, relaxedSimd, start });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLPhonon = api;
})(typeof self !== 'undefined' ? self : this);
