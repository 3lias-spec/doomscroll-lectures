/* Doomscroll Lectures: the engine behind the page (web version).
   Everything here runs in the visitor's own browser: scripts (engine/writer.js), voices, voice cloning and picture
   cut-outs all run on the device.
   Nothing is uploaded anywhere else, and every model file is checked against a known SHA-256 before use. */
(function () {
  'use strict';
  const BASE = new URL('.', document.baseURI).href;
  const SR = 24000;
  const cores = Math.max(2, navigator.hardwareConcurrency || 4), mem = navigator.deviceMemory || 8;
  const MAX_TTS = Math.max(1, Math.min(mem <= 4 ? 2 : cores >= 16 ? 6 : cores >= 12 ? 5 : 4, Math.floor(cores / 2)));
  const MAX_VC = Math.max(1, Math.min(mem <= 4 ? 1 : mem < 8 ? 2 : 3, Math.floor(cores / 3)));
  const CLONE_BASE = 'am_puck';       // the voice whose rhythm carries cloned voices best in tests (see the roadmap doc)
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const within = (p, ms, fallback) => Promise.race([p, sleep(ms).then(() => fallback)]);      // a browser call that might not answer

  /* ---------- tiny event hub ---------- */
  const listeners = {};
  const on = name => fn => { (listeners[name] = listeners[name] || new Set()).add(fn); return () => listeners[name].delete(fn); };
  const emit = (name, data) => { (listeners[name] || []).forEach(fn => { try { fn(data); } catch (e) { /* a listener must not break the engine */ } }); };

  /* ---------- storage for model files (IndexedDB, falls back to memory) ---------- */
  const memStore = new Map();
  const store = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      try {
        const r = indexedDB.open('dsl-engine', 1);
        r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('files')) r.result.createObjectStore('files'); };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
        setTimeout(() => rej(new Error('storage did not answer')), 6000);   // some private windows never answer: carry on in memory
      } catch (e) { rej(e); }
    }).catch(e => { dbp = null; throw e; }));
    const tx = (mode, fn) => open().then(db => new Promise((res, rej) => {
      const t = db.transaction('files', mode), q = fn(t.objectStore('files'));
      t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error || new Error('storage'));
    }));
    return {
      async get(k) { if (memStore.has(k)) return memStore.get(k); try { const v = await tx('readonly', s => s.get(k)); if (v) memStore.set(k, v); return v || null; } catch (e) { return null; } },
      async set(k, v) { memStore.set(k, v); try { await tx('readwrite', s => s.put(v, k)); return true; } catch (e) { return false; } },
      async del(k) { memStore.delete(k); try { await tx('readwrite', s => s.delete(k)); } catch (e) { /* nothing stored */ } },
      async put(k, v) { memStore.delete(k); await tx('readwrite', s => s.put(v, k)); },      // straight into storage; throws if it can't be kept
      async load(k) { return (await tx('readonly', s => s.get(k))) || null; },               // what storage really holds, not a copy in memory
      async clear(prefix) { try { await tx('readwrite', s => s.delete(IDBKeyRange.bound(prefix, prefix + '\uffff'))); } catch (e) { /* nothing stored */ } },
      async probe() { try { await tx('readwrite', s => s.put(1, 'probe')); await tx('readwrite', s => s.delete('probe')); return true; } catch (e) { return false; } }
    };
  })();

  /* ---------- bytes ---------- */
  const B64 = new Uint8Array(256); for (let i = 0; i < 64; i++) B64['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;
  function b64bytes(src) {             // base64 held as ASCII bytes -> bytes
    let len = src.length; while (len && (src[len - 1] === 61 || src[len - 1] <= 32)) len--;
    const out = new Uint8Array(Math.floor(len * 3 / 4)), full = len - (len % 4); let o = 0;
    for (let i = 0; i < full; i += 4) { const v = (B64[src[i]] << 18) | (B64[src[i + 1]] << 12) | (B64[src[i + 2]] << 6) | B64[src[i + 3]]; out[o++] = v >> 16; out[o++] = (v >> 8) & 255; out[o++] = v & 255; }
    if (len - full === 2) out[o++] = ((B64[src[full]] << 18) | (B64[src[full + 1]] << 12)) >> 16;
    else if (len - full === 3) { const v = (B64[src[full]] << 18) | (B64[src[full + 1]] << 12) | (B64[src[full + 2]] << 6); out[o++] = v >> 16; out[o++] = (v >> 8) & 255; }
    return out;
  }
  const b64str = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return b64bytes(u); };
  function halfToFloat(u8) {
    const n = u8.length >> 1, out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const h = u8[2 * i] | (u8[2 * i + 1] << 8), s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; out[i] = e === 0 ? s * f * 5.960464477539063e-8 : e === 31 ? 0 : s * (1 + f / 1024) * Math.pow(2, e - 15); }
    return out;
  }
  async function sha256(blob) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    return Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
  }
  /* ---------- the app's own files ----------
     Each one is stored as a small script that hands its contents over: __dsl("path", "contents"). Opened straight from
     the folder, browsers only let a page load scripts, so script tags are used; from a web address the same file is
     fetched, which also reports progress. Either way nothing outside the app's own folder is read. */
  const FROM_FOLDER = location.protocol === 'file:';
  const waiting = new Map();
  self.__dsl = (path, text) => { const p = waiting.get(path); if (p) { waiting.delete(path); p.forEach(f => f.res(text)); } };
  const missing = path => new Error('A file the app needs could not load (' + path + '). Reload the page.');
  function viaScript(path) {
    return new Promise((res, rej) => {
      if (waiting.has(path)) { waiting.get(path).push({ res, rej }); return; }
      waiting.set(path, [{ res, rej }]);
      const sc = document.createElement('script'); sc.src = BASE + path + '.js'; sc.async = true;
      const done = () => { sc.remove(); const p = waiting.get(path); if (p) { waiting.delete(path); p.forEach(f => f.rej(missing(path))); } };
      sc.onload = done; sc.onerror = done;
      document.head.append(sc);
    });
  }
  async function viaFetch(path, onBytes) {
    const r = await fetch(BASE + path + '.js', { signal: dlAbort ? dlAbort.signal : undefined });
    if (!r.ok) throw new Error('A file the app needs could not load (' + path + ', ' + r.status + '). Check your connection and reload the page.');
    if (!r.body || !r.body.getReader) { const u = new Uint8Array(await r.arrayBuffer()); onBytes && onBytes(u.length); return u; }
    const rd = r.body.getReader(), got = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; got.push(value); n += value.length; onBytes && onBytes(value.length); }
    const u = new Uint8Array(n); let o = 0; for (const g of got) { u.set(g, o); o += g.length; }
    return u;
  }
  async function localText(path) {
    if (FROM_FOLDER) return viaScript(path);
    const t = new TextDecoder().decode(await viaFetch(path));
    return JSON.parse(t.slice(t.indexOf('",') + 2, t.lastIndexOf(')')));      // the JSON string after the path
  }
  /* a file stored as base64 -> its bytes */
  async function localBytes(path, onBytes) {
    if (FROM_FOLDER) { const t = await viaScript(path); onBytes && onBytes(t.length); return b64str(t); }
    const u = await viaFetch(path, onBytes);
    let a = 0; for (let q = 0; a < u.length && q < 3; a++) if (u[a] === 34) q++;       // after __dsl("path","
    let z = u.length; while (z > a && u[z - 1] !== 34) z--;                            // up to the closing quote
    return b64bytes(u.subarray(a, z - 1));
  }
  async function getJSON(path) { return JSON.parse(await localText(path)); }
  if (self.DSLAiWriter) self.DSLAiWriter.init({ base: BASE, fromFolder: FROM_FOLDER, localText, localBytes });
  let dlAbort = null;
  /* A model file is stored in a few base64 pieces; this loads and joins them, with progress, and checks the result. */
  async function fetchChunked(entry, onBytes) {
    const parts = [];
    for (const c of entry.chunks) parts.push(await localBytes(c, onBytes));
    const blob = new Blob(parts, { type: 'application/octet-stream' });
    if (blob.size !== entry.bytes || (await sha256(blob)) !== entry.sha256) throw new Error('A file did not match its fingerprint, so it was not used. Reload the page and try again.');
    return blob;
  }

  /* ---------- workers ---------- */
  let workerMode = 'file', workerBlobP = null, wasmP = null, gpuWasmP = null;
  const wasmBytes = () => wasmP || (wasmP = localBytes('vendor/ort-wasm-simd-threaded.wasm').then(u => u.buffer).catch(e => { wasmP = null; throw e; }));
  // the build of the runtime that can also use the graphics card (WebGPU), loaded only when the card is tried
  const gpuWasmBytes = () => gpuWasmP || (gpuWasmP = localBytes('vendor/ort-wasm-simd-threaded.jspi.wasm').then(u => u.buffer).catch(e => { gpuWasmP = null; throw e; }));
  const blobUrls = {}, blobUrl = (key, make) => blobUrls[key] || (blobUrls[key] = make().then(parts => URL.createObjectURL(new Blob(parts, { type: 'text/javascript' }))).catch(e => { delete blobUrls[key]; throw e; }));
  const glueTexts = {}, glueText = gpu => !FROM_FOLDER ? Promise.resolve(null) : (glueTexts[!!gpu] || (glueTexts[!!gpu] = localText('vendor/ort-wasm-simd-threaded.' + (gpu ? 'jspi.' : '') + 'js').catch(e => { delete glueTexts[!!gpu]; throw e; })));
  const folderWorker = gpu => blobUrl('worker' + !!gpu, async () => [await localText('vendor/ort.' + (gpu ? 'jspi' : 'wasm') + '.min.js'), '\n', await localText('engine/worker.js')]);
  const workerUrl = gpu => FROM_FOLDER ? folderWorker(gpu) : workerMode === 'file' ? Promise.resolve(BASE + 'engine/worker.js')
    : (workerBlobP || (workerBlobP = fetch(BASE + 'engine/worker.js').then(r => { if (!r.ok) throw new Error('The voice engine files could not load (' + r.status + '). Reload the page.'); return r.text(); }).then(t => URL.createObjectURL(new Blob([t], { type: 'text/javascript' }))).catch(e => { workerBlobP = null; throw e; })));
  /* A started, initialised worker. */
  async function openWorker(gpu) {
    const wasm = await (gpu ? gpuWasmBytes() : wasmBytes());
    for (let attempt = 0; ; attempt++) {
      let w = null, timer = null;
      try {
        w = startWorker(await workerUrl(gpu));
        const copy = wasm.slice(0), glue = await glueText(gpu);
        const r = await Promise.race([w.call({ type: 'init', base: BASE, wasm: copy, gpu: !!gpu, glueText: glue }, [copy]), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('The voice engine did not start.')), 20000); })]);
        clearTimeout(timer);
        w.v = (r && r.v) || 1;          // an older worker file from the browser's cache doesn't know the newer requests
        if (gpu && !(r && r.gpu)) throw new Error('no-webgpu');
        w.gpu = !!gpu; w.adapter = (r && r.adapter) || '';
        return w;
      } catch (e) {
        clearTimeout(timer); if (w) w.terminate();
        if (!gpu && workerMode === 'file' && !attempt) { workerMode = 'blob'; continue; }
        throw e;
      }
    }
  }
  function startWorker(url) {
    const w = new Worker(url), pending = new Map(); let seq = 0;
    const api = {
      dead: false,
      call(msg, transfer) { return new Promise((res, rej) => { if (api.dead) return rej(new Error('The voice engine stopped.')); const id = ++seq; pending.set(id, { res, rej }); w.postMessage({ ...msg, id }, transfer || []); }); },
      terminate() { api.dead = true; w.terminate(); pending.forEach(p => p.rej(new Error('cancelled'))); pending.clear(); }
    };
    w.onmessage = e => { const m = e.data, p = pending.get(m.id); if (!p) return; pending.delete(m.id); if (m.ok) p.res(m); else p.rej(new Error(m.error)); };
    w.onerror = e => { api.dead = true; const err = new Error('The voice engine ran out of memory or stopped' + (e && e.message ? ' (' + String(e.message).slice(0, 120) + ')' : '') + '. Close other tabs and try again.'); pending.forEach(p => p.rej(err)); pending.clear(); if (e && e.preventDefault) e.preventDefault(); };
    return api;
  }
  /* Being a good neighbour. While the page isn't in front (minimised, covered by another window, a background tab) or the
     viewer asked it to go easy, each pool runs one worker. A worker with nothing to do is let go after a while, so an open
     page gives its memory back; the next job starts a fresh one. */
  let gentle = false;
  const quiet = () => gentle || document.hidden;
  const IDLE_HIDDEN_MS = 15000, pools = new Set();
  /* The graphics card (WebGPU) as one more worker for cloned voices. It shares the queue with the processor workers, so a
     fast card ends up doing most of the work and a slow one little. Once the processor workers have nothing else to do,
     they also take on a job the card is still busy with, and the first result counts: a slow card can never hold a video
     up. A card that turns out much slower than a processor worker, or gives an error or a broken result, is let go and
     not tried again for two weeks. It is not given new work while the page is hidden or "Go easy" is on. */
  let gpuAllowed = true;
  const GPU_KEY = 'dsl-gpu', GPU_DAYS = 14;
  const gpuMemo = {
    get() { try { const v = JSON.parse(localStorage.getItem(GPU_KEY) || 'null'); return v && Date.now() - (v.at || 0) < GPU_DAYS * 864e5 ? v : null; } catch (e) { return null; } },
    set(v) { try { localStorage.setItem(GPU_KEY, JSON.stringify(Object.assign({ at: Date.now() }, v))); } catch (e) { /* not kept */ } },
    clear() { try { localStorage.removeItem(GPU_KEY); } catch (e) { /* nothing kept */ } }
  };
  const gpuNote = { state: 'unused', reason: '', name: '', jobs: 0, rate: null, cpuRate: null };
  let gpuNoAdapter = false;            // the browser has WebGPU but no card to offer (checked once, before loading anything)
  const gpuSupported = () => !gpuNoAdapter && typeof WebAssembly.Suspending === 'function' && !!navigator.gpu;
  const gpuMayTry = () => { const m = gpuMemo.get(); return gpuAllowed && gpuSupported() && !(m && m.v === 'off'); };
  const pcmOk = r => { const p = r && r.pcm; if (!p || !p.length) return false; let e = 0; for (let i = 0; i < p.length; i += 7) { const v = p[i]; if (!Number.isFinite(v)) return false; e += v * v; } return e / Math.ceil(p.length / 7) > 1e-8; };

  class Pool {
    constructor(max, setup, idleMs, gpuSetup) { this.max = max; this.setup = setup; this.idleMs = idleMs || 30000; this.workers = []; this.idle = []; this.queue = []; this.spawning = false; this.lastError = null; this.timer = null; this.gpuSetup = gpuSetup || null; this.gpu = null; this.gpuJob = null; this.gpuSpawning = false; this.gpuTimer = null; this.rate = { cpu: null, gpu: null }; pools.add(this); }
    cap() { return quiet() ? 1 : this.max; }
    submit(fn, front, tag, o) { return new Promise((resolve, reject) => { const t = { fn, resolve, reject, tag, gpu: !!(o && o.gpu), size: (o && o.size) || 0 }; if (front) this.queue.unshift(t); else this.queue.push(t); this.pump(); }); }
    pump() {
      this.workers = this.workers.filter(w => !w.dead); this.idle = this.idle.filter(w => !w.dead);
      if (this.gpu && this.gpu.dead) { this.gpu = null; }
      // the card takes the next job it can do, if it may be used now
      if (this.gpu && !this.gpuJob && !quiet()) { const i = this.queue.findIndex(t => t.gpu); if (i >= 0) this.runGpu(this.queue.splice(i, 1)[0]); }
      if (this.gpuSetup && !this.gpu && !this.gpuSpawning && !quiet() && gpuMayTry() && this.queue.some(t => t.gpu)) this.spawnGpu();
      while (this.queue.length && this.idle.length && this.workers.length - this.idle.length < this.cap()) { const w = this.idle.pop(), t = this.queue.shift(); this.run(w, t); }
      if (this.queue.length && !this.spawning && this.workers.length < this.cap()) this.spawn();
      // the card is still on a job and the processor workers have nothing else to do: one of them does it too
      const j = this.gpuJob;
      if (j && !j.dup && !j.done && !this.queue.length && this.idle.length && this.workers.length - this.idle.length < this.cap() && performance.now() - j.t0 > this.gpuPatience(j)) this.duplicate(j);
      this.tidy();
    }
    /* how long the card may take on a job before a processor worker joins in: twice a processor worker's time for the
       same amount of audio (more for its very first job, which includes setting the card up) */
    gpuPatience(j) {
      const cpu = this.rate.cpu != null ? this.rate.cpu * Math.max(1, j.t.size) : 15000;
      return this.gpu && this.gpu.jobs ? Math.max(3000, 2 * cpu) : Math.max(10000, 4 * cpu);
    }
    noteRate(kind, ms, size) {
      if (!(size > 0.2)) return;
      const r = ms / size; this.rate[kind] = this.rate[kind] == null ? r : 0.7 * this.rate[kind] + 0.3 * r;
      gpuNote.rate = this.rate.gpu; gpuNote.cpuRate = this.rate.cpu;
    }
    tidy() {
      clearTimeout(this.timer); this.timer = null;
      const wait = document.hidden ? Math.min(this.idleMs, IDLE_HIDDEN_MS) : this.idleMs, now = Date.now(); let next = Infinity;
      for (const w of this.idle.slice()) {
        const left = (w.last || now) + wait - now;
        if (left <= 0) { w.terminate(); this.idle = this.idle.filter(x => x !== w); this.workers = this.workers.filter(x => x !== w); } else next = Math.min(next, left);
      }
      if (this.gpu && !this.gpuJob) {
        const left = (this.gpu.last || now) + wait - now;
        if (left <= 0) { const g = this.gpu; this.gpu = null; g.retired = true; g.terminate(); gpuNote.state = 'resting'; } else next = Math.min(next, left);
      }
      if (next < Infinity) this.timer = setTimeout(() => this.pump(), next + 30);
    }
    async spawn() {
      this.spawning = true;
      try { const w = await this.setup(); w.last = Date.now(); this.workers.push(w); this.idle.push(w); this.lastError = null; }
      catch (e) { this.lastError = e; if (!this.workers.length && !this.gpu) { const q = this.queue; this.queue = []; q.forEach(t => t.reject(e)); } else this.max = Math.max(1, this.workers.length); }
      finally { this.spawning = false; this.pump(); }
    }
    async spawnGpu() {
      this.gpuSpawning = true; gpuNote.state = 'starting';
      try {
        const a = await within(navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null), 10000, null);
        if (!a) { gpuNoAdapter = true; throw new Error('no-webgpu'); }
        const w = await this.gpuSetup(); w.last = Date.now(); w.jobs = 0; this.gpu = w; gpuNote.state = 'on'; gpuNote.name = w.adapter || '';
      }
      catch (e) {
        const msg = String((e && e.message) || e);
        gpuNote.state = 'off';
        if (msg === 'no-webgpu') gpuNote.reason = 'this browser offers no graphics card to web pages';
        else { gpuNote.reason = 'it could not start (' + msg.slice(0, 100) + ')'; gpuMemo.set({ v: 'off', reason: gpuNote.reason }); }
      } finally { this.gpuSpawning = false; this.pump(); }
    }
    retireGpu(reason, remember) {
      const w = this.gpu; this.gpu = null;
      gpuNote.state = 'off'; gpuNote.reason = reason;
      if (remember) gpuMemo.set({ v: 'off', reason });
      if (w) { w.retired = true; w.terminate(); }
    }
    run(w, t) {
      const t0 = performance.now();
      Promise.resolve().then(() => t.fn(w)).then(r => { if (t.size) this.noteRate('cpu', performance.now() - t0, t.size); return r; })
        .then(t.resolve, t.reject).finally(() => { if (!w.dead) { w.last = Date.now(); this.idle.push(w); } this.pump(); });
    }
    runGpu(t) {
      const w = this.gpu, j = { t, t0: performance.now(), dup: false, done: false, gpuFailed: false, cpuFailed: false, err: null };
      this.gpuJob = j;
      Promise.resolve().then(() => t.fn(w)).then(r => {
        if (!pcmOk(r)) throw new Error('the card gave a broken result');
        if (j.done) return;
        j.done = true; t.resolve(r); w.jobs++; gpuNote.jobs++;
        this.noteRate('gpu', performance.now() - j.t0, t.size);
        // much slower than a processor worker: not worth the memory and the wait. Its first job includes setting the card up,
        // so that one has to be far slower before it counts.
        const limit = w.jobs === 1 ? 6 : w.jobs === 2 ? 3 : 2.5;
        if (this.rate.cpu != null && this.rate.gpu > limit * this.rate.cpu) this.retireGpu('it was slower than the processor here', true);
        else if (w.jobs === 3) gpuMemo.set({ v: 'ok', rate: this.rate.gpu, cpu: this.rate.cpu });
      }).catch(e => {
        const msg = String((e && e.message) || e);
        if (!w.retired && msg === 'cancelled') { if (!j.done) { j.done = true; t.reject(e); } return; }   // the job itself was cancelled
        if (!w.retired) this.retireGpu(msg === 'the card gave a broken result' ? 'it gave a broken result' : 'it stopped with an error (' + msg.slice(0, 100) + ')', true);
        j.gpuFailed = true; j.err = e;
        if (!j.done && !j.dup) this.queue.unshift(t);                  // a processor worker does it instead
        else if (!j.done && j.cpuFailed) { j.done = true; t.reject(e); }
      }).finally(() => { if (this.gpuJob === j) this.gpuJob = null; if (!w.dead) w.last = Date.now(); clearTimeout(this.gpuTimer); this.pump(); });
      clearTimeout(this.gpuTimer); this.gpuTimer = setTimeout(() => this.pump(), this.gpuPatience(j) + 50);
    }
    duplicate(j) {
      const w = this.idle.pop(), t0 = performance.now(); j.dup = true;
      Promise.resolve().then(() => j.t.fn(w)).then(r => {
        this.noteRate('cpu', performance.now() - t0, j.t.size);
        if (j.done) return;
        j.done = true; j.t.resolve(r);
        this.retireGpu('it was slower than the processor here', true);
      }, e => { j.cpuFailed = true; if (!j.done && j.gpuFailed) { j.done = true; j.t.reject(e); } })
        .finally(() => { if (!w.dead) { w.last = Date.now(); this.idle.push(w); } this.pump(); });
    }
    cancelQueued(pred) { const q = this.queue; this.queue = pred ? q.filter(t => !pred(t)) : []; q.forEach(t => { if (!pred || pred(t)) t.reject(new Error('cancelled')); }); }
    dispose() { clearTimeout(this.timer); clearTimeout(this.gpuTimer); pools.delete(this); this.cancelQueued(); this.workers.forEach(w => w.terminate()); this.workers = []; this.idle = []; if (this.gpu) { this.gpu.retired = true; this.gpu.terminate(); this.gpu = null; } }
  }
  document.addEventListener('visibilitychange', () => pools.forEach(p => p.pump()));
  function setGentle(v) { gentle = !!v; pools.forEach(p => p.pump()); return gentle; }
  /** The viewer's choice about the graphics card. Turning it on again also forgets an earlier "not worth it" verdict. */
  function setGpu(v) {
    const was = gpuAllowed; gpuAllowed = !!v;
    if (!gpuAllowed) { pools.forEach(p => { if (p.gpu) p.retireGpu('it is turned off in Settings', false); }); gpuNote.state = 'off'; gpuNote.reason = 'it is turned off in Settings'; }
    else if (!was) { gpuMemo.clear(); if (gpuNote.state === 'off') { gpuNote.state = 'unused'; gpuNote.reason = ''; } }
    pools.forEach(p => p.pump()); return gpuAllowed;
  }
  function gpuStatus() {
    const m = gpuMemo.get();
    return Object.assign({}, gpuNote, { supported: gpuSupported(), allowed: gpuAllowed, remembered: m ? m.v : null, rememberedReason: m && m.reason || '', speedup: gpuNote.rate && gpuNote.cpuRate ? gpuNote.cpuRate / gpuNote.rate : (m && m.v === 'ok' && m.rate && m.cpu ? m.cpu / m.rate : null) });
  }

  /* ---------- state ---------- */
  const st = { manifest: null, kokoro: null, phonon: false, voices: null, styles: new Map(), g2p: null, cloneFiles: null, graphs: null, calib: null, u2: null };
  let bootP = null, speakP = null, cloneP = null, ttsPool = null, vcPool = null, bgPool = null, runGen = 0;
  /* A job id looks like "<scope>:<n>". cancel() stops everything; cancel(scope) stops one lecture's lines only. */
  const scopeGen = new Map(), scopeOf = job => String(job == null ? '' : job).replace(/:\d+$/, '');
  const stamp = job => { const sc = scopeOf(job); return { g: runGen, sc, s: scopeGen.get(sc) || 0 }; };
  const dead = st => st.g !== runGen || (scopeGen.get(st.sc) || 0) !== st.s;
  const voiceLoad = { from: null, seconds: null };
  const voicesReady = from => { if (voiceLoad.from) return; voiceLoad.from = from; voiceLoad.seconds = performance.now() / 1000; };
  const lines = new Map();            // finished or in-flight lines, so the same sentence in the same voice is never voiced twice
  function boot() {
    return bootP || (bootP = (async () => {
      st.manifest = await getJSON('models/manifest.json');
      st.kokoro = await store.get('kokoro:' + st.manifest.kokoro.sha256);
      st.phonon = !!st.manifest.phonon && (await Promise.all(pnNeeded().map(pnHave))).every(Boolean);
      if (st.phonon || st.kokoro) voicesReady('storage');      // either set, already kept in this browser
      const files = {}; let all = true;
      for (const name of Object.keys(st.manifest.clone.files)) { const b = await store.get('clone:' + name); if (b && b.size === st.manifest.clone.files[name].bytes) files[name] = b; else all = false; }
      st.cloneFiles = all ? files : null;
    })().catch(e => { bootP = null; throw e; }));
  }
  async function status() {
    try { await boot(); } catch (e) { return { speakReady: false, cloneReady: false, threads: MAX_TTS, web: true, engineError: e.message }; }
    return { speakReady: st.phonon, classicReady: !!st.kokoro, classicBytes: st.manifest.kokoro.fileBytes || st.manifest.kokoro.bytes, cloneReady: !!st.cloneFiles, threads: MAX_TTS, web: true, speakBytes: pnNeeded().reduce((a, e) => a + (e.fileBytes || e.bytes), 0), cloneBytes: Object.values(st.manifest.clone.files).reduce((a, f) => a + f.bytes, 0), cloneNames: Object.keys(st.manifest.clone.files), cloneUrl: st.manifest.clone.url };
  }

  /* ---------- the fast voices (Kokoro) ---------- */
  let dlRun = null;
  function downloadSpeak() {
    return dlRun || (dlRun = (async () => {
      await boot();
      if (st.kokoro) return;
      dlAbort = new AbortController();
      const total = st.manifest.kokoro.fileBytes; let done = 0;
      emit('models:progress', { done: 0, total });
      const blob = await fetchChunked(st.manifest.kokoro, n => { done += n; emit('models:progress', { done: Math.min(done, total), total }); });
      await store.set('kokoro:' + st.manifest.kokoro.sha256, blob);
      st.kokoro = blob; voicesReady('download');
    })().finally(() => { dlRun = null; dlAbort = null; }));
  }
  function ensureSpeak() {
    return speakP || (speakP = (async () => {
      await boot();
      if (!st.kokoro) throw new Error('needs-model');
      if (!st.g2p) {
        const [gold, silver, oov, voices] = await Promise.all([getJSON('models/g2p/us_gold.json'), getJSON('models/g2p/us_silver.json'), getJSON('models/g2p/oov.json'), getJSON('models/kokoro/voices.json')]);
        st.g2p = window.DSLG2P.create({ gold, silver, oov }); st.voices = voices;
      }
      if (!ttsPool) ttsPool = new Pool(MAX_TTS, async () => { const w = await openWorker(); try { await w.call({ type: 'load', name: 'kokoro', model: st.kokoro }); return w; } catch (e) { w.terminate(); throw e; } });
    })().catch(e => { speakP = null; throw e; }));
  }
  function styleFor(preset, nTokens) {
    const id = st.voices.voices[preset] ? preset : (st.manifest.classicDefault || 'af_heart');
    let table = st.styles.get(id);
    if (!table) { table = halfToFloat(b64str(st.voices.voices[id].b64)); st.styles.set(id, table); }
    const row = Math.min(Math.max(nTokens, 0), st.voices.rows - 1), dim = st.voices.dim;
    return table.slice(row * dim, (row + 1) * dim);
  }
  function toIds(ph) { const v = st.manifest.vocab, out = []; for (const c of ph) { const id = v[c]; if (id !== undefined) out.push(id); } return out; }
  function splitText(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim(); if (!t) return [];
    const sents = []; let last = 0; const re = /[.!?…]+["”')\]]*(?=\s|$)/g; let m;
    while ((m = re.exec(t))) { sents.push(t.slice(last, m.index + m[0].length)); last = m.index + m[0].length; }
    if (last < t.length) sents.push(t.slice(last));
    const out = []; let cur = '';
    const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
    for (const s of sents) {
      if (cur && cur.length + s.length > 230) flush();
      cur += s;
      while (cur.length > 300) { let k = cur.lastIndexOf(', ', 260); if (k < 100) k = cur.lastIndexOf(' ', 260); if (k < 1) k = 260; out.push(cur.slice(0, k + 1).trim()); cur = cur.slice(k + 1); }
    }
    flush();
    return out;
  }
  /* silence off both ends (a little kept); cut = how many samples came off the front */
  function trimInfo(pcm, keep = 0.05) {
    const thr = 0.004, pad = Math.round(SR * keep); let a = 0, z = pcm.length;
    while (a < z && Math.abs(pcm[a]) < thr) a++; while (z > a && Math.abs(pcm[z - 1]) < thr) z--;
    a = Math.max(0, a - pad); z = Math.min(pcm.length, z + pad);
    return { pcm: (a === 0 && z === pcm.length) ? pcm : pcm.slice(a, z), cut: a };
  }
  const trimQuiet = (pcm, keep) => trimInfo(pcm, keep).pcm;
  /* The voice copier (cloned voices) hears at most 10 seconds of speech at a time and drops the rest, so a long sentence
     in a cloned voice used to stop mid-way ("...in every country of"). Longer speech is cut first, at the longest pause
     between two words that leaves a piece of 3 to CLONE_MAX seconds (a full stop or a comma where there is one), or,
     without word timings, at the quietest moment; each piece is converted on its own. */
  const CLONE_MAX = 9;
  function quietAt(pcm, from, to) {                  // the middle of the quietest 30 ms between two sample positions
    const win = Math.round(SR * 0.03), hop = win >> 1; let best = to, low = Infinity;
    for (let i = Math.max(0, from); i + win <= Math.min(pcm.length, to); i += hop) { let e = 0; for (let j = i; j < i + win; j++) e += pcm[j] * pcm[j]; if (e < low) { low = e; best = i + hop; } }
    return best;
  }
  function cloneCuts(pcm, words) {                   // -> [{ at: sample position, gap: seconds of pause there }]
    const total = pcm.length / SR, out = []; let start = 0;
    while (total - start > CLONE_MAX) {
      let best = null;
      if (words) for (let i = 0; i + 1 < words.length; i++) {
        const e = words[i].e, s2 = words[i + 1].s, mid = (e + s2) / 2, gap = Math.max(0, s2 - e);
        if (!(mid > start + 3 && mid <= start + CLONE_MAX)) continue;
        if (!best || gap > best.gap + 1e-3 || (Math.abs(gap - best.gap) <= 1e-3 && mid > best.mid)) best = { mid, gap };
      }
      const at = best ? best.mid : quietAt(pcm, Math.round((start + CLONE_MAX - 2.5) * SR), Math.round((start + CLONE_MAX) * SR)) / SR;
      out.push({ at: Math.round(at * SR), gap: best ? best.gap : 0 }); start = at;
    }
    return out;
  }
  /** phonemes -> { pcm, at }. at[i] = when the sound of phoneme character i starts, in seconds from the start of pcm, and
      at[length] = where the speech ends. It comes from the model's own duration of every sound (600 samples a frame), so
      captions can follow the voice exactly. at is null when the worker can't give durations (an older cached worker). */
  async function kokoroPcm(phonemes, preset, speed, st0, front) {
    const v = st.manifest.vocab, ids = [], owner = new Int32Array(phonemes.length).fill(-1);
    for (let i = 0; i < phonemes.length; i++) { const id = v[phonemes[i]]; if (id !== undefined) { owner[i] = ids.length; ids.push(id); } }
    if (!ids.length) return { pcm: new Float32Array(Math.round(SR * 0.2)), at: null };
    if (ids.length > 500) {            // too long for one pass: split at a space near the middle
      const mid = phonemes.lastIndexOf(' ', Math.floor(phonemes.length / 2)); const k = mid > 0 ? mid : Math.floor(phonemes.length / 2);
      const [a, b] = await Promise.all([kokoroPcm(phonemes.slice(0, k), preset, speed, st0, front), kokoroPcm(phonemes.slice(k), preset, speed, st0, front)]);
      const out = new Float32Array(a.pcm.length + b.pcm.length); out.set(a.pcm); out.set(b.pcm, a.pcm.length);
      let at = null;
      if (a.at && b.at) { at = new Float32Array(phonemes.length + 1); at.set(a.at.subarray(0, k)); const off = a.pcm.length / SR; for (let i = k; i <= phonemes.length; i++) at[i] = b.at[i - k] + off; }
      return { pcm: out, at };
    }
    const padded = new Int32Array(ids.length + 2); padded.set(ids, 1);
    const r = await ttsPool.submit(w => { if (dead(st0)) throw new Error('cancelled'); return w.call({ type: 'tts', ids: padded, style: styleFor(preset, ids.length), speed }); }, front, st0.sc);
    const t = trimInfo(r.pcm);
    let at = null;
    if (r.dur && r.dur.length === padded.length) {
      const start = new Float64Array(padded.length + 1);
      for (let i = 0; i < padded.length; i++) start[i + 1] = start[i] + r.dur[i] * 600;
      const k = r.pcm.length / Math.max(1, start[padded.length]), lenS = t.pcm.length / SR;     // frames x 600 = samples; stretch if not
      const toS = smp => Math.min(lenS, Math.max(0, smp * k - t.cut) / SR);
      at = new Float32Array(phonemes.length + 1);
      let next = padded.length - 1;                                                            // a character with no sound of its own: the next sound's start
      for (let i = phonemes.length - 1; i >= 0; i--) { if (owner[i] >= 0) next = owner[i] + 1; at[i] = toS(start[next]); }
      at[phonemes.length] = toS(start[padded.length - 1]);
    }
    return { pcm: t.pcm, at };
  }
  /** Speak a text. voice: { preset, speed } or { clone: {...}, base, speed, key }. Returns 24 kHz mono samples. */
  async function speak(text, voice, job) {
    if (voice && !voice.clone && /^pn_/.test(voice.preset || '')) return phononSpeak(text, voice, job);
    await ensureSpeak();
    voice = voice || {};
    const cloneV = voice.clone || null; if (cloneV) await ensureClone();
    const st0 = stamp(job), front = job === 'preview';
    const preset = cloneV ? (voice.base || CLONE_BASE) : (voice.preset || st.manifest.classicDefault || 'af_heart');
    const speed = Math.min(1.6, Math.max(0.6, +voice.speed || 1));
    const key = (cloneV ? 'c:' + (voice.key || '') + ':' + preset : 'p:' + preset) + '|' + speed + '|' + String(text);
    const hit = lines.get(key);
    if (hit) { lines.delete(key); lines.set(key, hit); const pcm = await hit; if (dead(st0)) throw new Error('cancelled'); emit('tts:progress', { job, progress: 1 }); return pcm; }
    const run = (async () => {
      const chunks = splitText(text); if (!chunks.length) { const q = new Float32Array(Math.round(SR * 0.3)); q.words = []; return q; }
      let done = 0; const total = chunks.length * (cloneV ? 2 : 1);
      const step = () => emit('tts:progress', { job, progress: ++done / total });
      const pieces = await Promise.all(chunks.map(async c => {
        const ww = st.g2p.words ? st.g2p.words(c) : { ph: st.g2p.phonemize(c), words: [] };
        let { pcm, at } = await kokoroPcm(ww.ph, preset, speed, st0, front); step();
        if (dead(st0)) throw new Error('cancelled');
        if (cloneV) {             // the copied voice keeps the timing of the speech it was made from, piece by piece (cloneCuts)
          const cuts = cloneCuts(pcm, at ? ww.words.map(w => ({ s: at[w.a], e: at[w.b] })) : null), bounds = [0, ...cuts.map(c => c.at), pcm.length];
          const conv = await Promise.all(bounds.slice(1).map((b, i) => vcPool.submit(w => { if (dead(st0)) throw new Error('cancelled'); return w.call({ type: 'convert', audio: pcm.slice(bounds[i], b), voice: cloneV }); }, front, st0.sc, { gpu: true, size: (b - bounds[i]) / SR })));
          if (dead(st0)) throw new Error('cancelled');
          // joined again without the quiet the copier adds around each piece, keeping the pause that was at each cut
          let len = 0;
          const segs = conv.map((r, i) => {
            const t2 = trimInfo(r.pcm), g = { pcm: t2.pcm, cut: t2.cut / SR, k: r.pcm.length / Math.max(1, bounds[i + 1] - bounds[i]), a: bounds[i] / SR, b: bounds[i + 1] / SR, off: len };
            len += t2.pcm.length + (i < cuts.length ? Math.round(Math.min(0.5, Math.max(0, cuts[i].gap - 0.1)) * SR) : 0);
            return g;
          });
          const joined = new Float32Array(len); segs.forEach(g => joined.set(g.pcm, g.off));
          const place = x => { const g = segs.find(q => x < q.b) || segs[segs.length - 1]; return Math.min((g.off + g.pcm.length) / SR, g.off / SR + Math.max(0, (x - g.a) * g.k - g.cut)); };
          if (at) at = at.map(place);
          pcm = joined; step();
        }
        return { pcm, words: at ? ww.words.map(w => ({ w: w.w, s: at[w.a], e: at[w.b] })) : null };
      }));
      if (dead(st0)) throw new Error('cancelled');
      const gap = Math.round(SR * 0.14), len = pieces.reduce((a2, p) => a2 + p.pcm.length, 0) + gap * (pieces.length - 1), out = new Float32Array(len); let o = 0;
      const words = pieces.every(p => p.words) ? [] : null;
      for (const p of pieces) { out.set(p.pcm, o); if (words) p.words.forEach(w => words.push({ w: w.w, s: +(w.s + o / SR).toFixed(3), e: +(w.e + o / SR).toFixed(3) })); o += p.pcm.length + gap; }
      out.words = words;                 // when each spoken word starts and ends (seconds), for captions that follow the voice
      return out;
    })();
    lines.set(key, run); run.catch(() => { if (lines.get(key) === run) lines.delete(key); });
    while (lines.size > 80) lines.delete(lines.keys().next().value);
    return run;
  }
  function cancel(scope) {
    if (scope == null) { runGen++; if (ttsPool) ttsPool.cancelQueued(); if (vcPool) vcPool.cancelQueued(); if (pnPool) pnPool.cancelQueued(); }
    else { const sc = String(scope); scopeGen.set(sc, (scopeGen.get(sc) || 0) + 1); const pred = t => t.tag === sc; if (ttsPool) ttsPool.cancelQueued(pred); if (vcPool) vcPool.cancelQueued(pred); if (pnPool) pnPool.cancelQueued(pred); }
    return Promise.resolve();
  }

  /* ---------- the built-in voices: Phonon 31m (engine/phonon.js) ----------
     Its files (the model, its tokenizer and config, Yuki's and Momo's voices: about 87 MB as stored) load once and are kept in this
     browser; another of its voices loads when someone picks it. Each worker holds the model; a line is spoken one group
     of sentences at a time, spread over the workers, so captions get the exact start of each group. */
  const MAX_PN = Math.max(1, Math.min(mem <= 4 ? 1 : 2, Math.floor(cores / 4)));
  let pnDl = null, pnP = null, pnPool = null, pnSrc = null, pnWasm = null;
  const pnKey = e => 'phonon:' + e.sha256;
  const pnHave = e => store.get(pnKey(e));
  const pnEntry = name => (st.manifest.phonon && st.manifest.phonon.voices[name]) || null;
  const pnNeeded = () => { const m = st.manifest.phonon; return [m.model, m.tokenizer, m.config, pnEntry(m.teacher), pnEntry(m.student)].filter(Boolean); };
  // the worker's code and the WebAssembly build this browser runs: from the app's own files
  const pnText = path => typeof localText === 'function' ? localText(path) : fetch(BASE + path).then(r => { if (!r.ok) throw new Error('The voice files could not load (' + r.status + '). Reload the page.'); return r.text(); });
  const pnBytes = path => typeof localBytes === 'function' ? localBytes(path) : fetch(BASE + path).then(r => { if (!r.ok) throw new Error('The voice files could not load (' + r.status + '). Reload the page.'); return r.arrayBuffer(); }).then(b => new Uint8Array(b));
  function downloadPhonon() {
    return pnDl || (pnDl = (async () => {
      await boot();
      const need = []; for (const e of pnNeeded()) if (!(await pnHave(e))) need.push(e);
      if (need.length) {
        dlAbort = new AbortController();
        const total = need.reduce((a, e) => a + (e.fileBytes || e.bytes), 0); let done = 0;
        emit('models:progress', { done: 0, total });
        for (const e of need) { const blob = await fetchChunked(e, n => { done += n; emit('models:progress', { done: Math.min(done, total), total }); }); await store.set(pnKey(e), blob); }
      }
      st.phonon = true; voicesReady('download');
    })().finally(() => { pnDl = null; dlAbort = null; }));
  }
  /** a voice's file, loading it first if it isn't kept yet (a few hundred kB) */
  async function pnVoice(name) {
    const e = pnEntry(name); if (!e) throw new Error('This voice isn\'t available in this version of the app. Pick another one in the Voice studio.');
    let b = await pnHave(e); if (!b) { b = await fetchChunked(e); await store.set(pnKey(e), b); }
    return b;
  }
  function ensurePhonon() {
    return pnP || (pnP = (async () => {
      await boot();
      if (!st.phonon) throw new Error('needs-model');
      const X = window.DSLPhonon; if (!X) throw new Error('The voice engine files could not load. Reload the page.');
      if (!pnSrc) pnSrc = await pnText(st.manifest.phonon.worker);
      if (!pnWasm) pnWasm = await pnBytes(X.relaxedSimd() ? st.manifest.phonon.wasm.relaxed : st.manifest.phonon.wasm.simd);
      if (!pnPool) pnPool = new Pool(MAX_PN, async () => {
        const m = st.manifest.phonon, blobs = await Promise.all([m.model, m.tokenizer, m.config].map(pnHave));
        if (blobs.some(b => !b)) throw new Error('needs-model');
        const [weights, tokenizer, config] = await Promise.all(blobs.map(b => b.arrayBuffer())), voices = {};
        for (const name of Object.keys(m.voices)) { const b = await pnHave(m.voices[name]); if (b) voices[name] = await b.arrayBuffer(); }
        const w = await X.start({ src: pnSrc, wasm: pnWasm, files: { weights, tokenizer, config }, voices });
        w.voices = new Set(Object.keys(voices));
        return w;
      }, 120000);
    })().catch(e => { pnP = null; throw e; }));
  }
  /** Speak a text in one of the built-in voices. voice: { preset: 'pn_…', speed }. Returns 24 kHz samples, with .words. */
  async function phononSpeak(text, voice, job) {
    await ensurePhonon();
    const X = window.DSLPhonon, name = voice.preset, st0 = stamp(job), front = job === 'preview';
    const speed = Math.min(1.6, Math.max(0.6, +voice.speed || 1));
    const key = 'pn:' + name + '|' + speed + '|' + String(text);
    const hit = lines.get(key);
    if (hit) { lines.delete(key); lines.set(key, hit); const pcm = await hit; if (dead(st0)) throw new Error('cancelled'); emit('tts:progress', { job, progress: 1 }); return pcm; }
    const run = (async () => {
      const vb = await pnVoice(name);
      const chunks = splitText(text); if (!chunks.length) { const q = new Float32Array(Math.round(SR * 0.3)); q.words = []; return q; }
      let done = 0; const step = () => emit('tts:progress', { job, progress: ++done / chunks.length });
      const pieces = await Promise.all(chunks.map(c => pnPool.submit(async w => {
        if (dead(st0)) throw new Error('cancelled');
        if (!w.voices.has(name)) { await w.addVoice(name, await vb.arrayBuffer()); w.voices.add(name); }
        const raw = await w.gen(X.prep(c), name);
        if (dead(st0)) throw new Error('cancelled');
        const pcm = X.stretch(trimQuiet(raw), speed); step();
        return { pcm, words: X.wordTimes(c, pcm, SR) };
      }, front, st0.sc)));
      if (dead(st0)) throw new Error('cancelled');
      const gap = Math.round(SR * 0.14), len = pieces.reduce((a2, p) => a2 + p.pcm.length, 0) + gap * (pieces.length - 1), out = new Float32Array(len); let o = 0;
      const words = [];
      for (const p of pieces) { out.set(p.pcm, o); p.words.forEach(w => words.push({ w: w.w, s: +(w.s + o / SR).toFixed(3), e: +(w.e + o / SR).toFixed(3) })); o += p.pcm.length + gap; }
      out.words = words;
      return out;
    })();
    lines.set(key, run); run.catch(() => { if (lines.get(key) === run) lines.delete(key); });
    while (lines.size > 80) lines.delete(lines.keys().next().value);
    return run;
  }

  /* ---------- cloned voices (Chatterbox Turbo encoder + decoder; files supplied once by the visitor) ---------- */
  function ensureClone() {
    return cloneP || (cloneP = (async () => {
      await boot();
      if (!st.cloneFiles) throw new Error('needs-clone-files');
      if (!st.graphs) {
        const g = await getJSON(st.manifest.clone.graphs);
        st.graphs = { speech_encoder: b64str(g.speech_encoder), conditional_decoder: b64str(g.conditional_decoder) };
        if (g.speech_tokens) st.graphs.speech_tokens = b64str(g.speech_tokens);   // only the part that turns speech into tokens: 100 MB instead of 230 MB
        st.calib = await getJSON(st.manifest.clone.calib);
      }
      // the conversion model is large: while cloned voices are in use, keep at most two speech workers to save memory
      if (!vcPool && ttsPool && ttsPool.max > 2) { ttsPool.max = 2; while (ttsPool.workers.length > 2 && ttsPool.idle.length) { const w = ttsPool.idle.pop(); w.terminate(); ttsPool.workers = ttsPool.workers.filter(x => x !== w); } }
      if (!vcPool) vcPool = new Pool(MAX_VC, async () => {
        const w = await openWorker();
        try {
          // speaking in a cloned voice needs only the speech tokens and the decoder; the full encoder is loaded just while a voice is made
          const enc = st.graphs.speech_tokens && w.v >= 2 ? 'speech_tokens' : 'speech_encoder';
          for (const name of [enc, 'conditional_decoder']) await loadClonePart(w, name);
          w.enc = enc === 'speech_encoder';
          return w;
        } catch (e) { w.terminate(); throw e; }
      }, 120000, async () => {
        // the graphics card: speech tokens and decoder on WebGPU (the runtime keeps a few small steps on the processor)
        const w = await openWorker(true);
        try {
          if (!st.graphs.speech_tokens || w.v < 3) throw new Error('no-webgpu');
          for (const name of ['speech_tokens', 'conditional_decoder']) await loadClonePart(w, name, true);
          w.enc = false;
          return w;
        } catch (e) { w.terminate(); throw e; }
      });
    })().catch(e => { cloneP = null; throw e; }));
  }
  function loadClonePart(w, name, gpu) {
    const file = (name === 'conditional_decoder' ? 'conditional_decoder' : 'speech_encoder') + '_q4.onnx_data';
    return w.call({ type: 'load', name, model: st.graphs[name].slice().buffer, data: st.cloneFiles[file], dataPath: file, gpu: !!gpu });
  }
  /** The full encoder (voice prints) on this worker, for making a voice. */
  async function withEncoder(w) { if (!w.enc) { await loadClonePart(w, 'speech_encoder'); w.enc = true; } return w; }
  /** Let the full encoder go again once a voice is made: it is only needed for that. */
  function dropEncoders() {
    if (!vcPool || !st.graphs || !st.graphs.speech_tokens) return;
    for (const w of vcPool.workers) if (w.enc && !w.dead) { w.enc = false; w.call({ type: 'unload', name: 'speech_encoder' }).catch(() => {}); }
  }
  /** Download the two voice-cloning files from Resemble AI's page on Hugging Face, check them and keep them. */
  async function fetchCloneFiles(onStep) {
    await boot();
    const want = st.manifest.clone.files, url = st.manifest.clone.url, have = {};
    for (const name of Object.keys(want)) { const b = await store.get('clone:' + name); if (b && b.size === want[name].bytes) have[name] = b; }
    const todo = Object.keys(want).filter(n => !have[n]), total = todo.reduce((t, n) => t + want[n].bytes, 0); let before = 0;
    const NO_ROOM = 'Your browser could not store the voice-copy files (they need about 500 MB of free disk space). Free up some space and try again. In a private or incognito window, open the site in a normal window instead.';
    const hex = d => Array.from(d, x => x.toString(16).padStart(2, '0')).join('');
    const readable = async b => { try { await b.slice(b.size - 1).arrayBuffer(); return true; } catch (e) { return false; } };
    const keep = async (key, blob) => {             // into the browser's storage, then use what storage really holds
      try { await store.put(key, blob); } catch (e) { throw new Error(NO_ROOM); }
      const kept = await store.load(key);
      if (!kept || kept.size !== blob.size || !(await readable(kept))) throw new Error(NO_ROOM);
      return kept;
    };
    if (todo.length && !(await store.probe())) throw new Error(NO_ROOM);
    dlAbort = new AbortController();
    try {
      for (const name of todo) {
        const ck = want[name].chunks, parts = 'clonepart:' + name + ':';
        await store.clear(parts);                     // pieces left by a download that was cut off
        try {
          let r;
          try { r = await fetch(url + name, { signal: dlAbort.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); }
          catch (e) { if (e && e.name === 'AbortError') throw new Error('cancelled'); throw new Error('The voice-copy files could not be downloaded. Check your connection, or download them yourself with the links below.'); }
          if (!r.ok || !r.body) throw new Error('The voice-copy files could not be downloaded (' + r.status + '). Try again, or download them yourself with the links below.');
          // The file arrives in pieces of the manifest's size. Each piece is checked against its own fingerprint as soon as it
          // is complete and goes straight into the browser's storage: browsers hold only a few hundred MB of file data in
          // memory, and file data past that limit comes back unreadable, so the download is never gathered up in memory.
          const reader = r.body.getReader(), cur = new Uint8Array(ck.size), pieces = []; let got = 0, fill = 0;
          const seal = async n => {
            const i = pieces.length, part = cur.subarray(0, n);
            if (hex(new Uint8Array(await crypto.subtle.digest('SHA-256', part))) !== ck.sha256[i]) throw new Error(name + ' is not the expected file (its fingerprint is different). Try again later.');
            pieces.push(await keep(parts + i, new Blob([part]))); fill = 0;
          };
          for (;;) {
            const { done, value } = await reader.read(); if (done) break;
            let off = 0;
            while (off < value.length) { const n = Math.min(value.length - off, ck.size - fill); cur.set(value.subarray(off, off + n), fill); fill += n; off += n; if (fill === ck.size) await seal(fill); }
            got += value.length; onStep && onStep({ name, done: before + got, total });
            if (got > want[name].bytes) throw new Error(name + ' is larger than expected. Try again later.');
          }
          if (fill) await seal(fill);
          if (got !== want[name].bytes || pieces.length !== ck.sha256.length) throw new Error(name + ' did not download completely. Try again.');
          // the pieces are joined inside the browser's storage (disk to disk), and the joined file is what gets used
          const kept = await keep('clone:' + name, new Blob(pieces, { type: 'application/octet-stream' }));
          memStore.set('clone:' + name, kept); have[name] = kept; before += want[name].bytes;
        } finally { await store.clear(parts); }
      }
    } finally { dlAbort = null; }
    st.cloneFiles = have; cloneP = null;
    return [];
  }
  /** Check and keep the two voice-cloning files the visitor downloaded. Returns the names still missing. */
  async function addCloneFiles(fileList, onStep) {
    await boot();
    const want = st.manifest.clone.files, have = {};
    for (const name of Object.keys(want)) { const b = await store.get('clone:' + name); if (b && b.size === want[name].bytes) have[name] = b; }
    for (const f of Array.from(fileList || [])) {
      const name = Object.keys(want).find(n => want[n].bytes === f.size && !have[n]);
      if (!name) continue;
      onStep && onStep('Checking ' + name + '…');
      if ((await sha256(f)) !== want[name].sha256) throw new Error('"' + f.name + '" is not the expected file (its fingerprint is different). Download it again from the link.');
      const blob = f.slice(0, f.size, 'application/octet-stream');
      await store.set('clone:' + name, blob); have[name] = blob;
    }
    const missing = Object.keys(want).filter(n => !have[n]);
    st.cloneFiles = missing.length ? null : have;
    if (!missing.length) cloneP = null;
    return missing;
  }
  function speechWindows(a, win = 10, hop = 5) {
    const fr = Math.round(0.02 * SR), n = Math.floor(a.length / fr), e = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let k = i * fr; k < (i + 1) * fr; k++) s += a[k] * a[k]; e[i] = Math.sqrt(s / fr); }
    const sorted = Float32Array.from(e).sort(), p95 = sorted[Math.floor(n * 0.95)] || 0, thr = Math.max(0.02 * p95, 1e-4) * 3;
    const pre = new Uint32Array(n + 1); for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + (e[i] > thr ? 1 : 0);
    const W = Math.round(win / 0.02), H = Math.round(hop / 0.02), out = [];
    if (n <= W) return n ? [{ s: 0, e: a.length, vr: pre[n] / n, speech: pre[n] * 0.02 }] : [];
    for (let s = 0; s + W <= n; s += H) out.push({ s: s * fr, e: (s + W) * fr, vr: (pre[s + W] - pre[s]) / W, speech: (pre[s + W] - pre[s]) * 0.02 });
    return out;
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const unit = a => { const n = Math.sqrt(dot(a, a)) || 1, o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] / n; return o; };
  /** Build a cloned voice from any amount of audio (a few seconds up to many minutes).
      It listens to all of it, finds the stretch that best represents the speaker, then tests
      combinations and keeps the one whose result sounds closest to the real voice. */
  async function makeVoice(clips, onProgress) {
    try { return await makeVoiceNow(clips, onProgress); } finally { dropEncoders(); }
  }
  async function makeVoiceNow(clips, onProgress) {
    await ensureSpeak(); await ensureClone();
    const gen = ++runGen; if (ttsPool) ttsPool.cancelQueued(); vcPool.cancelQueued();
    const say = (p, text) => onProgress && onProgress({ progress: p, text });
    let cands = [], seconds = 0, speech = 0;
    for (const raw of clips) {
      if (!raw || raw.length < SR) continue;
      let peak = 0; for (let i = 0; i < raw.length; i++) { const v = Math.abs(raw[i]); if (v > peak) peak = v; }
      if (peak < 1e-4) continue;
      const k = 0.9 / peak; seconds += raw.length / SR;
      const ws = speechWindows(raw);
      for (const w of ws) { speech = Math.max(speech, w.speech); if (w.vr >= 0.45 || ws.length === 1) { const a = new Float32Array(w.e - w.s); for (let i = 0; i < a.length; i++) a[i] = raw[w.s + i] * k; cands.push({ audio: a, vr: w.vr, speech: w.speech }); } }
    }
    if (!cands.length || Math.max(...cands.map(c => c.speech)) < 2.5) throw new Error('There isn\'t enough clear speech in these files. Add a recording where one person talks for at least 5 seconds.');
    const MAXW = 8;               // enough stretches to know the voice; more only take longer (tested on 7 speakers)
    if (cands.length > MAXW) { const pick = []; for (let i = 0; i < MAXW; i++) pick.push(cands[Math.round(i * (cands.length - 1) / (MAXW - 1))]); cands = pick; }
    let done = 0;
    say(0.02, 'Listening to ' + (seconds >= 90 ? Math.round(seconds / 60) + ' minutes' : Math.round(seconds) + ' seconds') + ' of audio…');
    const enc = await Promise.all(cands.map(c => vcPool.submit(async w => { if (gen !== runGen) throw new Error('cancelled'); await withEncoder(w); return w.call({ type: 'encode', audio: c.audio }); }).then(r => { say(0.02 + 0.96 * (++done / cands.length), 'Listening… ' + done + ' of ' + cands.length + ' parts'); return r.voice; })));
    if (gen !== runGen) throw new Error('cancelled');
    const X = enc.map(v => unit(v.spk)), dim = X[0].length;
    const mean = idx => { const c = new Float32Array(dim); idx.forEach(i => { for (let k = 0; k < dim; k++) c[k] += X[i][k]; }); return unit(c); };
    let cen = mean(X.map((_, i) => i));
    let sims = X.map(x => dot(x, cen)); const cut = Float32Array.from(sims).sort()[Math.floor(sims.length * 0.25)];
    cen = mean(X.map((_, i) => i).filter(i => sims[i] >= cut)); sims = X.map(x => dot(x, cen));
    const order = sims.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    // The most typical stretch is the voice sample, and the voice print is the average over all the stretches (scaled like
    // the sample's own): in tests on 7 speakers this matched the real voice more closely than the sample's own print, and
    // test-decoding candidates first made no difference, so it is skipped.
    const best = order[0], match = sims[best], v = enc[best];
    let n2 = 0; for (let k = 0; k < dim; k++) n2 += v.spk[k] * v.spk[k];
    const size = Math.sqrt(n2), spk = new Float32Array(dim); for (let k = 0; k < dim; k++) spk[k] = cen[k] * size;
    if (gen !== runGen) throw new Error('cancelled');
    say(1, 'Done.');
    return { clone: { ptok: v.ptok, spk, feat: v.feat, featDims: v.featDims }, base: CLONE_BASE, match, parts: cands.length, seconds };
  }

  /* ---------- picture cut-out ---------- */
  async function matte(input) {
    await boot();
    if (!st.u2) {
      const key = 'u2netp:' + st.manifest.u2netp.sha256;
      st.u2 = await store.get(key);
      if (!st.u2) { st.u2 = await fetchChunked(st.manifest.u2netp); await store.set(key, st.u2); }
    }
    if (!bgPool) bgPool = new Pool(1, async () => { const w = await openWorker(); try { await w.call({ type: 'load', name: 'u2netp', model: st.u2 }); return w; } catch (e) { w.terminate(); throw e; } });
    const r = await bgPool.submit(w => w.call({ type: 'matte', input }));
    return r.matte;
  }
  /** Remove the background of a picture. data: ImageData. Returns { how, removed } and edits data in place. */
  async function cutout(data) {
    const C = window.DSLCutout, { width: w, height: h } = data, px = data.data;
    const info = C.analyze(px, w, h);
    if (info.mode === 'alpha') return { how: 'already', removed: 0 };
    let res = null, how = 'plain';
    const plan = info.mode !== 'complex' && C.keyPlan ? C.keyPlan(px, w, h, info) : null;
    if (plan) {
      // Areas in the background's colour that the character closes in (between an arm and the body) are background if they
      // can only be that (a colour screen, a patch of checkerboard). For the rest (it could be a white shirt on a white
      // background) the cut-out model gives a second opinion; without one they stay.
      let take = plan.pockets.filter(k => k.sure); const ask = plan.pockets.filter(k => !k.sure);
      if (ask.length) {
        try { const m = C.matteToAlpha(px, w, h, await matte(C.matteInput(px, w, h))); take = take.concat(ask.filter(k => C.meanAlpha(m.alpha, k.pixels) < 96)); }
        catch (e) { /* no second opinion: they stay */ }
      }
      res = plan.apply(take);
    } else if (info.mode !== 'complex' && !C.keyPlan) res = C.keyOut(px, w, h, info);   // an older copy of the cut-out file from the browser's cache
    if (!res) { res = C.matteToAlpha(px, w, h, await matte(C.matteInput(px, w, h))); how = 'model'; }
    if (res.removed < 0.03 || res.removed > 0.985) return { how: 'none', removed: res.removed };
    C.applyAlpha(px, res.alpha);
    return { how, removed: res.removed };
  }

  /* ---------- scripts ----------
     Chrome's own on-device AI (the Prompt API, with Google's Gemini Nano model inside Chrome) writes the script when the
     viewer has set it up and the text is in a language it supports. Otherwise, or if it doesn't finish properly, the
     built-in writer (engine/writer.js) does. Neither sends anything anywhere. */
  let llmAbort = null;
  const cap = () => Promise.resolve(null);
  const tick = () => new Promise(r => setTimeout(r, 0));
  const AI_LANGS = ['en', 'es', 'ja', 'de', 'fr'];
  const LM = () => { try { return self.LanguageModel && typeof self.LanguageModel.availability === 'function' ? self.LanguageModel : null; } catch (e) { return null; } };
  const aiShape = lang => ({ expectedInputs: [{ type: 'text', languages: [lang] }], expectedOutputs: [{ type: 'text', languages: [lang] }] });
  /** 'available', 'downloadable', 'downloading' or 'unavailable' */
  async function aiState(lang) {
    const lm = LM(); if (!lm) return 'unavailable';
    try { return String(await lm.availability(aiShape(lang || 'en'))); } catch (e) { return 'unavailable'; }
  }
  /** Chrome downloads its model the first time it is used; that has to start from a click. */
  async function aiSetup(onProgress) {
    const lm = LM(); if (!lm) throw new Error('This browser has no built-in AI.');
    const s = await lm.create(Object.assign(aiShape('en'), { monitor(m) { m.addEventListener('downloadprogress', e => { try { onProgress && onProgress(e.loaded); } catch (er) { /* display only */ } }); } }));
    try { s.destroy(); } catch (e) { /* already gone */ }
    return aiState('en');
  }
  /* a quick look at the AI's answer: real JSON with enough scenes that each have narration */
  function scriptLooksRight(text) {
    try {
      const t = String(text), o = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
      return !o.refusal && Array.isArray(o.scenes) && o.scenes.filter(x => x && typeof x.narration === 'string' && x.narration.trim().length > 8).length >= 4;
    } catch (e) { return false; }
  }
  async function aiWrite(cfg, prompt, job, signal) {
    const lm = LM(), session = await lm.create(Object.assign(aiShape(cfg.lang), { signal }));
    try {
      const run = async withSchema => {
        const opt = { signal }; if (withSchema && cfg.schema) opt.responseConstraint = cfg.schema;
        const reader = session.promptStreaming(prompt, opt).getReader();
        let text = '', last = Date.now();
        const stall = setInterval(() => { if (Date.now() - last > 45000) reader.cancel().catch(() => {}); }, 5000);   // stuck: give up
        try {
          for (;;) {
            const { done, value } = await reader.read(); if (done) break;
            last = Date.now(); const v = String(value);
            text = text && v.startsWith(text) ? v : text + v;          // older Chrome versions send the whole text each time
            emit('llm:delta', { job, text });
          }
        } finally { clearInterval(stall); }
        return text;
      };
      try { return await run(true); }
      catch (e) { if (signal.aborted) throw e; if (e && /NotSupported|TypeError|SyntaxError/.test(e.name || '')) return await run(false); throw e; }
    } finally { try { session.destroy(); } catch (e) { /* already gone */ } }
  }
  let lastWriter = 'built-in', aiwNote = '';
  const PR = () => self.DSLAiPrompt;
  // a long pasted text is fitted to what each writer can read: every section of it, not just the start (a summary); a
  // whole-text video is never shortened, only cut into pieces
  const fitted = (src, who) => PR() ? PR().fit(src, PR().BUDGET[who]) : String(src || '').slice(0, 15000);
  const isWhole = cfg => !!(cfg.opts && (cfg.opts.len === 'whole' || cfg.opts.len === 'series'));
  const wholeSource = src => PR() && PR().wholeText ? PR().wholeText(src) : String(src || '');
  const headOf = (lec, lang) => '{"title":' + JSON.stringify(lec.title || '') + ',"language":' + JSON.stringify(lang) + ',"scenes":[' + lec.scenes.map(x => JSON.stringify(x)).join(',');
  // the scenes so far, for the voices to start on: a piece of a whole-text video comes after the pieces before it
  const showScenes = (cfg, lec, job) => {
    const w = cfg.opts && cfg.opts.whole, pre = cfg.prefix || [];
    const mine = w ? lec.scenes.filter(x => !((w.i > 0 && (x.type === 'hook' || x.type === 'loop')) || (w.i + 1 < w.n && x.type === 'question'))) : lec.scenes;
    emit('llm:delta', { job, text: headOf({ title: lec.title, scenes: pre.concat(mine) }, cfg.lang) });
  };
  const sleepFor = (ms, signal) => new Promise((res, rej) => { const t = setTimeout(res, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('Cancelled.')); }, { once: true }); });
  /* what an AI writer left out (a title, quiz questions, a follow-up) comes from the built-in writer */
  function complete(lec, cfg) {
    const mcq = lec.quiz.filter(q => q.kind === 'mcq').slice(0, 2), recall = lec.quiz.filter(q => q.kind === 'recall').slice(0, 1);
    if (!lec.title || mcq.length < 2 || !recall.length || !lec.deeper) {
      const b = self.DSLWriter.write(isWhole(cfg) ? wholeSource(cfg.source) : fitted(cfg.source, 'builtin'), noExplain(cfg.opts));
      if (!lec.title) lec.title = b.title;
      for (const q of b.quiz) { if (q.kind === 'mcq' && mcq.length < 2) mcq.push(q); else if (q.kind === 'recall' && !recall.length) recall.push(q); }
      if (!lec.deeper) lec.deeper = b.deeper || null;
    }
    lec.quiz = mcq.concat(recall); lec.language = cfg.lang;
    // the closing question to the viewer is left open on purpose (the quiz answers it): the video says so, so it doesn't
    // just stop on a question (test students heard that as a question nobody answers)
    const q = lec.scenes.length && lec.scenes[lec.scenes.length - 1], sv = cfg.lang === 'sv';
    const tail = sv ? 'Fundera på det och kolla ditt svar i quizet.' : 'Think about it, then check your answer in the quiz.';
    if (q && q.type === 'question' && mcq.length) {
      const ls = Array.isArray(q.lines) ? q.lines : null, last = ls && ls.length ? ls[ls.length - 1] : null;
      if (last && /\?\s*$/.test(last.text) && last.who === 't') { ls.push({ who: 't', text: tail }); q.narration = ls.map(l => l.text).join(' '); }
      else if (!ls && /\?\s*$/.test(String(q.narration || ''))) q.narration = String(q.narration).trim() + ' ' + tail;
    }
    return lec;
  }
  // a piece of a whole-text video can be short (two scenes); a whole script needs five
  const enough = (P, lec, cfg) => P.usable(lec, cfg.piece ? 2 : 5);
  /* an answer that ran out at the writer's length limit stops in the middle of a sentence ("...to find the one net"): its
     last line goes back to its last whole sentence, and in a whole-text video the safety net then reads the rest of the
     text as written (engine/aiprompt.js dropUnfinished) */
  const finished = (P, r, lang, duo) => { const lec = P.parse(r.text, true, lang, duo); return r.finish === 'length' && P.dropUnfinished ? P.dropUnfinished(lec) : lec; };
  // the Wikipedia articles an AI writer had as its reference (engine/explain.js), credited in the video
  const credited = (lec, opts) => { const x = Array.isArray(opts && opts.explain) ? opts.explain : []; if (x.length) lec.wiki = x.map(it => ({ page: it.page, site: it.site })); return lec; };
  const noExplain = o => Object.assign({}, o || {}, { explain: null });
  /* The on-device AI writer (engine/aiwriter.js, engine/ai-worker.js): an open model on the viewer's graphics card. It
     answers in a simple line format (engine/aiprompt.js); every finished scene is handed over at once, so the voices
     start while it is still writing. */
  async function aiwRun(cfg, job, signal) {
    const P = PR(), W = self.DSLAiWriter, opts = Object.assign({}, cfg.opts || {}, { lang: cfg.lang, writer: 'local' });
    let shown = -1;
    const r = await W.write(cfg.aiw || 'std', P.messages(cfg.source, opts), text => {
      const lec = P.parse(text, false, cfg.lang, opts.duo);
      if (lec.scenes.length !== shown) { shown = lec.scenes.length; showScenes(cfg, lec, job); }
    }, m => emit('llm:status', { job, text: cfg.piece ? cfg.piece + ' ' + m : m }), signal);
    const lec = finished(P, r, cfg.lang, opts.duo);
    if (!enough(P, lec, cfg)) throw new Error('The AI writer\'s script came out too short.');
    if (!cfg.piece) complete(lec, cfg); lec.writer = 'ai'; credited(lec, opts);
    lec.stats = { tokens: r.tokens, seconds: Math.round(r.seconds) };
    return lec;
  }
  /* The Groq writer (engine/groqwriter.js): big open models on Groq's servers, either with the viewer's own free key
     (via 'key') or through the app's own script server, which keeps the app owner's key, so nobody needs one (via
     'server'). Same line format and parser as the on-device writer. Groq's free plan (8,000 tokens a minute per model)
     is handled here: a text that is still too long is shortened further; a busy minute is waited out (up to a minute,
     counting down), or through the server the other model writes instead; a model whose day is used up, or that is
     gone, is swapped for the other one (and skipped until it is back); a hiccup is tried once more. A piece of a
     whole-text video is never shortened: when it is too long, the next writer takes over. */
  const dayOut = new Map();                              // 'via:model' -> until when its day is used up (or it is gone)
  const isOut = (via, m) => { const k = via + ':' + m, t = dayOut.get(k); if (t && t <= Date.now()) dayOut.delete(k); return !!(t && t > Date.now()); };
  async function countdown(secs, job, signal, note, via) {
    for (let left = Math.ceil(secs); left > 0; left--) {
      emit('llm:status', { job, text: (note ? note + ' ' : '') + (via === 'server' ? 'The online AI writer is busy this minute. Trying again in ' : 'Groq\'s free plan allows only so much a minute. Trying again in ') + left + ' s…' });
      await sleepFor(1000, signal);
    }
  }
  /** can the app's script server write now? (set up, reachable, and today's allowance not used up) */
  async function serverOn(signal) {
    const G = self.DSLGroq;
    if (!G || !G.hasServer || !G.hasServer() || G.serverBlocked()) return false;
    let inf = null; try { inf = await G.serverInfo({ signal }); } catch (e) { inf = null; }
    return !!(inf && inf.ready && !G.serverBlocked());
  }
  async function groqRun(cfg, job, signal, via) {
    via = via === 'server' ? 'server' : 'key';
    const P = PR(), G = self.DSLGroq, sv = via === 'server';
    let ids = G.MODELS.map(m => m.id);
    if (sv) { let inf = null; try { inf = await G.serverInfo({ signal }); } catch (e) { inf = null; } if (inf && inf.models.length) ids = inf.models; }
    const models = [!sv && ids.includes(cfg.groqModel) ? cfg.groqModel : ids[0]].concat(ids).filter((m, i, a) => a.indexOf(m) === i);
    const other = from => { for (let k = 1; k < models.length; k++) { const j = (from + k) % models.length; if (!isOut(via, models[j])) return j; } return -1; };
    let mi = models.findIndex(m => !isOut(via, m));
    if (mi < 0) throw new G.GroqError('rate', (sv ? 'The online AI writer\'s' : 'Groq\'s') + ' free daily limit is used up for now.', { daily: true, server: sv });
    let budget = P.BUDGET.groq, shrunk = false, waited = false, retried = false, swapped = false, effort = '';
    for (;;) {
      const model = models[mi], opts = Object.assign({}, cfg.opts || {}, { lang: cfg.lang, writer: 'groq', budget });
      emit('llm:status', { job, text: (cfg.piece ? cfg.piece + ' ' : '') + (sv ? 'Writing with the online AI writer (' : 'Writing with Groq (') + G.modelName(model) + ')…' });
      let shown = -1;
      try {
        const r = await G.write(P.messages(cfg.source, opts), { via: sv ? 'server' : undefined, model, signal, effort, onText: text => {
          const lec = P.parse(text, false, cfg.lang, opts.duo);
          if (lec.scenes.length !== shown) { shown = lec.scenes.length; showScenes(cfg, lec, job); }
        } });
        const lec = finished(P, r, cfg.lang, opts.duo);
        if (!enough(P, lec, cfg) && r.finish === 'length' && !effort) { effort = 'low'; continue; }   // careful reasoning used up the room: once more, quicker
        if (!enough(P, lec, cfg)) throw new Error((sv ? 'The online AI writer' : 'Groq') + '\'s script came out too short.');
        if (!cfg.piece) complete(lec, cfg); lec.writer = sv ? 'server' : 'groq'; credited(lec, opts);
        lec.stats = { tokens: r.tokens, seconds: Math.round(r.seconds), model: r.model };
        return lec;
      } catch (e) {
        if (signal.aborted || (e && e.code === 'cancelled')) throw new Error('Cancelled.');
        const c = e && e.code;
        if (c === 'big' && !shrunk && !cfg.piece) {             // still too long for one minute's allowance: shorten the text to fit
          shrunk = true;
          budget = Math.max(2500, Math.floor(budget * (e.limit && e.requested ? Math.max(0.3, Math.min(0.85, (e.limit - 4700) / Math.max(1, e.requested - 4400))) : 0.55)));
          continue;
        }
        if ((c === 'rate' && e.daily) || c === 'model') {          // this model is done for the day, or gone: the other one
          dayOut.set(via + ':' + model, Date.now() + (c === 'model' ? 86400 : Math.max(60, Math.min(86400, e.retryAfter || 3600))) * 1000);
          const j = other(mi); if (j >= 0) { mi = j; continue; }
          throw e;
        }
        if (c === 'rate' && sv && !swapped) { const j = other(mi); if (j >= 0) { swapped = true; mi = j; continue; } }
        if (c === 'rate' && !waited && e.retryAfter <= 65) { waited = true; await countdown(e.retryAfter, job, signal, cfg.piece, via); continue; }
        if ((c === 'server' || c === 'stall' || c === 'net') && !retried) { retried = true; await sleepFor(2000, signal); continue; }
        throw e;
      }
    }
  }
  const sentence = e => { let m = String((e && e.message) || e || '').trim().slice(0, 240); if (m && !/[.!?)]$/.test(m)) m += '.'; return m; };
  /* OpenRouter (engine/openrouter.js): the viewer signed in with their own free account; OpenRouter's free models write.
     Free models come and go: when none of the chosen ones answers, the list is read again once. */
  let orModel = '';
  async function orRun(cfg, job, signal) {
    const P = PR(), O = self.DSLOpenRouter, opts = Object.assign({}, cfg.opts || {}, { lang: cfg.lang, writer: 'openrouter', budget: P.BUDGET.openrouter });
    let shown = -1, fresh = false;
    for (;;) {
      emit('llm:status', { job, text: (cfg.piece ? cfg.piece + ' ' : '') + 'Writing with OpenRouter\'s free AI models…' });
      try {
        const r = await O.write(P.messages(cfg.source, opts), { signal, models: fresh ? await O.freeModels(true) : undefined, onText: text => {
          const lec = P.parse(text, false, cfg.lang, opts.duo);
          if (lec.scenes.length !== shown) { shown = lec.scenes.length; showScenes(cfg, lec, job); }
        } });
        const lec = finished(P, r, cfg.lang, opts.duo);
        if (!enough(P, lec, cfg)) throw new Error('OpenRouter\'s script came out too short.');
        orModel = O.modelName(r.model);
        lec.writer = 'openrouter'; credited(lec, opts);
        return cfg.piece ? lec : complete(lec, cfg);
      } catch (e) {
        if (e && e.code === 'model' && !fresh) { fresh = true; continue; }
        throw e;
      }
    }
  }
  /* A whole-text video: the text is cut into pieces each writer can take (engine/aiprompt.js), and the pieces are written
     one after another, each told where it sits in the video and how the piece before ended. When a writer fails, the
     next one takes over the rest of the text, and the built-in writer covers anything no AI writer could. The pieces are
     joined into one script. */
  const PIECE = { openrouter: 5000, groq: 3600, server: 3600, ai: 2400 };
  async function wholeRun(cfg, job, signal, writers, why) {
    const P = PR();
    let rest = wholeSource(cfg.source), wi = 0, prevEnd = '', filled = 0;
    const parts = [], titles = [], stats = { tokens: 0, seconds: 0 };
    while (rest.trim() && wi < writers.length) {
      const w = writers[wi], pieces = P.chunks(rest, PIECE[w.id]), n = parts.length + pieces.length, i = parts.length;
      const tl = titles.concat(pieces.map(p => p.title));
      const pcfg = Object.assign({}, cfg, { source: pieces[0].text, piece: 'Section ' + (i + 1) + ' of ' + n + ':', prefix: P.merge(parts).scenes,
        opts: Object.assign({}, cfg.opts || {}, { whole: { i, n, titles: tl, prevEnd } }) });
      emit('llm:status', { job, text: 'Writing section ' + (i + 1) + ' of ' + n + ' of the script with ' + w.name + '…', frac: i / n });
      try {
        const lec = await w.run(pcfg, job, signal);
        // the safety net: sentences the writer left out are read as they are, by the built-in writer, where they belong
        const gp = P.gaps && P.gaps(pieces[0].text, lec);
        if (gp && gp.missed) {
          for (const r of gp.runs.slice().reverse()) {
            let add = [];
            try { add = self.DSLWriter.write((r.head ? '## ' + r.head + '\n\n' : '') + r.text, Object.assign(noExplain(cfg.opts), { whole: true, len: 'whole' })).scenes.filter(x => x.type === 'concept' || x.type === 'example'); } catch (e) { add = []; }
            lec.scenes.splice(r.after + 1, 0, ...add);
          }
          filled += gp.missed;
        }
        parts.push(lec); titles.push(pieces[0].title);
        if (lec.stats) { stats.tokens += lec.stats.tokens || 0; stats.seconds += lec.stats.seconds || 0; if (lec.stats.model) stats.model = lec.stats.model; }
        const last = lec.scenes[lec.scenes.length - 1]; prevEnd = last ? last.narration.slice(-240) : '';
        rest = pieces.slice(1).map(p => p.text).join('\n\n');
      } catch (e) {
        if (signal.aborted || /^Cancelled/.test(String(e && e.message))) throw new Error('Cancelled.');
        why.push(sentence(e)); wi++;
      }
    }
    if (rest.trim()) {                                                   // nothing could write the rest: the built-in writer reads it
      const b = self.DSLWriter.write(rest, Object.assign({}, cfg.opts || {}, { whole: true }));
      if (parts.length) b.scenes = b.scenes.filter(x => x.type !== 'hook');
      b.writer = 'built-in'; parts.push(b);
    }
    const lec = P.merge(parts);
    const wk = new Map(); parts.forEach(x => (x.wiki || []).forEach(w => wk.set(w.site + ':' + w.page, w))); if (wk.size) lec.wiki = [...wk.values()];
    complete(lec, cfg);
    if (stats.tokens) lec.stats = stats;
    lec.byWriter = parts.map(x => x.writer);                             // who wrote each part (not kept with the video)
    lec.filled = filled;
    return lec;
  }
  async function generate(cfg, prompt, images, job) {
    if (!self.DSLWriter) throw new Error('The script writer could not load. Reload the page.');
    llmAbort = new AbortController(); const signal = llmAbort.signal;
    cfg = cfg || {};
    cfg.lang = self.DSLWriter.detect ? self.DSLWriter.detect(cfg.source || '') : 'en';
    aiwNote = '';
    const why = [];
    const by = (who, name) => { lastWriter = who; aiwNote = why.length ? why.join(' ') + ' ' + name + ' wrote this one instead.' : name + ' wrote this one.'; };
    // 'offline': only the writers on this computer (nothing pasted leaves it); 'builtin': only the built-in writer
    const online = cfg.writer !== 'builtin' && cfg.writer !== 'offline';
    if (isWhole(cfg) && cfg.writer !== 'builtin' && self.DSLAiPrompt && self.DSLAiPrompt.chunks && cfg.source) {
      // the AI writers that are set up, best first
      const ws = [];
      if (online && self.DSLOpenRouter && self.DSLOpenRouter.hasKey()) ws.push({ id: 'openrouter', name: 'OpenRouter', run: orRun });
      if (online && self.DSLGroq && self.DSLGroq.hasKey()) ws.push({ id: 'groq', name: 'Groq', run: (c, j, s) => groqRun(c, j, s, 'key') });
      if (online && await serverOn(signal)) ws.push({ id: 'server', name: 'the online AI writer', run: (c, j, s) => groqRun(c, j, s, 'server') });
      if (self.DSLAiWriter) { let st = null; try { st = await self.DSLAiWriter.status(cfg.aiw || 'std'); } catch (e) { st = null; } if (st && st.state === 'ready') ws.push({ id: 'ai', name: 'the AI writer on this computer', run: aiwRun }); }
      if (ws.length) {
        const lec = await wholeRun(cfg, job, signal, ws, why);
        const names = { openrouter: 'OpenRouter', groq: 'Groq', server: 'The online AI writer (Groq)', ai: 'The AI writer on this computer', 'built-in': 'The built-in writer' };
        const used = lec.byWriter || [], filled = lec.filled || 0; delete lec.byWriter; delete lec.filled;
        lastWriter = lec.writer || 'built-in';
        aiwNote = !why.length ? (used.length > 1 && new Set(used).size > 1 ? used.filter((x, i) => used.indexOf(x) === i).map(x => names[x] || 'The built-in writer').join(' and ') + ' wrote this one.' : (names[lastWriter] || 'The built-in writer') + ' wrote this one.') : why.join(' ') + (used.length > 1 && new Set(used).size > 1 ? ' ' + (names[used[used.length - 1]] || 'The built-in writer') + ' wrote the rest.' : ' ' + (names[lastWriter] || 'The built-in writer') + ' wrote this one instead.');
        if (filled) aiwNote = (aiwNote ? aiwNote + ' ' : '') + filled + (filled === 1 ? ' sentence' : ' sentences') + ' the AI left out ' + (filled === 1 ? 'is' : 'are') + ' read as written, so nothing is skipped.';
        emit('llm:delta', { job, text: JSON.stringify(lec) });
        return JSON.stringify(lec);
      }
    }
    if (online && !isWhole(cfg) && self.DSLOpenRouter && self.DSLOpenRouter.hasKey() && self.DSLAiPrompt && cfg.source) {
      try { const lec = await orRun(cfg, job, signal); by('openrouter', 'OpenRouter'); return JSON.stringify(lec); }
      catch (e) { if (signal.aborted) throw new Error('Cancelled.'); why.push(sentence(e)); }
    }
    if (online && !isWhole(cfg) && self.DSLGroq && self.DSLGroq.hasKey() && self.DSLAiPrompt && cfg.source) {
      try { const lec = await groqRun(cfg, job, signal, 'key'); by('groq', 'Groq'); return JSON.stringify(lec); }
      catch (e) { if (signal.aborted) throw new Error('Cancelled.'); why.push(sentence(e)); }
    }
    if (online && !isWhole(cfg) && self.DSLAiPrompt && cfg.source && await serverOn(signal)) {
      try { const lec = await groqRun(cfg, job, signal, 'server'); by('server', 'The online AI writer (Groq)'); return JSON.stringify(lec); }
      catch (e) { if (signal.aborted) throw new Error('Cancelled.'); why.push(sentence(e)); }
    }
    if (cfg.writer !== 'builtin' && !isWhole(cfg) && self.DSLAiWriter && self.DSLAiPrompt && cfg.source) {
      let st = null; try { st = await self.DSLAiWriter.status(cfg.aiw || 'std'); } catch (e) { st = null; }
      if (st && st.state === 'ready') {
        try { const lec = await aiwRun(cfg, job, signal); by('ai', 'The AI writer on this computer'); return JSON.stringify(lec); }
        catch (e) { if (signal.aborted) throw new Error('Cancelled.'); why.push(sentence(e)); }
      }
    }
    // Chrome's built-in AI reads only a little at a time: for a whole-text video, only a short text
    if (cfg.writer !== 'builtin' && prompt && AI_LANGS.includes(cfg.lang) && !(isWhole(cfg) && wholeSource(cfg.source).length > 2500) && (await aiState(cfg.lang)) === 'available') {
      try {
        const text = await aiWrite(cfg, prompt, job, signal);
        if (scriptLooksRight(text)) { by('chrome', 'Chrome\'s built-in AI'); return text; }
      } catch (e) { if (signal.aborted) throw new Error('Cancelled.'); }
    }
    by('built-in', 'The built-in writer');
    await tick();
    const lec = self.DSLWriter.write(isWhole(cfg) ? wholeSource(cfg.source) : fitted(cfg.source, 'builtin'), cfg.opts || {});
    // hand the script over scene by scene, so the voices start on the first scenes straight away
    let text = '{"title":' + JSON.stringify(lec.title) + ',"language":' + JSON.stringify(lec.language) + ',"scenes":[';
    for (let i = 0; i < lec.scenes.length; i++) {
      if (signal.aborted) throw new Error('Cancelled.');
      text += (i ? ',' : '') + JSON.stringify(lec.scenes[i]);
      emit('llm:delta', { job, text });
      if (i % 8 === 7 || i < 8) await tick();
    }
    text = JSON.stringify(lec); emit('llm:delta', { job, text });
    return text;
  }
  async function saveFile(name, data, kind) {
    const safe = String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 120) || 'video.mp4';
    const type = /\.mp4$/i.test(safe) ? 'video/mp4' : /\.webm$/i.test(safe) ? 'video/webm' : 'application/octet-stream';
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = safe; a.rel = 'noopener'; a.hidden = true; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    return { saved: true, path: safe };
  }

  /* ---------- a silent check of this device (Settings): nothing is played, saved or sent ---------- */
  const CHECK_TEXT = 'The quick brown fox jumps over the lazy dog, then stops by the river to rest for a while.';
  async function check(opts) {
    // prefer: the engine the chosen voices use ('classic' for Yuki's and Momo's Nezumi and Alpha, 'phonon' for the main voices)
    const prefer = opts && opts.prefer === 'classic' ? 'classic' : 'phonon';
    const out = { device: { cores, memory: navigator.deviceMemory || null, speechWorkers: gentle ? 1 : MAX_TTS, copyWorkers: gentle ? 1 : MAX_VC, gentle }, storage: false, claude: false, saving: false, voices: { ready: false, from: null, seconds: null }, speech: null, gpu: { ok: false, name: '' } };
    out.storage = await store.probe();
    out.claude = true; out.saving = true; out.ai = await aiState('en');
    try { out.aiw = null; if (self.DSLAiWriter) for (const k of ['std', 'small']) { const st = await self.DSLAiWriter.status(k); if (!out.aiw || st.state === 'ready') out.aiw = st; if (st.state === 'ready') break; } } catch (e) { out.aiw = null; }
    try { const a = navigator.gpu && await within(navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), 5000, null); if (a) { const i = a.info || {}; out.gpu = { ok: true, name: [i.vendor, i.architecture].filter(Boolean).join(' '), jspi: typeof WebAssembly.Suspending === 'function' }; } } catch (e) { /* no graphics card for web pages */ }
    out.gpuUse = gpuStatus();
    try {
      await boot();
      out.voices = { ready: prefer === 'classic' ? !!st.kokoro : st.phonon, engine: prefer, main: st.phonon, classic: !!st.kokoro, from: voiceLoad.from, seconds: voiceLoad.seconds };
      if (st.phonon && (prefer === 'phonon' || !st.kokoro)) {
        await ensurePhonon();
        const X = window.DSLPhonon, who = st.manifest.phonon.teacher;
        const time = async text => { let ms = 0; const pcm = await pnPool.submit(async w => { const t = performance.now(); const r = await w.gen(X.prep(text), who); ms = performance.now() - t; return r; }, true, 'check'); return { audio: pcm.length / SR, compute: ms / 1000 }; };
        await time('Ready.');
        out.speech = Object.assign(await time(CHECK_TEXT), { start: 'phonon', engine: 'phonon', workers: MAX_PN });
      } else if (st.kokoro) {
        await ensureSpeak();
        // one worker, timed inside the worker call so waiting in the queue doesn't count; a short first pass warms the engine up
        const time = async text => {
          const ids = toIds(st.g2p.phonemize(text)), padded = new Int32Array(ids.length + 2); padded.set(ids, 1); let ms = 0;
          const r = await ttsPool.submit(async w => { const t = performance.now(); const res = await w.call({ type: 'tts', ids: padded, style: styleFor(st.manifest.defaultVoice, ids.length), speed: 1 }); ms = performance.now() - t; return res; }, true, 'check');
          return { audio: r.pcm.length / SR, compute: ms / 1000 };
        };
        await time('Ready.');
        out.speech = Object.assign(await time(CHECK_TEXT), { start: workerMode, engine: 'classic' });
      }
    } catch (e) { out.speech = { error: String((e && e.message) || e) }; }
    return out;
  }

  /* Get ready for a job that is about to come: dictionaries plus one worker with the voices loaded, and for a cloned voice
     one conversion worker too (its models take a while to load, so this overlaps with the script being written). */
  async function warm(kind) {
    if (kind === 'phonon') { await ensurePhonon(); pnPool.submit(() => true).catch(() => {}); return; }
    await ensureSpeak(); ttsPool.submit(() => true).catch(() => {});
    if (kind === 'clone' && st.cloneFiles) { try { await ensureClone(); vcPool.submit(() => true).catch(() => {}); } catch (e) { /* shown when the voice is used */ } }
  }

  window.app = Object.freeze({
    web: true,
    tts: Object.freeze({ status, speak, makeVoice, cancel, warm, onProgress: on('tts:progress') }),
    models: Object.freeze({
      async download(which) { if (which === 'speak' || which === 'all') await downloadPhonon(); if (which !== 'speak') await downloadSpeak(); if (which === 'clone' || which === 'all') { await boot(); if (!st.cloneFiles) throw new Error('needs-clone-files'); } return status(); },
      cancel() { if (dlAbort) dlAbort.abort(); return Promise.resolve(); },
      async remove() { await boot(); runGen++; [ttsPool, vcPool, pnPool].forEach(p => p && p.dispose()); ttsPool = vcPool = pnPool = null; speakP = cloneP = pnP = null; await store.del('kokoro:' + st.manifest.kokoro.sha256); for (const n of Object.keys(st.manifest.clone.files)) await store.del('clone:' + n); if (st.manifest.phonon) { const m = st.manifest.phonon; for (const e of [m.model, m.tokenizer, m.config, ...Object.values(m.voices)]) await store.del(pnKey(e)); } st.kokoro = null; st.cloneFiles = null; st.phonon = false; return status(); },
      addCloneFiles, fetchCloneFiles, onProgress: on('models:progress')
    }),
    llm: Object.freeze({ generate, cancel() { if (llmAbort) llmAbort.abort(); return Promise.resolve(); }, ready: () => Promise.resolve(true), aiState, aiSetup, lastWriter: () => lastWriter, aiwNote: () => aiwNote, ai: self.DSLAiWriter || null, onStatus: on('llm:status'), onDelta: on('llm:delta') }),
    cutout, saveFile, canSave: () => Promise.resolve(true), check, setGentle, setGpu, gpuStatus,
    localText, localJSON: getJSON, fromFolder: FROM_FOLDER,
    voices: async () => { await ensureSpeak(); return Object.entries(st.voices.voices).map(([id, v]) => ({ id, name: v.name, group: v.group })); },
    voiceList: () => boot().then(() => st.manifest.voiceList),
    phonemize: async t => { await ensureSpeak(); return st.g2p.phonemize(t); },
    info: () => ({ web: true, cores, ttsWorkers: gentle ? 1 : MAX_TTS, vcWorkers: gentle ? 1 : MAX_VC, gentle })
  });

  /* a whole web page pasted into the homework box (a Wikipedia article, say) brings its menus, contents list, reference
     numbers and pronunciation guides along, and its formulas can fall apart: the box gets the article's own text
     instead, formulas included (engine/writer.js), and says so. Ordinary text is pasted as usual. */
  function cleanOnPaste(e) {
    const W = self.DSLWriter, cd = e.clipboardData;
    if (!W || !W.looksLikeWebPage || !cd) return;
    const html = cd.getData('text/html') || '', plain = cd.getData('text/plain') || '';
    if (!W.looksLikeWebPage(html, plain)) return;
    let fromPage = null, fromText = null;
    try { fromPage = html ? W.cleanHtml(html) : null; } catch (er) { fromPage = null; }
    try { fromText = W.cleanPaste(plain); } catch (er) { fromText = null; }
    // the page's own markup is used unless it lost most of what was copied
    const out = fromPage && (!fromText || fromPage.length >= fromText.length * 0.25) ? fromPage : fromText;
    if (!out || out.trim().length < 40 || out === plain) return;
    e.preventDefault();
    const ta = e.currentTarget;
    let done = false;
    try { ta.focus(); done = document.execCommand('insertText', false, out); } catch (er) { done = false; }
    if (!done) { ta.setRangeText(out, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
    const note = document.getElementById('srcCount');
    if (note) note.textContent += ' · Cleaned up the pasted web page: menus, contents list, reference numbers and pronunciation guides left out.';
  }
  const hookPaste = () => { const ta = document.getElementById('src'); if (ta && !ta.dataset.cleanPaste) { ta.dataset.cleanPaste = '1'; ta.addEventListener('paste', cleanOnPaste); } };
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hookPaste); else hookPaste(); }
})();
