/* Background removal for character pictures (runs on the device, no uploads).
   1) A picture that already has transparency is left as it is.
   2) A flat, softly graded or "fake PNG" checkerboard background is keyed out from the edges inward.
   3) Anything else is cut out with a small segmentation model (U²-Net small, Apache-2.0); see matteToAlpha().
   Pure functions on RGBA byte arrays, so they can be tested outside a browser. */
(function (root) {
  'use strict';
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  /** Is a meaningful part of the picture already transparent? */
  function hasAlpha(rgba, w, h) {
    let clear = 0; const n = w * h;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 24) clear++;
    return clear / n > 0.02;
  }

  function borderPixels(w, h) {
    const ring = Math.max(2, Math.round(Math.min(w, h) * 0.012)), out = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < ring || y < ring || x >= w - ring || y >= h - ring) out.push(y * w + x);
    return out;
  }

  /** Work out what kind of background the picture has, from its border. */
  function analyze(rgba, w, h) {
    if (hasAlpha(rgba, w, h)) return { mode: 'alpha' };
    const bp = borderPixels(w, h), n = bp.length;
    const hist = new Map();
    for (const p of bp) { const k = ((rgba[p * 4] >> 3) << 10) | ((rgba[p * 4 + 1] >> 3) << 5) | (rgba[p * 4 + 2] >> 3); hist.set(k, (hist.get(k) || 0) + 1); }
    const meanNear = (center, T, skip) => {
      let r = 0, g = 0, b = 0, c = 0;
      for (const p of bp) {
        const pr = rgba[p * 4], pg = rgba[p * 4 + 1], pb = rgba[p * 4 + 2];
        if (skip && Math.hypot(pr - skip[0], pg - skip[1], pb - skip[2]) <= T) continue;
        if (Math.hypot(pr - center[0], pg - center[1], pb - center[2]) <= T) { r += pr; g += pg; b += pb; c++; }
      }
      return c ? { color: [r / c, g / c, b / c], cover: c / n } : { color: center, cover: 0 };
    };
    const top = (skip, T) => {
      let best = -1, bk = 0;
      for (const [k, v] of hist) {
        const c = [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4];
        if (skip && Math.hypot(c[0] - skip[0], c[1] - skip[1], c[2] - skip[2]) <= T) continue;
        if (v > best) { best = v; bk = k; }
      }
      return best < 0 ? null : [((bk >> 10) & 31) * 8 + 4, ((bk >> 5) & 31) * 8 + 4, (bk & 31) * 8 + 4];
    };
    const T = 30;
    let a = meanNear(top(null, 0), T); a = meanNear(a.color, T);
    if (a.cover >= 0.72) return { mode: 'flat', colors: [a.color], cover: a.cover };
    const t2 = top(a.color, T);
    if (t2) {
      let b = meanNear(t2, T, a.color); b = meanNear(b.color, T, a.color);
      const neutral = c => Math.max(Math.abs(c[0] - c[1]), Math.abs(c[1] - c[2]), Math.abs(c[0] - c[2])) < 22;
      const lum = c => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
      const dl = Math.abs(lum(a.color) - lum(b.color));
      if (a.cover + b.cover >= 0.8 && Math.min(a.cover, b.cover) >= 0.15 && neutral(a.color) && neutral(b.color) && dl > 10 && dl < 130 && Math.min(lum(a.color), lum(b.color)) > 90)
        return { mode: 'checker', colors: [a.color, b.color], cover: a.cover + b.cover };
    }
    // soft: neighbouring border pixels differ very little (gradient, vignette, blurred backdrop)
    const ring = Math.max(2, Math.round(Math.min(w, h) * 0.012)); let smooth = 0, pairs = 0;
    const diff = (p, q) => Math.abs(rgba[p * 4] - rgba[q * 4]) + Math.abs(rgba[p * 4 + 1] - rgba[q * 4 + 1]) + Math.abs(rgba[p * 4 + 2] - rgba[q * 4 + 2]);
    for (let x = 0; x < w - 2; x += 2) for (const y of [0, ring - 1, h - ring, h - 1]) { pairs++; if (diff(y * w + x, y * w + x + 2) < 14) smooth++; }
    for (let y = 0; y < h - 2; y += 2) for (const x of [0, ring - 1, w - ring, w - 1]) { pairs++; if (diff(y * w + x, (y + 2) * w + x) < 14) smooth++; }
    if (pairs && smooth / pairs >= 0.93) return { mode: 'soft', cover: smooth / pairs };
    return { mode: 'complex', cover: a.cover };
  }

  /* per-pixel background colour for a soft backdrop: blend of the border colours of the same row and column */
  function softModel(rgba, w, h) {
    const m = 2, avg = (x0, y0) => { let r = 0, g = 0, b = 0, c = 0; for (let dy = -m; dy <= m; dy++) for (let dx = -m; dx <= m; dx++) { const x = clamp(x0 + dx, 0, w - 1), y = clamp(y0 + dy, 0, h - 1), p = (y * w + x) * 4; r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; c++; } return [r / c, g / c, b / c]; };
    const L = [], R = [], Tp = [], B = [];
    for (let y = 0; y < h; y++) { L.push(avg(1, y)); R.push(avg(w - 2, y)); }
    for (let x = 0; x < w; x++) { Tp.push(avg(x, 1)); B.push(avg(x, h - 2)); }
    return (x, y, out) => {
      const fx = x / Math.max(1, w - 1), fy = y / Math.max(1, h - 1), l = L[y], r = R[y], t = Tp[x], b = B[x];
      // weight the row estimate more near the left/right edges and the column estimate near the top/bottom
      const wx = Math.min(fx, 1 - fx), wy = Math.min(fy, 1 - fy), s = wx + wy + 1e-6, a = wy / s, c = wx / s;
      for (let k = 0; k < 3; k++) out[k] = a * (l[k] * (1 - fx) + r[k] * fx) + c * (t[k] * (1 - fy) + b[k] * fy);
      return out;
    };
  }
  function segDist(p0, p1, p2, a, b) {            // distance from colour p to the segment a-b
    const vx = b[0] - a[0], vy = b[1] - a[1], vz = b[2] - a[2], wx = p0 - a[0], wy = p1 - a[1], wz = p2 - a[2];
    const t = clamp((wx * vx + wy * vy + wz * vz) / Math.max(1e-6, vx * vx + vy * vy + vz * vz), 0, 1);
    return Math.hypot(wx - t * vx, wy - t * vy, wz - t * vz);
  }

  /** Key out a background found by analyze(). Returns { alpha: Uint8Array, removed: 0..1 } or null if it isn't safe.
      Only the pockets that are certainly background are removed here; see keyPlan() for the ones that need a second opinion. */
  function keyOut(rgba, w, h, info) { const plan = keyPlan(rgba, w, h, info); return plan ? plan.apply(plan.pockets.filter(k => k.sure)) : null; }
  /** Average of an alpha map over a list of pixel indexes (0..255). */
  function meanAlpha(alpha, pixels) { let s = 0; for (let i = 0; i < pixels.length; i++) s += alpha[pixels[i]]; return pixels.length ? s / pixels.length : 255; }

  /** Plan the keying: flood the background in from the edges, then list the "pockets", areas in the background's colour that
      the flood could not reach because the character closes them in (between an arm and the body, inside a loop of hair).
      Returns null if keying isn't safe, else { removed, pockets: [{ pixels: Int32Array, sure }], apply(pocketsToRemove) }.
      A pocket is `sure` when it can only be background (a colour screen's colour, or a patch of the checkerboard pattern);
      the others could also be part of the character (a white shirt on a white background), so the caller decides.
      apply() may be called once: it returns { alpha, removed } and cleans the edge colours of the picture in place. */
  function keyPlan(rgba, w, h, info) {
    const n = w * h, model = info.mode === 'soft' ? softModel(rgba, w, h) : null, tmp = [0, 0, 0];
    const c1 = info.colors && info.colors[0], c2 = info.colors && info.colors[1];
    const dist = (p) => {
      const x = p % w, y = (p / w) | 0, r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2];
      if (model) { model(x, y, tmp); return Math.hypot(r - tmp[0], g - tmp[1], b - tmp[2]); }
      if (c2) return segDist(r, g, b, c1, c2);
      return Math.hypot(r - c1[0], g - c1[1], b - c1[2]);
    };
    // tolerance from how noisy the border is (JPEG blocks, paper texture)
    const bp = borderPixels(w, h); const ds = []; for (const p of bp) { const d = dist(p); if (d < 60) ds.push(d); }
    ds.sort((a, b) => a - b); const p90 = ds.length ? ds[Math.floor(ds.length * 0.9)] : 10;
    const T = clamp(p90 * 1.6 + 12, info.mode === 'soft' ? 20 : 18, info.mode === 'soft' ? 34 : 44), TH = T * 2.1;
    const state = new Uint8Array(n);      // 0 unknown/foreground, 1 background
    const D = new Float32Array(n).fill(-1);
    const dOf = p => (D[p] < 0 ? (D[p] = dist(p)) : D[p]);
    const stack = new Int32Array(n); let sp = 0;
    for (const p of bp) if (!state[p] && dOf(p) <= T) { state[p] = 1; stack[sp++] = p; }
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p / w) | 0;
      if (x > 0) { const q = p - 1; if (!state[q] && dOf(q) <= T) { state[q] = 1; stack[sp++] = q; } }
      if (x < w - 1) { const q = p + 1; if (!state[q] && dOf(q) <= T) { state[q] = 1; stack[sp++] = q; } }
      if (y > 0) { const q = p - w; if (!state[q] && dOf(q) <= T) { state[q] = 1; stack[sp++] = q; } }
      if (y < h - 1) { const q = p + w; if (!state[q] && dOf(q) <= T) { state[q] = 1; stack[sp++] = q; } }
    }
    let removed = 0; for (let i = 0; i < n; i++) removed += state[i];
    removed /= n;
    if (removed < 0.04 || removed > 0.965) return null;
    const sat = c1 ? Math.max(c1[0], c1[1], c1[2]) - Math.min(c1[0], c1[1], c1[2]) : 0, key = (c1 && !c2 && sat > 70) ? c1.indexOf(Math.max(c1[0], c1[1], c1[2])) : -1;
    const pockets = [];
    if (key >= 0) {
      // colour screen: anything still in the screen's colour is background, wherever it is
      const px = [], Tk = T * 0.8; for (let p = 0; p < n; p++) if (!state[p] && dOf(p) <= Tk) px.push(p);
      if (px.length) pockets.push({ pixels: Int32Array.from(px), sure: true });
    } else {
      const lab = new Uint8Array(n), minAsk = Math.max(80, Math.round(n * 0.0006)), minChk = Math.max(40, Math.round(n * 0.0002));
      for (let s = 0; s < n; s++) {
        if (state[s] || lab[s] || dOf(s) > T) continue;
        const px = []; let n1 = 0; sp = 0; stack[sp++] = s; lab[s] = 1;
        while (sp) {
          const p = stack[--sp], x = p % w; px.push(p);
          if (c2) { const o = p * 4; if (Math.hypot(rgba[o] - c1[0], rgba[o + 1] - c1[1], rgba[o + 2] - c1[2]) < Math.hypot(rgba[o] - c2[0], rgba[o + 1] - c2[1], rgba[o + 2] - c2[2])) n1++; }
          if (x > 0) { const q = p - 1; if (!state[q] && !lab[q] && dOf(q) <= T) { lab[q] = 1; stack[sp++] = q; } }
          if (x < w - 1) { const q = p + 1; if (!state[q] && !lab[q] && dOf(q) <= T) { lab[q] = 1; stack[sp++] = q; } }
          if (p >= w) { const q = p - w; if (!state[q] && !lab[q] && dOf(q) <= T) { lab[q] = 1; stack[sp++] = q; } }
          if (p < n - w) { const q = p + w; if (!state[q] && !lab[q] && dOf(q) <= T) { lab[q] = 1; stack[sp++] = q; } }
        }
        const size = px.length;
        // a patch showing both colours of the checkerboard is background; one plain colour could be clothing
        const sure = !!c2 && size >= minChk && Math.min(n1, size - n1) / size >= 0.2;
        if (!sure && size < minAsk) continue;        // too small to matter (eye highlights, specks): kept
        pockets.push({ pixels: Int32Array.from(px), sure });
      }
    }
    let used = false;
    return { removed, pockets, apply };

    function apply(take) {
    if (used) throw new Error('keyPlan.apply() may be called once');
    used = true;
    if (take) for (const k of take) for (let i = 0; i < k.pixels.length; i++) state[k.pixels[i]] = 1;
    removed = 0; for (let i = 0; i < n; i++) removed += state[i];
    removed /= n;
    const alpha = new Uint8Array(n);
    for (let i = 0; i < n; i++) alpha[i] = state[i] ? 0 : 255;
    // soften the edge: a thin band next to the removed area fades out by how close each pixel still is to the
    // background colour (anti-aliased outlines, soft shadows, glow), instead of ending in a hard, tinted rim
    const FAR = clamp(T * 4.2, 64, 120), LO = T * 0.55;
    let frontier = [];
    for (let p = 0; p < n; p++) if (!state[p]) { const x = p % w; if ((x > 0 && state[p - 1]) || (x < w - 1 && state[p + 1]) || (p >= w && state[p - w]) || (p < n - w && state[p + w])) frontier.push(p); }
    const seen = new Uint8Array(n), protect = key < 0 && info.mode !== 'soft';
    // how different from the background the picture is `r` pixels further in, in any direction (0 if that is all background)
    const inner = (p, r) => {
      const x = p % w, y = (p / w) | 0; let m = 0;
      for (let dy = -r; dy <= r; dy += r) for (let dx = -r; dx <= r; dx += r) {
        if (!dx && !dy) continue; const qx = x + dx, qy = y + dy; if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const q = qy * w + qx; if (!state[q]) { const v = dOf(q); if (v > m) m = v; }
      }
      return m;
    };
    for (let pass = 0; pass < 7 && frontier.length; pass++) {
      const next = [];
      for (const p of frontier) {
        if (seen[p]) continue; seen[p] = 1;
        const d = dOf(p); if (d >= FAR) continue;
        let a = clamp((d - LO) / (FAR - LO), 0, 1); a = a * a * (3 - 2 * a);
        // a flat area in a colour close to the background's (pale skin on white or on a grey checkerboard) is solid, not a
        // fading edge: if the picture a few pixels further in is no more different from the background than this pixel,
        // the pixel keeps its share of that colour instead of fading away
        // (not for colour screens or graded backdrops: there a colour near the background's is a blend with it)
        if (protect) { const m3 = inner(p, 3); if (m3 > LO) { const m6 = inner(p, 6); if (m6 <= m3 * 1.08 + 2) a = Math.max(a, clamp(1.15 * d / m3, 0, 1)); } }
        alpha[p] = Math.round(255 * a);
        if (a > 0.8) continue;                     // nearly solid: the band stops here
        const x = p % w;
        if (x > 0 && !state[p - 1] && !seen[p - 1]) next.push(p - 1);
        if (x < w - 1 && !state[p + 1] && !seen[p + 1]) next.push(p + 1);
        if (p >= w && !state[p - w] && !seen[p - w]) next.push(p - w);
        if (p < n - w && !state[p + w] && !seen[p + w]) next.push(p + w);
      }
      frontier = next;
    }
    // take the background tint out of the see-through edge pixels (no pale or coloured halo on the video)
    for (let p = 0; p < n; p++) {
      const a = alpha[p]; if (a === 0) continue;
      const x = p % w, y = (p / w) | 0;
      if (a < 255) {
        const k = Math.max(0.3, a / 255); let bg;
        if (model) bg = model(x, y, tmp); else if (c2) { const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2]; bg = Math.hypot(r - c1[0], g - c1[1], b - c1[2]) < Math.hypot(r - c2[0], g - c2[1], b - c2[2]) ? c1 : c2; } else bg = c1;
        for (let c = 0; c < 3; c++) rgba[p * 4 + c] = clamp(Math.round(bg[c] + (rgba[p * 4 + c] - bg[c]) / k), 0, 255);
      }
      // colour-screen spill: near the edge, the screen's colour channel may not exceed the other two
      if (key >= 0 && (a < 255 || (x > 1 && alpha[p - 2] < 255) || (x < w - 2 && alpha[p + 2] < 255) || (p >= 2 * w && alpha[p - 2 * w] < 255) || (p < n - 2 * w && alpha[p + 2 * w] < 255))) {
        const o = p * 4, others = Math.max(rgba[o + (key + 1) % 3], rgba[o + (key + 2) % 3]);
        if (rgba[o + key] > others) rgba[o + key] = others;
      }
    }
    despeckle(alpha, w, h);
    return { alpha, removed };
    }
  }

  /** remove tiny stray islands of foreground (dust, JPEG specks) */
  function despeckle(alpha, w, h) {
    const n = w * h, lab = new Int32Array(n), stack = new Int32Array(n); let next = 0; const sizes = [0];
    for (let s = 0; s < n; s++) {
      if (alpha[s] < 128 || lab[s]) continue;
      const id = ++next; let sp = 0, size = 0; stack[sp++] = s; lab[s] = id;
      while (sp) {
        const p = stack[--sp], x = p % w; size++;
        if (x > 0 && alpha[p - 1] >= 128 && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && alpha[p + 1] >= 128 && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (p >= w && alpha[p - w] >= 128 && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
        if (p < n - w && alpha[p + w] >= 128 && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      sizes.push(size);
    }
    const biggest = Math.max(...sizes, 1), min = Math.max(12, Math.round(biggest * 0.004));
    for (let p = 0; p < n; p++) if (lab[p] && sizes[lab[p]] < min) alpha[p] = 0;
    // faint leftovers that belong to no solid island
    for (let p = 0; p < n; p++) if (!lab[p] && alpha[p] > 0) {
      const x = p % w; let ok = false;
      if (x > 0 && lab[p - 1] && sizes[lab[p - 1]] >= min) ok = true; else if (x < w - 1 && lab[p + 1] && sizes[lab[p + 1]] >= min) ok = true;
      else if (p >= w && lab[p - w] && sizes[lab[p - w]] >= min) ok = true; else if (p < n - w && lab[p + w] && sizes[lab[p + w]] >= min) ok = true;
      if (!ok) alpha[p] = 0;
    }
  }

  /* ---- model path: 320x320 saliency map -> crisp full-size alpha ---- */
  function boxBlur(src, w, h, r) {
    const out = new Float32Array(w * h), tmp = new Float32Array(w * h);
    for (let y = 0; y < h; y++) { let s = 0; const o = y * w; for (let x = -r; x <= r; x++) s += src[o + clamp(x, 0, w - 1)]; for (let x = 0; x < w; x++) { tmp[o + x] = s / (2 * r + 1); s += src[o + clamp(x + r + 1, 0, w - 1)] - src[o + clamp(x - r, 0, w - 1)]; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x]; for (let y = 0; y < h; y++) { out[y * w + x] = s / (2 * r + 1); s += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x]; } }
    return out;
  }
  /** Model input: 1x3x320x320, ImageNet-normalised, from an RGBA picture. */
  function matteInput(rgba, w, h, S = 320) {
    const out = new Float32Array(3 * S * S), mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
    let mx = 1; for (let i = 0; i < rgba.length; i += 4) mx = Math.max(mx, rgba[i], rgba[i + 1], rgba[i + 2]);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const fx = (x + 0.5) * w / S - 0.5, fy = (y + 0.5) * h / S - 0.5, x0 = clamp(Math.floor(fx), 0, w - 1), y0 = clamp(Math.floor(fy), 0, h - 1), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), ax = clamp(fx - x0, 0, 1), ay = clamp(fy - y0, 0, 1);
      for (let c = 0; c < 3; c++) {
        const v = (rgba[(y0 * w + x0) * 4 + c] * (1 - ax) + rgba[(y0 * w + x1) * 4 + c] * ax) * (1 - ay) + (rgba[(y1 * w + x0) * 4 + c] * (1 - ax) + rgba[(y1 * w + x1) * 4 + c] * ax) * ay;
        out[c * S * S + y * S + x] = (v / mx - mean[c]) / std[c];
      }
    }
    return out;
  }
  /** Turn the model's low-resolution map into a full-size alpha that follows the picture's real edges (guided filter). */
  function matteToAlpha(rgba, w, h, matte, S = 320) {
    const n = w * h; let lo = Infinity, hi = -Infinity; for (const v of matte) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const p = new Float32Array(n), I = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) * S / w - 0.5, fy = (y + 0.5) * S / h - 0.5, x0 = clamp(Math.floor(fx), 0, S - 1), y0 = clamp(Math.floor(fy), 0, S - 1), x1 = Math.min(S - 1, x0 + 1), y1 = Math.min(S - 1, y0 + 1), ax = clamp(fx - x0, 0, 1), ay = clamp(fy - y0, 0, 1);
      const v = (matte[y0 * S + x0] * (1 - ax) + matte[y0 * S + x1] * ax) * (1 - ay) + (matte[y1 * S + x0] * (1 - ax) + matte[y1 * S + x1] * ax) * ay;
      const i = y * w + x; p[i] = (v - lo) / Math.max(1e-6, hi - lo); I[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
    }
    const r = Math.max(3, Math.round(Math.min(w, h) / 70)), eps = 2e-4;
    const mI = boxBlur(I, w, h, r), mp = boxBlur(p, w, h, r), II = new Float32Array(n), Ip = new Float32Array(n);
    for (let i = 0; i < n; i++) { II[i] = I[i] * I[i]; Ip[i] = I[i] * p[i]; }
    const mII = boxBlur(II, w, h, r), mIp = boxBlur(Ip, w, h, r), a = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) { const va = mII[i] - mI[i] * mI[i], cov = mIp[i] - mI[i] * mp[i]; a[i] = cov / (va + eps); b[i] = mp[i] - a[i] * mI[i]; }
    const ma = boxBlur(a, w, h, r), mb = boxBlur(b, w, h, r), alpha = new Uint8Array(n);
    let kept = 0;
    for (let i = 0; i < n; i++) { let q = clamp(ma[i] * I[i] + mb[i], 0, 1); q = clamp((q - 0.3) / 0.4, 0, 1); q = q * q * (3 - 2 * q); alpha[i] = Math.round(q * 255); if (q > 0.5) kept++; }
    despeckle(alpha, w, h);
    return { alpha, removed: 1 - kept / n };
  }

  function applyAlpha(rgba, alpha) { for (let i = 0; i < alpha.length; i++) rgba[i * 4 + 3] = Math.min(rgba[i * 4 + 3], alpha[i]); return rgba; }
  /** Box around everything that isn't transparent. */
  function bbox(rgba, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return { x: 0, y: 0, w, h };
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  const api = { analyze, keyOut, keyPlan, meanAlpha, matteInput, matteToAlpha, applyAlpha, bbox, hasAlpha };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLCutout = api;
})(typeof self !== 'undefined' ? self : this);
