/* Doomscroll Lectures worker: runs the on-device models in WebAssembly, one thread per worker.
   - Kokoro (speech)                          Apache-2.0
   - Chatterbox Turbo encoder + decoder       MIT   (voice conversion for cloned voices)
   - U²-Net small                             Apache-2.0 (picture cut-out)
   The worker only ever receives data from the page that started it and never touches the network
   except to load its own runtime files from the page's folder. */
'use strict';
let ORT = null;
const S = {};
const SIL = 4299;
const bytes = async x => new Uint8Array(x instanceof Blob ? await x.arrayBuffer() : x);
const i64 = (arr) => { const b = new BigInt64Array(arr.length); for (let i = 0; i < arr.length; i++) b[i] = BigInt(arr[i]); return b; };

/* Kokoro decides how long each speech sound lasts before it makes the audio. The official file only hands out the
   audio, so the worker adds that tensor as a second output ("durations", frames of 600 samples per input token) by
   appending one Identity node and one output entry to the model's graph, in memory. The weights and the audio are
   untouched, and the file in storage stays the official one. Any surprise: the unchanged file is used. */
function withDurations(b) {
  const varint = n => { const o = []; do { let x = n % 128; n = Math.floor(n / 128); if (n) x |= 128; o.push(x); } while (n); return o; };
  const read = i => { let n = 0, m = 1, c; do { c = b[i++]; n += (c & 127) * m; m *= 128; } while (c & 128); return [n, i]; };
  const str = x => Array.from(new TextEncoder().encode(x));
  const field = (num, payload) => [...varint(num * 8 + 2), ...varint(payload.length), ...payload];
  const node = [...field(1, str('/encoder/Cast_output_0')), ...field(2, str('durations')), ...field(3, str('durations_out')), ...field(4, str('Identity'))];
  const vinfo = [...field(1, str('durations')), ...field(2, field(1, [8, 7]))];          // type.tensor_type.elem_type = INT64
  const extra = Uint8Array.from([...field(1, node), ...field(12, vinfo)]);
  for (let i = 0; i < b.length;) {
    const start = i; let tag; [tag, i] = read(i); const num = Math.floor(tag / 8), wt = tag & 7;
    if (wt === 0) [, i] = read(i); else if (wt === 1) i += 8; else if (wt === 5) i += 4;
    else if (wt === 2) {
      let len, j; [len, j] = read(i);
      if (num === 7) {                                                    // ModelProto.graph
        const head = [...varint(tag), ...varint(len + extra.length)], out = new Uint8Array(start + head.length + len + extra.length + (b.length - j - len));
        out.set(b.subarray(0, start)); out.set(head, start); out.set(b.subarray(j, j + len), start + head.length);
        out.set(extra, start + head.length + len); out.set(b.subarray(j + len), start + head.length + len + extra.length);
        return out;
      }
      i = j + len;
    } else throw new Error('not an ONNX file');
  }
  throw new Error('no graph');
}

async function encodeAudio(audio) {
  const r = await S.speech_encoder.run({ audio_values: new ORT.Tensor('float32', audio, [1, audio.length]) });
  return {
    ptok: Int32Array.from(r.audio_tokens.data, Number),
    spk: new Float32Array(r.speaker_embeddings.data),
    feat: new Float32Array(r.speaker_features.data),
    featDims: Array.from(r.speaker_features.dims)
  };
}
/* audio 24 kHz -> its speech tokens (the small tokens-only part when it is loaded) */
async function tokensOf(audio) {
  const s = S.speech_tokens || S.speech_encoder;
  const r = await s.run({ audio_values: new ORT.Tensor('float32', audio, [1, audio.length]) });
  return Int32Array.from(r.audio_tokens.data, Number);
}
async function decodeTokens(tokens, v) {
  const n = v.ptok.length + tokens.length + 3, toks = new BigInt64Array(n);
  for (let i = 0; i < v.ptok.length; i++) toks[i] = BigInt(v.ptok[i]);
  for (let i = 0; i < tokens.length; i++) toks[v.ptok.length + i] = BigInt(tokens[i]);
  for (let i = n - 3; i < n; i++) toks[i] = BigInt(SIL);
  const r = await S.conditional_decoder.run({
    speech_tokens: new ORT.Tensor('int64', toks, [1, n]),
    speaker_embeddings: new ORT.Tensor('float32', v.spk, [1, v.spk.length]),
    speaker_features: new ORT.Tensor('float32', v.feat, v.featDims)
  });
  return new Float32Array(r[S.conditional_decoder.outputNames[0]].data);
}

const H = {
  async init(m) {
    // gpu: the build of the runtime that can use the graphics card (WebGPU); it needs the browser's JSPI support
    const kind = m.gpu ? 'jspi' : '';
    let adapter = null;
    if (m.gpu) {
      if (typeof WebAssembly.Suspending !== 'function' || !self.navigator || !navigator.gpu) throw new Error('no-webgpu');
      adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) throw new Error('no-webgpu');
    }
    if (!self.ort) importScripts(m.base + 'vendor/ort.' + (kind ? kind + '.' : 'wasm.') + 'min.js');
    ORT = self.ort;
    ORT.env.wasm.numThreads = 1;
    // the loader is a plain .js file; the .wasm itself arrives from the page as bytes, so the worker fetches nothing else
    // opened from a folder, the page hands over the runtime's glue code itself; it becomes a module here, in the worker
    const glue = m.glueText ? URL.createObjectURL(new Blob([m.glueText], { type: 'text/javascript' })) : m.base + 'vendor/ort-wasm-simd-threaded.' + (kind ? kind + '.' : '') + 'js';
    ORT.env.wasm.wasmPaths = { mjs: glue, wasm: m.base + 'vendor/ort-wasm-simd-threaded.' + (kind ? kind + '.' : '') + 'wasm' };
    if (m.wasm) ORT.env.wasm.wasmBinary = m.wasm;
    ORT.env.logLevel = 'error';
    if (m.gpu) { ORT.env.webgpu.powerPreference = 'high-performance'; ORT.env.webgpu.adapter = adapter; }
    const info = adapter && (adapter.info || {});
    return { v: 3, gpu: !!m.gpu, adapter: info ? [info.vendor, info.architecture, info.description].filter(Boolean).join(' ').slice(0, 80) : '' };
  },
  /* { name, model, data?, dataPath?, fold?, gpu? } */
  async load(m) {
    if (S[m.name]) return {};
    const opts = { executionProviders: m.gpu ? [{ name: 'webgpu' }] : ['wasm'], graphOptimizationLevel: 'all' };
    if (m.fold) opts.extra = { session: { disable_quant_qdq: '1' } };   // unpack 8-bit weights to floats once, at load
    if (m.data) opts.externalData = [{ path: m.dataPath, data: await bytes(m.data) }];
    const b = await bytes(m.model);
    if (m.name === 'kokoro') {
      try { S[m.name] = await ORT.InferenceSession.create(withDurations(b), opts); return { durations: true }; }
      catch (e) { /* the unchanged file below */ }
    }
    S[m.name] = await ORT.InferenceSession.create(b, opts);
    return {};
  },
  async unload(m) { if (S[m.name]) { try { await S[m.name].release(); } catch (e) { /* already gone */ } delete S[m.name]; } return {}; },
  /* Kokoro: { ids:Int32Array (with the two pad tokens), style:Float32Array(256), speed } -> pcm 24 kHz, and dur: how many
     600-sample frames each input token lasts (when the model could be given that output) */
  async tts(m) {
    const r = await S.kokoro.run({
      input_ids: new ORT.Tensor('int64', i64(m.ids), [1, m.ids.length]),
      style: new ORT.Tensor('float32', m.style, [1, m.style.length]),
      speed: new ORT.Tensor('float32', new Float32Array([m.speed || 1]), [1])
    });
    const pcm = new Float32Array((r.waveform || r[S.kokoro.outputNames[0]]).data);
    if (!r.durations) return { pcm, transfer: [pcm.buffer] };
    const dur = Int32Array.from(r.durations.data, Number);              // frames of 600 samples, one per input token (pads included)
    return { pcm, dur, transfer: [pcm.buffer, dur.buffer] };
  },
  /* audio 24 kHz -> the voice's prompt tokens, voice print and prompt features */
  async encode(m) {
    const v = await encodeAudio(m.audio);
    return { voice: v, transfer: [v.ptok.buffer, v.spk.buffer, v.feat.buffer] };
  },
  /* speech (24 kHz) in any voice -> the same words in the target voice */
  async convert(m) {
    const pcm = await decodeTokens(await tokensOf(m.audio), m.voice);
    return { pcm, transfer: [pcm.buffer] };
  },
  /* speech tokens -> audio in the target voice; with print:true also returns the voice print of the result */
  async decode(m) {
    const pcm = await decodeTokens(m.tokens, m.voice);
    const out = { pcm, transfer: [pcm.buffer] };
    if (m.print) { const r = await encodeAudio(pcm); out.print = r.spk; out.transfer.push(r.spk.buffer); }
    return out;
  },
  /* picture cut-out: { input: Float32Array(3*320*320) } -> saliency map 320x320 */
  async matte(m) {
    const s = S.u2netp;
    const r = await s.run({ [s.inputNames[0]]: new ORT.Tensor('float32', m.input, [1, 3, 320, 320]) });
    const matte = new Float32Array(r[s.outputNames[0]].data);
    return { matte, transfer: [matte.buffer] };
  }
};

self.onmessage = async ({ data: m }) => {
  try {
    if (!m || typeof m.type !== 'string' || !Object.prototype.hasOwnProperty.call(H, m.type)) throw new Error('Unknown request.');
    const r = (await H[m.type](m)) || {};
    const transfer = r.transfer || []; delete r.transfer;
    self.postMessage({ id: m.id, ok: true, ...r }, transfer);
  } catch (e) {
    self.postMessage({ id: m.id, ok: false, error: String((e && e.message) || e).slice(0, 400) });
  }
};
