/* Doomscroll Lectures: graphs on the video's board.
   A script can ask for a graph with a line like
     GRAPH: y = x^2 - 4 ; y = 2x | x from -3 to 3 | points (2, 0), (-2, 0) "roots"
   The maths is read by a small parser of its own (numbers, x, pi, e, + - * / ^, brackets, sin cos tan sqrt ln log exp abs,
   "2x" and "3(x+1)" as products, plain LaTeX like \frac{1}{3}x^{3}). It never runs text as code: anything it doesn't
   know is refused and the scene simply has no graph. */
(function (root) {
  'use strict';
  const FUNCS = { sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, ln: Math.log, log: Math.log10, exp: Math.exp, abs: Math.abs, arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan };
  const CONSTS = { pi: Math.PI, e: Math.E };
  const NAMES = Object.keys(FUNCS).concat(Object.keys(CONSTS), ['x']).sort((a, b) => b.length - a.length);   // longest first: "exp" before "e"
  const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', 'ⁿ': 'n' };

  /* LaTeX and typography to plain ASCII maths */
  function plain(src) {
    let t = String(src || '');
    t = t.replace(/\$+/g, '').replace(/\\(?:left|right|displaystyle)\b/g, '').replace(/\\[,;:! ]|\\q?quad/g, ' ')
      .replace(/\\(?:cdot|times)\b/g, '*').replace(/\\div\b/g, '/').replace(/\\pi\b/g, 'pi').replace(/\\(sin|cos|tan|ln|log|exp|arcsin|arccos|arctan)\b/g, '$1');
    for (let i = 0; i < 8; i++) {
      const b = t;
      t = t.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1)/($2))').replace(/\\sqrt\s*\[([^\]]*)\]\s*\{([^{}]*)\}/g, '(($2)^(1/($1)))')
        .replace(/\\sqrt\s*\{([^{}]*)\}/g, 'sqrt($1)').replace(/\^\s*\{([^{}]*)\}/g, '^($1)').replace(/\{([^{}]*)\}/g, '($1)');
      if (t === b) break;
    }
    t = t.replace(/\\[a-zA-Z]+/g, ' \u0000 ');                                   // any other command: refuse below
    t = t.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻ⁿ]+/g, m => '^(' + [...m].map(c => SUP[c]).join('') + ')');
    t = t.replace(/[−‑–]/g, '-').replace(/[×·∙]/g, '*').replace(/÷/g, '/').replace(/π/g, 'pi').replace(/√/g, 'sqrt ');
    t = t.replace(/\|([^|]{1,60})\|/g, 'abs($1)');
    return t;
  }
  function tokenize(t) {
    const out = []; let i = 0;
    while (i < t.length) {
      const c = t[i];
      if (/\s/.test(c)) { i++; continue; }
      const num = /^(?:\d+\.?\d*|\.\d+)/.exec(t.slice(i));
      if (num) { out.push({ k: 'n', v: parseFloat(num[0]) }); i += num[0].length; continue; }
      if (/[a-zA-Z]/.test(c)) {
        const word = /^[a-zA-Z]+/.exec(t.slice(i))[0]; let j = 0;
        while (j < word.length) {                                              // "xsinx" -> x sin x; unknown letters -> refuse
          const name = NAMES.find(n => word.startsWith(n, j));
          if (!name) return null;
          out.push(FUNCS[name] ? { k: 'f', v: name } : name === 'x' ? { k: 'x' } : { k: 'n', v: CONSTS[name] }); j += name.length;
        }
        i += word.length; continue;
      }
      if ('+-*/^()'.includes(c)) { out.push({ k: c }); i++; continue; }
      return null;
    }
    return out;
  }
  /* recursive descent: sums, products (also unwritten ones: 2x, 3(x+1), x(x+1)), signs, powers (right to left) */
  function parse(toks) {
    let p = 0, depth = 0;
    const peek = () => toks[p], take = k => (toks[p] && toks[p].k === k ? toks[p++] : null);
    const startsPrimary = t => t && (t.k === 'n' || t.k === 'x' || t.k === 'f' || t.k === '(');
    function expr() { if (++depth > 40) throw 0; let a = term(); for (;;) { const t = peek(); if (t && (t.k === '+' || t.k === '-')) { p++; a = { op: t.k, a, b: term() }; } else break; } depth--; return a; }
    function term() { let a = unary(); for (;;) { const t = peek(); if (t && (t.k === '*' || t.k === '/')) { p++; a = { op: t.k, a, b: unary() }; } else if (startsPrimary(t)) a = { op: '*', a, b: power() }; else break; } return a; }
    function unary() { if (take('-')) return { op: 'neg', a: unary() }; if (take('+')) return unary(); return power(); }
    function power() { const base = primary(); if (take('^')) return { op: '^', a: base, b: unary() }; return base; }
    function primary() {
      const t = toks[p++]; if (!t) throw 0;
      if (t.k === 'n') return { v: t.v };
      if (t.k === 'x') return { x: 1 };
      if (t.k === 'f') { const arg = peek() && peek().k === '(' ? primary() : power(); return { fn: t.v, a: arg }; }
      if (t.k === '(') { const e = expr(); if (!take(')')) throw 0; return e; }
      throw 0;
    }
    const tree = expr(); if (p !== toks.length) throw 0; return tree;
  }
  function build(n) {
    if ('v' in n) { const v = n.v; return () => v; }
    if (n.x) return x => x;
    if (n.fn) { const f = FUNCS[n.fn], a = build(n.a); return x => f(a(x)); }
    const a = build(n.a);
    if (n.op === 'neg') return x => -a(x);
    const b = build(n.b);
    switch (n.op) { case '+': return x => a(x) + b(x); case '-': return x => a(x) - b(x); case '*': return x => a(x) * b(x); case '/': return x => a(x) / b(x); default: return x => Math.pow(a(x), b(x)); }
  }
  /** "x^2 - 4" -> a function of x, or null when it isn't maths this reader knows */
  function compile(src) {
    const t = plain(src);
    if (!t.trim() || t.length > 160 || t.includes('\u0000')) return null;
    const toks = tokenize(t);
    if (!toks || !toks.length || toks.length > 120) return null;
    let tree; try { tree = parse(toks); } catch (e) { return null; }
    const f = build(tree);
    return x => { const y = f(x); return Number.isFinite(y) ? y : NaN; };
  }
  const num = s => { const f = compile(s); const v = f ? f(0) : NaN; return Number.isFinite(v) ? v : null; };
  /** a GRAPH line -> { fns: [{ src, f }], x: [a, b], y: [c, d] | null, points: [[x, y, label?]] }, or null */
  function parseGraph(spec) {
    const parts = String(spec || '').split('|').map(s => s.trim()).filter(Boolean);
    if (!parts.length) return null;
    const fns = [];
    for (const raw of parts[0].split(/\s*;\s*/).slice(0, 2)) {
      const src = raw.replace(/^\s*(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\))\s*=\s*/i, '');
      if (/=/.test(src)) continue;
      const f = compile(src); if (f) fns.push({ src: src.trim().slice(0, 80), f });
    }
    if (!fns.length) return null;
    const RNG = v => new RegExp('(?:^|\\s)' + v + '\\s*(?:from|in|:|=)?\\s*\\[?\\s*(-?[\\d.]+\\s*(?:pi|π)?|-?(?:pi|π))\\s*(?:to|\\.\\.|,|–|—)\\s*(-?[\\d.]+\\s*(?:pi|π)?|-?(?:pi|π))\\s*\\]?', 'i');
    const BETWEEN = v => new RegExp('(-?[\\d.]+\\s*(?:pi|π)?)\\s*<=?\\s*' + v + '\\s*<=?\\s*(-?[\\d.]+\\s*(?:pi|π)?)', 'i');
    const range = (v) => {
      for (const s of parts.slice(1)) {
        const m = RNG(v).exec(s) || BETWEEN(v).exec(s);
        if (m) { const a = num(m[1]), b = num(m[2]); if (a != null && b != null && b > a && Math.abs(a) <= 1e4 && Math.abs(b) <= 1e4) return [a, b]; }
      }
      return null;
    };
    const x = range('x') || [-5, 5], y = range('y');
    const points = [];
    for (const s of parts.slice(1)) {
      if (!/point|mark|\(\s*-?[\d.]/i.test(s) || RNG('x').test(s) || RNG('y').test(s)) continue;
      const re = /\(\s*(-?[\d.]+(?:\/[\d.]+)?)\s*,\s*(-?[\d.]+(?:\/[\d.]+)?)\s*\)(?:\s*["“]([^"”]{1,24})["”])?/g; let m;
      while ((m = re.exec(s)) && points.length < 4) { const px = num(m[1]), py = num(m[2]); if (px != null && py != null) points.push(m[3] ? [px, py, m[3]] : [px, py]); }
    }
    const g = { fns, x, y, points };
    return fns.some(fn => sample(fn.f, x, 60).some(p => Number.isFinite(p[1]))) ? g : null;
  }
  function sample(f, x, n) { const out = []; for (let i = 0; i <= n; i++) { const xv = x[0] + (x[1] - x[0]) * i / n; out.push([xv, f(xv)]); } return out; }
  /** the y range to show: the whole curve, unless a few values shoot off (1/x near 0); then the bulk of it */
  function yRange(g) {
    if (g.y) return g.y;
    const ys = [];
    g.fns.forEach(fn => sample(fn.f, g.x, 240).forEach(p => { if (Number.isFinite(p[1])) ys.push(p[1]); }));
    g.points.forEach(p => ys.push(p[1]));
    if (!ys.length) return [-5, 5];
    ys.sort((a, b) => a - b);
    const q = r => ys[Math.min(ys.length - 1, Math.max(0, Math.round(r * (ys.length - 1))))];
    let lo = ys[0], hi = ys[ys.length - 1];
    if (hi - lo > 6 * Math.max(1e-9, q(0.9) - q(0.1))) { lo = q(0.05); hi = q(0.95); }
    g.points.forEach(p => { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); });
    if (lo > 0 && lo < (hi - lo) * 0.6) lo = 0;                                // show the x axis when it is near
    if (hi < 0 && -hi < (hi - lo) * 0.6) hi = 0;
    if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    const m = (hi - lo) * 0.08; return [lo - m, hi + m];
  }
  /** round-number ticks between a and b */
  function ticks(a, b, want = 6) {
    const span = b - a; if (!(span > 0)) return [];
    const raw = span / want, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map(k => k * mag).find(s => span / s <= want + 1) || 10 * mag;
    const out = []; for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : +v.toFixed(10));
    return out;
  }
  const fmt = v => { const r = Math.round(v * 100) / 100; return String(r).replace('-', '−'); };
  /** draw the graph into box {x, y, w, h} of canvas context g; progress 0..1 draws the curves from left to right */
  function draw(g, box, gr, progress, font) {
    const COLORS = ['#ffd23f', '#5ad1ff'], pad = { l: 70, r: 28, t: 28, b: 56 };
    const X = box.x + pad.l, Y = box.y + pad.t, Wd = box.w - pad.l - pad.r, Ht = box.h - pad.t - pad.b;
    const yr = yRange(gr), sx = v => X + (v - gr.x[0]) / (gr.x[1] - gr.x[0]) * Wd, sy = v => Y + Ht - (v - yr[0]) / (yr[1] - yr[0]) * Ht;
    g.save();
    g.fillStyle = '#16181d'; roundRect(g, box.x, box.y, box.w, box.h, 26); g.fill();
    g.beginPath(); g.rect(X, Y, Wd, Ht); g.clip();
    g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 2;
    const tx = ticks(gr.x[0], gr.x[1]), ty = ticks(yr[0], yr[1], 5);
    tx.forEach(v => { g.beginPath(); g.moveTo(sx(v), Y); g.lineTo(sx(v), Y + Ht); g.stroke(); });
    ty.forEach(v => { g.beginPath(); g.moveTo(X, sy(v)); g.lineTo(X + Wd, sy(v)); g.stroke(); });
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 3;
    if (yr[0] < 0 && yr[1] > 0) { g.beginPath(); g.moveTo(X, sy(0)); g.lineTo(X + Wd, sy(0)); g.stroke(); }
    if (gr.x[0] < 0 && gr.x[1] > 0) { g.beginPath(); g.moveTo(sx(0), Y); g.lineTo(sx(0), Y + Ht); g.stroke(); }
    const pr = Math.max(0, Math.min(1, progress)), xEnd = gr.x[0] + (gr.x[1] - gr.x[0]) * pr;
    gr.fns.forEach((fn, i) => {
      g.strokeStyle = COLORS[i % COLORS.length]; g.lineWidth = 7; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath(); let pen = false; const n = 320;
      for (let k = 0; k <= n; k++) {
        const xv = gr.x[0] + (gr.x[1] - gr.x[0]) * k / n; if (xv > xEnd) break;
        const yv = fn.f(xv), ok = Number.isFinite(yv) && yv > yr[0] - (yr[1] - yr[0]) * 2 && yv < yr[1] + (yr[1] - yr[0]) * 2;
        if (!ok) { pen = false; continue; }
        if (pen) g.lineTo(sx(xv), sy(yv)); else { g.moveTo(sx(xv), sy(yv)); pen = true; }
      }
      g.stroke();
    });
    if (pr > 0.85) gr.points.forEach(p => {
      if (p[0] < gr.x[0] || p[0] > gr.x[1] || p[1] < yr[0] || p[1] > yr[1]) return;
      g.fillStyle = '#e8336f'; g.beginPath(); g.arc(sx(p[0]), sy(p[1]), 13, 0, 7); g.fill();
      g.font = '700 34px ' + (font || 'sans-serif'); g.fillStyle = '#fff'; g.textBaseline = 'bottom';
      const label = p[2] || '(' + fmt(p[0]) + ', ' + fmt(p[1]) + ')', lw = g.measureText(label).width;
      g.fillText(label, Math.min(sx(p[0]) + 14, X + Wd - lw - 6), sy(p[1]) - 12);
    });
    g.restore();
    // tick labels outside the plot
    g.save(); g.font = '600 26px ' + (font || 'sans-serif'); g.fillStyle = 'rgba(255,255,255,.75)';
    g.textAlign = 'center'; g.textBaseline = 'top'; tx.forEach(v => g.fillText(fmt(v), sx(v), Y + Ht + 12));
    g.textAlign = 'right'; g.textBaseline = 'middle'; ty.forEach(v => g.fillText(fmt(v), X - 12, sy(v)));
    g.restore();
  }
  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

  const api = Object.freeze({ compile, parseGraph, yRange, ticks, draw, plain });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLPlot = api;
})(typeof self !== 'undefined' ? self : this);
