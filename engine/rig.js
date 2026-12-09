/* Yuki and Momo, animated (v8.6). The same pictures by sutemo, in parts (engine/character-art.js and
   engine/character-art-2.js: back hair, body, front hair, accessory, the eyes and the mouth of nine of the artist's faces,
   the marks), put together again for every frame:
   - blinking, with the artist's own eyes: half shut (Sleepy), shut (Smile 2), half shut; every 1.5 to 5.3 seconds,
     each character at her own times; a face whose eyes are already closed (Smile 2, Laugh) does not blink on top;
   - lip sync with six of her mouths: how open from the voice's loudness (or, with no voice to measure, syllable by
     syllable), and which mouth from the sound of the syllable being said, guessed from its spelling: round (oh:
     Sleepy, then Shocked), spread (ee: Smug, then Delighted) or open (aa: Sleepy, Delighted, then Laugh);
   - breathing, a slow sway, a small bounce on loud syllables, and back hair that swings around her crown, a little
     behind the sway; none of these with reduced motion (she still blinks and talks).
   Her canvas holds only what is never turned (body, front hair, face, accessory, marks), drawn straight and only
   when her face changes; the back hair is drawn underneath it where she is drawn, and the sway and breathing are
   applied there too, by the drawing that scales her anyway. Turning every part inside her canvas cost about six
   milliseconds a frame each, on a computer drawing without a graphics card. The one listening is not greyed out, as
   in the founder's pick: the still pictures' dimming turned pale skin grey-green, and her mouth and bounce already
   show who is talking.
   Everything depends only on the time and what is said, never on chance, so an exported video shows exactly what
   playback would, and the same video exported twice is the same frame for frame. */
(function (root) {
  'use strict';
  const RAD = Math.PI / 180;
  const BOB = 9;                  // how far up a loud syllable lifts her (pixels of her picture)
  const HOLD = 0.06;              // a new mouth stays at least this long (two frames of a video), so nothing flickers
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  // a small integer hash: the same numbers always give the same "random" answer, from 0 up to 1
  function hash(a, b) {
    let h = Math.imul(a | 0, 374761393) ^ Math.imul((b | 0) + 0x9e3779b9, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }

  /* ---- the sound of each syllable, from the spelling ---- */
  const ACCENTED = { 'à': 'aa', 'á': 'aa', 'â': 'aa', 'ã': 'aa', 'ā': 'aa', 'æ': 'aa', 'ä': 'ee', 'å': 'oh', 'è': 'ee', 'é': 'ee', 'ê': 'ee', 'ë': 'ee',
    'ē': 'ee', 'ì': 'ee', 'í': 'ee', 'î': 'ee', 'ï': 'ee', 'ī': 'ee', 'ò': 'oh', 'ó': 'oh', 'ô': 'oh', 'õ': 'oh', 'ō': 'oh', 'ö': 'oh', 'ø': 'oh',
    'œ': 'oh', 'ù': 'oh', 'ú': 'oh', 'û': 'oh', 'ü': 'oh', 'ū': 'oh', 'ý': 'ee', 'ÿ': 'ee',
    'а': 'aa', 'я': 'aa', 'е': 'ee', 'ё': 'oh', 'э': 'ee', 'и': 'ee', 'ы': 'ee', 'о': 'oh', 'у': 'oh', 'ю': 'oh',
    'α': 'aa', 'ά': 'aa', 'ε': 'ee', 'έ': 'ee', 'η': 'ee', 'ή': 'ee', 'ι': 'ee', 'ί': 'ee', 'υ': 'ee', 'ύ': 'ee', 'ο': 'oh', 'ό': 'oh', 'ω': 'oh', 'ώ': 'oh' };
  const DIGIT = ['ee', 'aa', 'oh', 'ee', 'oh', 'aa', 'ee', 'ee', 'ee', 'aa'];     // zero, one, two, three…
  const isVowel = ch => 'aeiouy'.includes(ch) || ch in ACCENTED;
  const ONE_PER_SIGN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  const cache = new Map();
  function soundOf(c, next, after, magic, final, only, word) {
    const a = ACCENTED[c[0]]; if (a) return a;
    if (c.length > 1) {
      const d = c.slice(0, 2);
      if (/^(?:oo|ou|oa|oe|ue|ui|eu|au|oy|oi|uo)$/.test(d)) return 'oh';
      if (d === 'ie' && final && only) return 'aa';                     // pie, tie, lie
      if (/^(?:ee|ea|ie|ei|ey|ai|ay|ae)$/.test(d)) return 'ee';
      return soundOf(c[0], c[1], '', false, false, only, word);
    }
    if (next === 'w' && c !== 'i') return 'oh';                        // how, saw, new, know
    switch (c) {
      case 'a': return magic ? 'ee' : 'aa';                            // make / cat, car, father
      case 'e': return 'ee';
      case 'i': return magic || word === 'i' || after.startsWith('gh') || /^(?:nd|ld)/.test(after) ? 'aa' : 'ee';   // time, I, night, find / it
      case 'o': return final || magic || next === 'r' || /^(?:ld|st)/.test(after) ? 'oh' : 'aa';   // go, home, for, old / hot
      case 'u': return final || magic || /^(?:ll|sh)/.test(after) ? 'oh' : next === 'r' ? 'ee' : 'aa';   // use, full / turn / but
      case 'y': return only ? 'aa' : 'ee';                             // my / happy
    }
    return 'aa';
  }
  function syllables(word) {
    const key = String(word == null ? '' : word);
    const hit = cache.get(key); if (hit) return hit;
    const w = key.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
    let out = [];
    if (ONE_PER_SIGN.test(w)) out = [...w].map(ch => ONE_PER_SIGN.test(ch) ? ['aa', 'ee', 'oh'][Math.floor(hash(ch.codePointAt(0), 5) * 3)] : DIGIT[+ch] || null).filter(Boolean);
    else if (w) {
      const s = w.replace(/qu/g, 'q').replace(/^y(?=[aeiou])/, 'j');
      const parts = [];
      for (let i = 0; i < s.length;) {
        if (/\p{N}/u.test(s[i])) { parts.push({ digit: s[i] }); i++; continue; }
        if (!isVowel(s[i])) { i++; continue; }
        let j = i; while (j < s.length && isVowel(s[j]) && !(j > i && s[j] === 'y' && j + 1 < s.length && isVowel(s[j + 1]))) j++;
        parts.push({ c: s.slice(i, j), at: i, end: j }); i = j;
      }
      const vowels = parts.filter(p => p.c);
      let magicAt = -1;
      // a silent final e (make, times, named) is no syllable of its own; the vowel before it says its name
      const last = vowels[vowels.length - 1];
      if (vowels.length > 1 && last.c === 'e' && last.at > 0 && !isVowel(s[last.at - 1])) {
        const tail = s.slice(last.end), before = s[last.at - 1], prevV = vowels[vowels.length - 2];
        const silent = tail === '' ? !(before === 'l' && last.at > 1 && !isVowel(s[last.at - 2])) : (/^[sd]$/.test(tail) && !'tdsxzcgh'.includes(before));
        if (silent) { if (last.at - prevV.end === 1) magicAt = prevV.at; parts.splice(parts.indexOf(last), 1); }
      }
      const only = parts.filter(p => p.c).length === 1;
      for (const p of parts) {
        if (p.digit) { out.push(DIGIT[+p.digit] || 'aa'); continue; }
        const after = s.slice(p.end);
        out.push(soundOf(p.c, s[p.end] || '', after, p.at === magicAt, p.end === s.length, only, w));
      }
      if (!out.length && /\p{L}/u.test(w)) out = ['oh'];               // hmm, shh: lips together, a little round
    }
    if (cache.size > 800) cache.delete(cache.keys().next().value);
    cache.set(key, out);
    return out;
  }
  function shapeAt(word, frac) {
    const s = syllables(word); if (!s.length) return 'aa';
    return s[clamp(Math.floor((+frac || 0) * s.length), 0, s.length - 1)];
  }

  /* ---- which of her faces ---- */
  function mouthFor(open, sound, rest) {
    if (!(open >= 0.15)) return rest;
    if (sound === 'oh') return open < 0.5 ? 'Sleepy' : 'Shocked';
    if (sound === 'ee') return open < 0.5 ? 'Smug' : 'Delighted';
    return open < 0.35 ? 'Sleepy' : open < 0.82 ? 'Delighted' : 'Laugh';
  }
  function eyesFor(blink, eyes, closed) {
    if (closed && closed.indexOf(eyes) >= 0) return eyes;
    return blink >= 0.9 ? 'Smile 2' : blink >= 0.4 ? 'Sleepy' : eyes;
  }
  // one blink in every 3.4 seconds, somewhere in its first 2.2: half shut, shut, half shut, in about a sixth of a second
  function blinkAt(t, seed) {
    t = +t; if (!isFinite(t)) return 0;
    const c = Math.floor(t / 3.4), d = t - (c * 3.4 + 0.3 + 1.9 * hash(c, seed));
    return d < 0 || d >= 0.17 ? 0 : d < 0.045 ? 0.55 : d < 0.125 ? 1 : 0.45;
  }
  // the voice's loudness (an export's per-frame level, or the player's meter) -> how open, 0 to 1
  function openFromLevel(level) { const o = (level - 0.03) / 0.14; return o > 0 ? (o < 1 ? o : 1) : 0; }
  // with no voice to measure: each syllable opens and closes again
  function bump(frac, n) {
    n = Math.max(1, n | 0); const x = clamp(+frac || 0, 0, 1) * n, ph = x - Math.floor(x);
    return 0.75 * Math.pow(Math.max(0, Math.sin(Math.PI * ph)), 0.7);
  }
  const sway = (t, phase) => 0.55 * Math.sin(2 * Math.PI * 0.16 * t + phase);           // degrees
  const breath = (t, phase) => 1 + 0.006 * Math.sin(2 * Math.PI * 0.27 * t + phase);
  const hairSwing = (t, phase, amp) => amp * Math.sin(2 * Math.PI * 0.42 * t + phase);   // degrees

  /* ---- one character: her parts, her canvas, her frame ---- */
  function create(art, opts) {
    const r = art && art.rig; if (!r || r.v !== 1) return null;
    opts = opts || {};
    const makeCanvas = opts.canvas || ((w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; });
    const makeImage = opts.image || (() => new Image());
    const W = art.w, H = art.h, m = art.m || { x: 0, y: 0, w: W, h: H, iw: W, ih: H };
    const canvas = makeCanvas(W, H), ctx = canvas.getContext('2d');
    // placed like her still pictures: the same size, figure box, face and pointer start
    canvas._bust = art.bust !== false;
    canvas._m = Object.assign({}, m);
    canvas._head = art.head ? Object.assign({}, art.head) : null;
    canvas._tip = Array.isArray(art.tip) ? art.tip.slice() : null;
    const seed = [...String(art.name || '')].reduce((h, ch) => (Math.imul(h, 31) + ch.codePointAt(0)) | 0, 7);
    const phase = +r.phase || 0, amp = +r.hair || 0, pv = r.pivot || [m.x + m.w / 2, m.y];
    const inst = { ready: false, canvas, seed, last: null };
    const parts = { layers: {}, eyes: {}, mouths: {}, marks: {} };
    let left = 0;
    for (const g of Object.keys(parts)) for (const k of Object.keys(r[g] || {})) {
      const p = r[g][k], im = makeImage(); left++;
      im.onload = () => { if (--left === 0) inst.ready = true; };
      im.onerror = () => { left = Infinity; };                          // never ready: her still pictures stay
      im.src = p.src;
      parts[g][k] = { im, x: p.x, y: p.y, w: p.w, h: p.h };
    }
    const st = { last: null, b: 0, sw: null, mouth: null, mouthAt: -1e9, hair: 0, key: null };
    inst.reset = () => { st.last = null; };
    const put = p => { if (p) ctx.drawImage(p.im, p.x, p.y, p.w, p.h); };
    // the back hair, under her canvas where she is drawn: g is set up so that her canvas would be drawn at (ox, oy)
    // and scaled by sc; the hair turns about her crown
    canvas._under = (g, ox, oy, sc) => {
      const B = parts.layers.back; if (!B) return;
      const px = ox + pv[0] * sc, py = oy + pv[1] * sc;
      g.save(); g.translate(px, py); g.rotate(-st.hair * RAD); g.translate(-px, -py);
      g.drawImage(B.im, ox + B.x * sc, oy + B.y * sc, B.w * sc, B.h * sc); g.restore();
    };
    inst.frame = o => {
      const t = +o.t || 0;
      if (st.last == null || t < st.last - 1e-6 || t - st.last > 1) { st.b = 0; st.sw = null; st.mouth = null; st.mouthAt = -1e9; st.last = t; }
      const dt = clamp(t - st.last, 0, 0.25); st.last = t;
      const mood = (r.moods && (r.moods[o.mood] || r.moods.idle)) || ['Smile', 'Smile', []];
      const restMouth = parts.mouths[mood[1]] ? mood[1] : Object.keys(parts.mouths)[0];
      const talking = !!o.talking;
      const open = !talking ? 0 : o.level == null ? bump(o.frac, syllables(o.word).length) : openFromLevel(o.level);
      let want = talking && o.mouthAnim !== false ? mouthFor(open, shapeAt(o.word, o.frac), restMouth) : restMouth;
      if (!parts.mouths[want]) want = restMouth;
      if (st.mouth == null || (want !== st.mouth && t - st.mouthAt >= HOLD - 1e-9)) { st.mouth = want; st.mouthAt = t; }
      st.b += ((talking ? open : 0) - st.b) * (1 - Math.pow(0.7, dt / 0.04));
      const blink = blinkAt(t, seed);
      let eyes = eyesFor(blink, mood[0], r.closed || []); if (!parts.eyes[eyes]) eyes = parts.eyes[mood[0]] ? mood[0] : Object.keys(parts.eyes)[0];
      let sw = 0, br = 1, hair = 0, bob = 0;
      if (!o.reduce) {
        sw = sway(t, phase) + (talking ? 0.8 * st.b : 0);
        if (st.sw == null) st.sw = sw;
        st.sw += (sw - st.sw) * (1 - Math.pow(0.85, dt / 0.04));         // the hair follows the sway a little later
        hair = hairSwing(t, phase, amp) + 2.2 * (sw - st.sw);
        br = breath(t, phase); bob = -BOB * st.b;
      } else st.sw = null;
      st.hair = hair;
      // as the artist stacked them, above the back hair: body, front hair, eyes, mouth, accessory; then the mood's marks
      const marks = (mood[2] || []).filter(k => parts.marks[k]), key = eyes + '|' + st.mouth + '|' + marks.join(',');
      if (key !== st.key || !inst.ready) {
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
        put(parts.layers.body); put(parts.layers.front); put(parts.eyes[eyes]); put(parts.mouths[st.mouth]); put(parts.layers.acc);
        marks.forEach(k => put(parts.marks[k]));
        st.key = inst.ready ? key : null;
      }
      return (inst.last = { eyes, mouth: st.mouth, marks, open, blink, bob, sway: sw, breath: br, hair, talking });
    };
    return inst;
  }

  root.DSL_RIG = { version: 1, syllables, shapeAt, mouthFor, eyesFor, blinkAt, openFromLevel, bump, sway, breath, hairSwing, create };
})(typeof window !== 'undefined' ? window : this);
