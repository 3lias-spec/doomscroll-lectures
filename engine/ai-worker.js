/* Doomscroll Lectures: the on-device AI writer.
   An open model (Qwen3.5 by Alibaba's Qwen team, Apache-2.0) runs on the viewer's graphics card with Transformers.js
   (WebGPU). It only reads model files the page has already downloaded from Hugging Face, checked piece by piece and
   kept in this browser's storage: it never fetches anything itself, so a missing or changed file is an error, not a
   download. The page sends the instructions and the source text; the answer streams back token by token.

   messages in:  { type: 'load', id, lib | libText, glue | glueText, wasm, repo, revision, dtype, cacheName, device }
                 { type: 'write', id, messages, max, sampling }
                 { type: 'stop' }
   messages out: { type: 'progress', file, loaded, total } while the model is read from storage
                 { type: 'loaded', id, adapter } | { type: 'delta', id, text } | { type: 'done', id, tokens, seconds }
                 { type: 'error', id, message } */
let T = null, tok = null, model = null, loadedKey = '', stopper = null, busy = false;
// opened from a folder (a double-clicked index.html), the page hands over the library and its glue code as text and this
// worker runs as a classic one: Chrome won't load modules from addresses such a page makes, but it does from addresses
// made here, inside the worker
const here = text => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));

async function load(m) {
  const key = m.repo + '@' + m.revision + ':' + m.dtype + ':' + (m.device || 'webgpu');
  if (model && loadedKey === key) return null;
  if (!T) {
    T = await import(m.libText ? here(m.libText) : m.lib);
    const env = T.env;
    env.allowRemoteModels = false;                   // never download: the page has already put checked files in storage
    env.allowLocalModels = true; env.localModelPath = '/__no_local_models__/';
    env.fetch = () => Promise.reject(new Error('The AI writer reads only the model files stored in this browser.'));
    env.useBrowserCache = true; env.cacheKey = m.cacheName;
    const onnx = env.backends.onnx;
    onnx.wasm.numThreads = 1;                        // the work happens on the graphics card
    onnx.wasm.proxy = false;
    if (m.wasm) onnx.wasm.wasmBinary = m.wasm;
    onnx.wasm.wasmPaths = { mjs: m.glueText ? here(m.glueText) : m.glue };
    if (onnx.logLevel !== undefined) onnx.logLevel = 'error';
  }
  let adapter = '';
  if ((m.device || 'webgpu') === 'webgpu') {
    if (!self.navigator || !navigator.gpu) throw new Error('no-webgpu');
    const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) throw new Error('no-webgpu');
    try { const i = a.info || (a.requestAdapterInfo ? await a.requestAdapterInfo() : {}); adapter = [i.vendor, i.architecture, i.description].filter(Boolean).join(' ').trim(); } catch (e) { /* name unknown */ }
  }
  if (model) { try { await model.dispose(); } catch (e) { /* already gone */ } model = null; }
  const progress = p => { if (p && p.status === 'progress' && p.total) postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total }); };
  tok = await T.AutoTokenizer.from_pretrained(m.repo, { revision: m.revision, progress_callback: progress });
  model = await T.AutoModelForCausalLM.from_pretrained(m.repo, { revision: m.revision, dtype: m.dtype, device: m.device || 'webgpu', progress_callback: progress });
  loadedKey = key;
  return adapter;
}

async function write(m) {
  if (!model) throw new Error('The AI writer is not loaded.');
  const inputs = tok.apply_chat_template(m.messages, { add_generation_prompt: true, return_dict: true, enable_thinking: false });
  stopper = new T.InterruptableStoppingCriteria();
  let pending = '', last = 0, tokens = 0;
  const flush = () => { if (pending) { postMessage({ type: 'delta', id: m.id, text: pending }); pending = ''; } last = Date.now(); };
  const streamer = new T.TextStreamer(tok, {
    skip_prompt: true, skip_special_tokens: true,
    callback_function: t => { pending += t; if (Date.now() - last > 60 || /\n/.test(t)) flush(); },
    token_callback_function: () => { tokens++; }
  });
  const s = Object.assign({ do_sample: true, temperature: 0.7, top_p: 0.8, top_k: 20, repetition_penalty: 1.05 }, m.sampling || {});
  const t0 = Date.now();
  try {
    await model.generate(Object.assign({}, inputs, s, { max_new_tokens: m.max || 1100, streamer, stopping_criteria: stopper }));
  } finally { flush(); stopper = null; }
  return { tokens, seconds: (Date.now() - t0) / 1000 };
}

self.onmessage = async e => {
  const m = e.data || {};
  if (m.type === 'stop') { try { stopper && stopper.interrupt(); } catch (er) { /* nothing running */ } return; }
  if (busy) { postMessage({ type: 'error', id: m.id, message: 'busy' }); return; }
  busy = true;
  try {
    if (m.type === 'load') { const adapter = await load(m); postMessage({ type: 'loaded', id: m.id, adapter }); }
    else if (m.type === 'write') { const r = await write(m); postMessage(Object.assign({ type: 'done', id: m.id }, r)); }
  } catch (er) {
    postMessage({ type: 'error', id: m.id, message: String((er && (er.message || er.name)) || er).slice(0, 400) });
  } finally { busy = false; }
};
