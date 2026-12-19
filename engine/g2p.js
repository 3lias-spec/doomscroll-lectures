/* Text -> phonemes for the Kokoro voices (American English).
   A compact JavaScript port of the dictionary rules in misaki (hexgrad/misaki, Apache-2.0), using its
   us_gold.json / us_silver.json lexicons, plus the small spelling-to-sound network from g2p_en
   (Kyubyong Park, Apache-2.0) for words that are in neither dictionary. No network access, no eval. */
(function (root) {
  'use strict';
  const VOWELS = new Set([...'AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ']);
  const CONSONANTS = new Set([...'bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ']);
  const US_TAUS = new Set([...'AIOWYiuæɑəɛɪɹʊʌ']);
  const DIPHTHONGS = new Set([...'AIOQWYʤʧ']);
  const PRIMARY = 'ˈ', SECONDARY = 'ˌ';
  const PUNCTS = new Set([...';:,.!?—…"“”']);
  const NON_QUOTE_PUNCTS = new Set([...';:,.!?—…']);
  const SYMBOLS = { '%': 'percent', '&': 'and', '+': 'plus', '@': 'at' };
  const has = (s, set) => { for (const c of s) if (set.has(c)) return true; return false; };
  const isLower = w => w === w.toLowerCase(), isUpper = w => w === w.toUpperCase();
  const cap = w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const isAlpha = w => /^[A-Za-z]+$/.test(w);
  const lexOrd = w => /^['A-Za-z-]+$/.test(w);

  function applyStress(ps, stress) {
    if (ps == null || stress == null) return ps;
    const restress = s => {
      const arr = [...s].map((p, i) => [i, p]);
      arr.forEach((it, i) => { if (it[1] === PRIMARY || it[1] === SECONDARY) { for (let j = i; j < arr.length; j++) if (VOWELS.has(arr[j][1])) { it[0] = j - 0.5; break; } } });
      return arr.sort((a, b) => a[0] - b[0]).map(x => x[1]).join('');
    };
    const hasP = ps.includes(PRIMARY), hasS = ps.includes(SECONDARY);
    if (stress < -1) return ps.split(PRIMARY).join('').split(SECONDARY).join('');
    if (stress === -1 || ((stress === 0 || stress === -0.5) && hasP)) return ps.split(SECONDARY).join('').split(PRIMARY).join(SECONDARY);
    if ((stress === 0 || stress === 0.5 || stress === 1) && !hasP && !hasS) return has(ps, VOWELS) ? restress(SECONDARY + ps) : ps;
    if (stress >= 1 && !hasP && hasS) return ps.split(SECONDARY).join(PRIMARY);
    if (stress > 1 && !hasP && !hasS) return has(ps, VOWELS) ? restress(PRIMARY + ps) : ps;
    return ps;
  }
  const stressWeight = ps => { let n = 0; for (const c of ps || '') n += DIPHTHONGS.has(c) ? 2 : 1; return n; };

  /* ---- numbers to words ---- */
  const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];
  function below1000(n) {
    const out = [];
    if (n >= 100) { out.push(ONES[Math.floor(n / 100)], 'hundred'); n %= 100; }
    if (n >= 20) { out.push(TENS[Math.floor(n / 10)]); if (n % 10) out.push(ONES[n % 10]); }
    else if (n > 0 || !out.length) out.push(ONES[n]);
    return out;
  }
  function cardinal(n) {
    if (!isFinite(n) || n > 999999999999999) return String(n).split('').map(d => ONES[+d] || '').filter(Boolean);
    n = Math.floor(Math.abs(n)); if (n === 0) return ['zero'];
    const groups = []; while (n > 0) { groups.push(n % 1000); n = Math.floor(n / 1000); }
    const out = [];
    for (let i = groups.length - 1; i >= 0; i--) if (groups[i]) { out.push(...below1000(groups[i])); if (SCALES[i]) out.push(SCALES[i]); }
    return out;
  }
  const ORD = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
  function ordinal(n) {
    const w = cardinal(n), last = w[w.length - 1];
    w[w.length - 1] = ORD[last] || (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last + 'th');
    return w;
  }
  function year(n) {
    if (n < 1100 || n > 2099 || n % 1000 === 0 || (n >= 2000 && n < 2010)) return cardinal(n);
    const a = Math.floor(n / 100), b = n % 100;
    if (b === 0) return [...below1000(a), 'hundred'];
    return [...below1000(a), ...(b < 10 ? ['oh', ONES[b]] : below1000(b))];
  }

  /* ---- spelling-to-sound network for unknown words (ARPAbet out) ---- */
  const GRAPHEMES = ['<pad>', '<unk>', '</s>', ...'abcdefghijklmnopqrstuvwxyz'];
  const ARPA = ['<pad>', '<unk>', '<s>', '</s>', 'AA0', 'AA1', 'AA2', 'AE0', 'AE1', 'AE2', 'AH0', 'AH1', 'AH2', 'AO0', 'AO1', 'AO2', 'AW0', 'AW1', 'AW2', 'AY0', 'AY1', 'AY2', 'B', 'CH', 'D', 'DH', 'EH0', 'EH1', 'EH2', 'ER0', 'ER1', 'ER2', 'EY0', 'EY1', 'EY2', 'F', 'G', 'HH', 'IH0', 'IH1', 'IH2', 'IY0', 'IY1', 'IY2', 'JH', 'K', 'L', 'M', 'N', 'NG', 'OW0', 'OW1', 'OW2', 'OY0', 'OY1', 'OY2', 'P', 'R', 'S', 'SH', 'T', 'TH', 'UH0', 'UH1', 'UH2', 'UW', 'UW0', 'UW1', 'UW2', 'V', 'W', 'Y', 'Z', 'ZH'];
  const ARPA_V = { AA: 'ɑ', AE: 'æ', AO: 'ɔ', AW: 'W', AY: 'I', EH: 'ɛ', EY: 'A', IH: 'ɪ', IY: 'i', OW: 'O', OY: 'Y', UH: 'ʊ', UW: 'u' };
  const ARPA_C = { B: 'b', CH: 'ʧ', D: 'd', DH: 'ð', F: 'f', G: 'ɡ', HH: 'h', JH: 'ʤ', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'ŋ', P: 'p', R: 'ɹ', S: 's', SH: 'ʃ', T: 't', TH: 'θ', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ' };
  function arpaToPhones(arpa) {
    let out = '', sawPrimary = false;
    for (const a of arpa) {
      const m = /^([A-Z]+)([012])?$/.exec(a); if (!m) continue;
      const base = m[1], st = m[2];
      if (ARPA_C[base]) { out += ARPA_C[base]; continue; }
      let v;
      if (base === 'AH') v = st === '0' ? 'ə' : 'ʌ';
      else if (base === 'ER') v = st === '0' ? 'əɹ' : 'ɜɹ';
      else v = ARPA_V[base];
      if (!v) continue;
      if (st === '1' && !sawPrimary) { out += PRIMARY; sawPrimary = true; } else if (st === '2' || st === '1') out += SECONDARY;
      out += v;
    }
    if (!sawPrimary && out.includes(SECONDARY)) out = out.replace(SECONDARY, PRIMARY);
    // American flap: t between a vowel (or r) and an unstressed vowel
    out = out.replace(/([AIOWYiuæɑɔəɛɪʊʌɹ])t(?=[əɪi])/g, '$1ɾ');
    return out;
  }
  function makeOov(w) {
    if (!w) return null;
    const dec = (o) => {
      const bin = atob(o.b64), n = bin.length >> 1, out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const h = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8), s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
        out[i] = e === 0 ? s * f * 5.960464477539063e-8 : e === 31 ? (f ? NaN : s * Infinity) : s * (1 + f / 1024) * Math.pow(2, e - 15);
      }
      return out;
    };
    const P = {}; for (const k of Object.keys(w)) P[k] = { a: dec(w[k]), s: w[k].shape };
    const H = P.enc_w_hh.s[1];
    const matvec = (W, x, b) => { const [r, c] = W.s, out = new Float32Array(r); for (let i = 0; i < r; i++) { let s = b ? b.a[i] : 0; const o = i * c; for (let j = 0; j < c; j++) s += W.a[o + j] * x[j]; out[i] = s; } return out; };
    const sig = x => 1 / (1 + Math.exp(-x));
    const cell = (x, h, wih, whh, bih, bhh) => {
      const a = matvec(wih, x, bih), b = matvec(whh, h, bhh), out = new Float32Array(H);
      for (let i = 0; i < H; i++) { const r = sig(a[i] + b[i]), z = sig(a[H + i] + b[H + i]), n = Math.tanh(a[2 * H + i] + r * b[2 * H + i]); out[i] = (1 - z) * n + z * h[i]; }
      return out;
    };
    const row = (E, i) => E.a.subarray(i * E.s[1], (i + 1) * E.s[1]);
    return function predict(word) {
      word = word.toLowerCase().replace(/[^a-z]/g, '').slice(0, 30); if (!word) return [];
      let h = new Float32Array(H);
      for (const ch of [...word, '</s>']) { const gi = GRAPHEMES.indexOf(ch); h = cell(row(P.enc_emb, gi < 0 ? 1 : gi), h, P.enc_w_ih, P.enc_w_hh, P.enc_b_ih, P.enc_b_hh); }
      let d = row(P.dec_emb, 2); const out = [];
      for (let i = 0; i < 24; i++) {
        h = cell(d, h, P.dec_w_ih, P.dec_w_hh, P.dec_b_ih, P.dec_b_hh);
        const logits = matvec(P.fc_w, h, P.fc_b); let best = 0; for (let k = 1; k < logits.length; k++) if (logits[k] > logits[best]) best = k;
        if (best === 3) break;
        out.push(ARPA[best]); d = row(P.dec_emb, best);
      }
      return out;
    };
  }

  /* ---- light part-of-speech guess for words whose pronunciation depends on it (read, use, live, close...) ---- */
  const BEFORE_VERB = new Set(['to', 'will', 'would', 'can', 'could', 'should', 'must', 'may', 'might', 'shall', "don't", "doesn't", "didn't", "won't", "can't", 'cannot', 'i', 'you', 'we', 'they', 'not', 'please', "let's", 'never', 'always', 'also']);
  const BEFORE_NOUN = new Set(['the', 'a', 'an', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'each', 'every', 'some', 'any', 'no', 'of', 'in', 'on', 'at', 'for', 'with', 'one', 'two', 'three', 'first', 'second', 'which', 'what']);
  const LETTER_A_NEXT = new Set(['squared', 'cubed', 'plus', 'minus', 'times', 'equals', 'over', 'divided', 'is', 'and', 'or', 'to', 'sub', 'bar', 'hat', 'dot', 'prime', 'union', 'intersect', 'given']);
  // after these the letter A: "vitamin a", "angle a", "side a"; after these only before "of", "lies", "has" or "was":
  // "point a lies on…", "part a of…", but "is called a reaction", "type a word", "plan a trip" keep the word. After
  // "of", "from", "by", "and", "times" or "plus" it is the letter only at the end of a clause or before a variable or an
  // operator ("divide by a.", "from a to b"): before v8.7 "the end of a war" and "a cat and a dog" were said with "AY".
  const LETTER_A_NOUN = new Set(['side', 'sides', 'angle', 'letter', 'vitamin', 'option', 'variable']);
  const LETTER_A_LABEL = new Set(['point', 'plan', 'type', 'part', 'grade', 'call', 'called', 'value']);

  /* British spellings the American dictionaries don't have ("decolonisation" was read "deco-lo-ni-si-an"). A spelling
     is tried only when the dictionary doesn't know the word, and kept only when it knows the American one, so these
     rules can't invent a word. */
  const UK = [[/isation(s?)$/, 'ization$1'], [/is(e|es|ed|ing|er|ers|able)$/, 'iz$1'], [/ys(e|es|ed|ing|er|ers)$/, 'yz$1'], [/our/g, 'or'],
    [/([^aeiou])re(s?)$/, '$1er$2'], [/([^aeiou])r(ed|ing)$/, '$1er$2'], [/ence(s?)$/, 'ense$1'], [/ogue(s?)$/, 'og$1'], [/([aeiou])ll(ed|ing|er|ers|ery)$/, '$1l$2'],
    [/mme(s?)$/, 'm$1'], [/ae/g, 'e'], [/oe/g, 'e'], [/yre(s?)$/, 'ire$1'], [/ould(s|ed|ing|y)?$/, 'old$1'], [/ellery$/, 'elry'],
    [/ise(s|d)?$/, 'ice$1'], [/([^l])l(s|ment|ments)?$/, '$1ll$2'], [/ilful/, 'illful'], [/^grey/, 'gray'], [/^sceptic/, 'skeptic'], [/^pyjama/, 'pajama'],
    [/^plough/, 'plow'], [/^storey/, 'story'], [/^cheque/, 'check'], [/^draught/, 'draft']];
  function americanSpellings(word) {
    const low = word.toLowerCase(), out = new Set(); let all = low;
    for (const [re, to] of UK) { re.lastIndex = 0; if (!re.test(low)) continue; re.lastIndex = 0; out.add(low.replace(re, to)); all = all.replace(re, to); }
    out.add(all); out.delete(low);
    return [...out];
  }
  /* How every voice should read a line, whatever engine speaks it: a range of years or numbers is "to" ("till"), never
     "minus" ("1968-1973", "1914–18", "the 1960s–1970s", "pages 10-12"; "between 1968 and 1973"), and "Mhm"/"Mm-hm", which voices read as "mum",
     becomes "uh-huh" ("jaha"). In a sum (with =, +, × …) a dash stays a minus. */
  const DASH = '\\s*[-‐‑–—]\\s*';
  const DECADES = new RegExp('\\b(\\d{1,3}0s)' + DASH + '(?=\\d{1,3}0s\\b)', 'g');
  const BETWEEN = new RegExp('\\b(between|mellan)\\s+(\\d{1,4})' + DASH + '(\\d{1,4})\\b(?![.,]\\d|' + DASH + '\\d)', 'gi');
  const RANGE = new RegExp('\\b(\\d{1,4})' + DASH + '(\\d{1,4})\\b(?![.,]\\d|' + DASH + '\\d)', 'g');
  function speech(text, lang) {
    let t = String(text == null ? '' : text);
    const sv = lang === 'sv', to = sv ? ' till ' : ' to ';
    t = t.replace(/\b(m+)[- ]?(h+)(m+)\b/gi, m => { const r = sv ? 'jaha' : 'uh-huh'; return /^[A-Z]/.test(m) ? r[0].toUpperCase() + r.slice(1) : r; });
    if (/[=+×÷*\/^<>≤≥≈≠√²³]/.test(t)) return t;
    const up = (a, b) => (a.length === 4 && b.length === 2 ? +(a.slice(0, 2) + b) : +b) > +a;
    return t.replace(BETWEEN, (m, w, a, b) => up(a, b) ? w + ' ' + a + (sv ? ' och ' : ' and ') + b : m)
      .replace(DECADES, '$1' + to).replace(RANGE, (m, a, b) => up(a, b) ? a + to + b : m);
  }
  /* the maths reading every voice shares (engine/aiprompt.js spoken(): "dxdt" is "d x by d t", "9.8 m/s²" "9.8 metres per
     second squared"); it includes the rules above. Lines the writers already read come back unchanged. */
  function reading(text, lang) {
    let A = null;
    try { A = typeof module !== 'undefined' && module.exports ? require('./aiprompt.js') : root.DSLAiPrompt; } catch (e) { A = null; }
    return A && A.spoken ? A.spoken(text, lang) : speech(text, lang);
  }
  function create(data) {
    const golds = data.gold, silvers = data.silver, predict = makeOov(data.oov);
    const get = (d, w) => {
      if (Object.prototype.hasOwnProperty.call(d, w)) return d[w];
      if (w.length < 2) return undefined;
      if (isLower(w)) { const c = cap(w); if (c !== w && Object.prototype.hasOwnProperty.call(d, c)) return d[c]; }
      else if (w === cap(w)) { const l = w.toLowerCase(); if (Object.prototype.hasOwnProperty.call(d, l)) return d[l]; }
      return undefined;
    };
    const inG = w => get(golds, w) !== undefined, inS = w => get(silvers, w) !== undefined;
    const parent = t => t == null ? t : t.startsWith('VB') ? 'VERB' : t.startsWith('NN') ? 'NOUN' : (t.startsWith('ADV') || t.startsWith('RB')) ? 'ADV' : (t.startsWith('ADJ') || t.startsWith('JJ')) ? 'ADJ' : t;

    function getNNP(word) {
      const ps = []; for (const c of word) if (/[A-Za-z]/.test(c)) { const p = get(golds, c.toUpperCase()); if (typeof p !== 'string') return null; ps.push(p); }
      if (!ps.length) return null;
      const s = applyStress(ps.join(''), 0), i = s.lastIndexOf(SECONDARY);
      return i < 0 ? s : s.slice(0, i) + PRIMARY + s.slice(i + 1);
    }
    function lookup(word, tag, stress, ctx) {
      let isNNP = null;
      if (isUpper(word) && !inG(word)) { word = word.toLowerCase(); isNNP = tag === 'NNP'; }
      let ps = get(golds, word);
      if (ps === undefined && !isNNP) ps = get(silvers, word);
      if (ps && typeof ps === 'object') {
        if (ctx && ctx.futureVowel === null && 'None' in ps) tag = 'None';
        else if (!(tag in ps)) tag = parent(tag);
        ps = (tag in ps) ? ps[tag] : ps.DEFAULT;
      }
      if (ps == null || (isNNP && !ps.includes(PRIMARY))) { const n = getNNP(word); if (n != null) return n; }
      return ps == null ? null : applyStress(ps, stress);
    }
    function special(word, tag, stress, ctx) {
      if (SYMBOLS[word]) return lookup(SYMBOLS[word], null, null, ctx);
      if (word.replace(/^\.+|\.+$/g, '').includes('.') && isAlpha(word.split('.').join('')) && Math.max(...word.split('.').map(x => x.length)) < 3) return getNNP(word);
      if (word === 'a' || (word === 'A' && tag === 'DT')) return 'ɐ';
      if (word === 'am' || word === 'Am' || word === 'AM') return (ctx.futureVowel === null || word !== 'am' || (stress && stress > 0)) ? lookup('am', null, null, ctx) : 'ɐm';
      if (word === 'an' || word === 'An') return 'ɐn';
      if (word === 'I') return SECONDARY + 'I';
      if (word === 'to' || word === 'To') return ctx.futureVowel === null ? get(golds, 'to') : ctx.futureVowel ? 'tʊ' : 'tə';
      if (word === 'the' || word === 'The') return ctx.futureVowel === true ? 'ði' : 'ðə';
      if (/^vs\.?$/i.test(word)) return lookup('versus', null, null, ctx);
      if (word === 'used' || word === 'Used' || word === 'USED') { const u = get(golds, 'used'); return (ctx.futureTo && u.VBD) ? u.VBD : u.DEFAULT; }
      return null;
    }
    function isKnown(word) {
      if (inG(word) || SYMBOLS[word] || inS(word)) return true;
      if (!isAlpha(word)) return false;
      if (word.length === 1) return true;
      if (isUpper(word) && inG(word.toLowerCase())) return true;
      return word.slice(1) === word.slice(1).toUpperCase();
    }
    const _s = stem => !stem ? null : 'ptkfθ'.includes(stem.slice(-1)) ? stem + 's' : 'szʃʒʧʤ'.includes(stem.slice(-1)) ? stem + 'ᵻz' : stem + 'z';
    function _ed(stem) {
      if (!stem) return null; const l = stem.slice(-1);
      if ('pkfθʃsʧ'.includes(l)) return stem + 't';
      if (l === 'd') return stem + 'ᵻd';
      if (l !== 't') return stem + 'd';
      if (stem.length < 2) return stem + 'ɪd';
      if (US_TAUS.has(stem.slice(-2, -1))) return stem.slice(0, -1) + 'ɾᵻd';
      return stem + 'ᵻd';
    }
    function _ing(stem) {
      if (!stem) return null;
      if (stem.length > 1 && stem.slice(-1) === 't' && US_TAUS.has(stem.slice(-2, -1))) return stem.slice(0, -1) + 'ɾɪŋ';
      return stem + 'ɪŋ';
    }
    function stemS(word, tag, stress, ctx) {
      let stem;
      if (word.length > 2 && word.endsWith('s') && !word.endsWith('ss') && isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
      else if ((word.endsWith("'s") || (word.length > 4 && word.endsWith('es'))) && isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
      else if (word.length > 4 && word.endsWith('ies') && isKnown(word.slice(0, -3) + 'y')) stem = word.slice(0, -3) + 'y';
      else return null;
      return _s(lookup(stem, tag, stress, ctx));
    }
    function stemEd(word, tag, stress, ctx) {
      let stem;
      if (word.endsWith('d') && !word.endsWith('dd') && isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
      else if (word.endsWith('ed') && !word.endsWith('eed') && isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
      else return null;
      return _ed(lookup(stem, tag, stress, ctx));
    }
    function stemIng(word, tag, stress, ctx) {
      let stem;
      if (word.endsWith('ing') && isKnown(word.slice(0, -3))) stem = word.slice(0, -3);
      else if (word.endsWith('ing') && isKnown(word.slice(0, -3) + 'e')) stem = word.slice(0, -3) + 'e';
      else if (/([bcdgklmnprstvxz])\1ing$|cking$/.test(word) && isKnown(word.slice(0, -4))) stem = word.slice(0, -4);
      else return null;
      return _ing(lookup(stem, tag, stress, ctx));
    }
    function getWord(word, tag, stress, ctx) {
      let ps = special(word, tag, stress, ctx); if (ps != null) return ps;
      if (isKnown(word)) return lookup(word, tag, stress, ctx);
      if (word.endsWith("s'") && isKnown(word.slice(0, -2) + "'s")) return lookup(word.slice(0, -2) + "'s", tag, stress, ctx);
      if (word.endsWith("'") && isKnown(word.slice(0, -1))) return lookup(word.slice(0, -1), tag, stress, ctx);
      return stemS(word, tag, stress, ctx) || stemEd(word, tag, stress, ctx) || stemIng(word, tag, stress == null ? 0.5 : stress, ctx);
    }
    const say = (words, ctx) => words.map(w => lookup(w, null, w === 'point' ? -2 : null, ctx)).filter(x => x != null).join(' ');
    function getNumber(word, ctx) {
      let m = /^([$£€])?(-)?([\d,]*\.?\d+)(st|nd|rd|th|s|'s)?$/.exec(word); if (!m) return null;
      const cur = m[1], neg = m[2], suffix = m[4]; let num = m[3].replace(/,/g, '');
      let words = neg ? ['minus'] : [];
      if (num.includes('.')) {
        const [a, b] = num.split('.');
        if (cur && b.length <= 2) {
          const unit = { $: ['dollar', 'cent'], '£': ['pound', 'pence'], '€': ['euro', 'cent'] }[cur], d = +a || 0, c = +(b + '0').slice(0, 2);
          if (d || !c) words.push(...cardinal(d), unit[0] + (d === 1 ? '' : 's'));
          if (c) { if (d) words.push('and'); words.push(...cardinal(c), unit[1] === 'pence' ? 'pence' : unit[1] + (c === 1 ? '' : 's')); }
          return words.map(w => getWord(w, null, null, ctx) || '').join(' ');
        }
        words.push(...(a ? cardinal(+a) : []), 'point', ...[...b].map(d => ONES[+d]));
      } else if (suffix && /^(st|nd|rd|th)$/.test(suffix)) words.push(...ordinal(+num));
      else if (num.length > 1 && num[0] === '0') words.push(...[...num].map(d => d === '0' ? 'oh' : ONES[+d]));
      else if (num.length === 4 && !m[3].includes(',') && !cur) words.push(...year(+num));
      else words.push(...cardinal(+num));
      if (cur) { const unit = { $: 'dollar', '£': 'pound', '€': 'euro' }[cur]; words.push(unit + (+num === 1 ? '' : 's')); }
      let ps = words.map(w => getWord(w, null, w === 'point' ? -2 : null, ctx) || '').join(' ');
      if (suffix === 's' || suffix === "'s") ps = _s(ps);
      return ps;
    }
    function lexWord(word, tag, ctx) {
      const stress = isLower(word) ? null : (isUpper(word) ? 2 : 0.5);
      let ps = getWord(word, tag, stress, ctx); if (ps != null) return ps;
      if (/^[A-Za-z]{4,}$/.test(word)) for (const v of americanSpellings(word)) { ps = getWord(v, tag, stress, ctx); if (ps != null) return ps; }
      if (/\d/.test(word)) { ps = getNumber(word, ctx); if (ps != null) return ps; }
      if (!lexOrd(word)) return null;
      if (!isLower(word) && (isUpper(word) || word.slice(1) === word.slice(1).toLowerCase())) { ps = getWord(word.toLowerCase(), tag, stress, ctx); if (ps != null) return ps; }
      return null;
    }
    function fallback(word) {
      const letters = word.replace(/[^A-Za-z]/g, ''); if (!letters) return '';
      if (letters.length <= 4 && isUpper(letters) && letters.length > 1) { const n = getNNP(letters); if (n) return n; }      // short acronyms are spelled
      if (letters.length === 1) return getNNP(letters) || '';
      if (predict) { const p = arpaToPhones(predict(letters)); if (p) return p; }
      return getNNP(letters) || '';
    }
    const SUB = /[A-Z]?[a-z]+(?:'[a-z]+)*|[A-Z]+(?![a-z])|\d[\d,]*(?:\.\d+)?(?:st|nd|rd|th)?|[^A-Za-z\d]/g;
    function wordPhones(core, tag, ctx) {
      let ps = lexWord(core, tag, ctx); if (ps != null) return ps;
      const parts = core.match(SUB) || []; if (!parts.length) return '';
      const res = []; let c = { futureVowel: ctx.futureVowel, futureTo: ctx.futureTo };
      const formula = /\d/.test(core) && /^(?:[A-Z][a-z]?\d*)+$/.test(core);
      for (let i = parts.length - 1; i >= 0; i--) {
        const t = parts[i]; let p;
        if (/^[^A-Za-z\d]$/.test(t)) p = SYMBOLS[t] ? lookup(SYMBOLS[t], null, null, c) : '';
        else if (formula && /^[A-Za-z]+$/.test(t)) p = getNNP(t);
        else p = lexWord(t, tag, c);
        if (p == null) p = fallback(t);
        res[i] = p || ''; if (p) c = nextCtx(c, p, t);
      }
      const texts = core.replace(/['\-._,/]/g, ''), kinds = new Set([...texts].map(ch => /[A-Za-z]/.test(ch) ? 0 : /\d/.test(ch) ? 1 : 2));
      const prespace = core.includes('/') || kinds.size > 1;
      const real = res.map((p, i) => [p, i]).filter(x => x[0]);
      if (!prespace && real.length >= 2) {
        const idx = real.map(([p, i]) => [p.includes(PRIMARY) ? 1 : 0, stressWeight(p), i]);
        if (idx.length === 2 && parts[idx[0][2]].length === 1) res[idx[1][2]] = applyStress(res[idx[1][2]], -0.5);
        else if (idx.reduce((a, b) => a + b[0], 0) > Math.floor((idx.length + 1) / 2)) idx.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).slice(0, Math.floor(idx.length / 2)).forEach(([, , i]) => { res[i] = applyStress(res[i], -0.5); });
      }
      return res.filter(Boolean).join(prespace ? ' ' : '');
    }
    function nextCtx(ctx, ps, text) {
      let vowel = ctx.futureVowel;
      for (const c of ps || '') { if (NON_QUOTE_PUNCTS.has(c)) { vowel = null; break; } if (VOWELS.has(c)) { vowel = true; break; } if (CONSONANTS.has(c)) { vowel = false; break; } }
      return { futureVowel: vowel, futureTo: text === 'to' || text === 'To' };
    }
    const WORDS = { '=': ' equals ', '×': ' times ', '·': ' times ', '÷': ' divided by ', '−': ' minus ', '<': ' is less than ', '>': ' is greater than ', '≤': ' is at most ', '≥': ' is at least ', '≈': ' is about ', '≠': ' is not equal to ', '°': ' degrees ', '²': ' squared ', '³': ' cubed ', '√': ' the square root of ', 'π': ' pi ', '→': ' gives ', '±': ' plus or minus ', '∞': ' infinity ', '#': ' number ', '^': ' to the power of ', '~': ' about ', '|': ', ', '*': ' ', '_': ' ', '\\': ' ', '`': ' ' };
    function normalize(text) {
      let t = reading(String(text == null ? '' : text), 'en');
      t = t.normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’ʼ]/g, "'").replace(/[  -​ ⁠﻿]/g, ' ');
      t = t.replace(/\be\.g\.,?/gi, 'for example,').replace(/\bi\.e\.,?/gi, 'that is,').replace(/\betc\.(?=\s+[a-z]|\s*[,;])/gi, 'et cetera').replace(/\betc\./gi, 'et cetera.');
      t = t.replace(/(\d)\s*[x×]\s*(?=\d)/g, '$1 times ').replace(/(\d)\s*\/\s*(?=\d)/g, '$1 over ').replace(/(\d)\s*-\s*(?=\d)/g, '$1 minus ').replace(/(\d)\s*\+\s*(?=\d)/g, '$1 plus ');
      t = t.replace(/\s[-–]\s|—|–/g, ' — ').replace(/\.{3,}/g, '…');
      t = t.replace(/[=×·÷−<>≤≥≈≠°²³√π→±∞#^~|*_\\`]/g, ch => WORDS[ch] || ' ');
      t = t.replace(/[\[\](){}]/g, ', ').replace(/\s+,/g, ',').replace(/,(\s*,)+/g, ',').replace(/\s+/g, ' ').trim();
      return t;
    }
    /** text -> phoneme string in Kokoro's alphabet */
    function phonemize(text) { return words(text).ph; }
    /** text -> { ph: the same phoneme string, words: [{ w: the spoken word, a, b: where its sounds sit in ph }] }, so the
        voice's timing of each sound can be turned into the timing of each word */
    function words(text) {
      const chunks = normalize(text).split(' ').filter(Boolean);
      const toks = [];
      for (const ch of chunks) {
        let a = 0, b = ch.length;
        while (a < b && /["“”'(,;:]/.test(ch[a]) && !(ch[a] === "'" && /[a-z]/i.test(ch[a + 1] || ''))) a++;
        while (b > a && /[.,!?;:…—"“”')]/.test(ch[b - 1])) b--;
        // keep the dot of abbreviations like U.S. and decimals out of the trailing punctuation
        const lead = ch.slice(0, a), core = ch.slice(a, b), trail = ch.slice(b);
        if (lead) toks.push({ p: [...lead].filter(c => PUNCTS.has(c)).join(''), ws: false, punct: true });
        if (core) toks.push({ text: core, ws: !trail });
        if (trail) toks.push({ p: [...trail].filter(c => PUNCTS.has(c)).join(''), ws: true, punct: true });
        else if (!core && lead) toks[toks.length - 1].ws = true;
      }
      let ctx = { futureVowel: null, futureTo: false };
      for (let i = toks.length - 1; i >= 0; i--) {
        const t = toks[i];
        if (t.punct) { if (has(t.p, NON_QUOTE_PUNCTS)) ctx = { futureVowel: null, futureTo: false }; continue; }
        let prev = '', prevRaw = ''; for (let j = i - 1; j >= 0; j--) { if (toks[j].punct) { if (has(toks[j].p, NON_QUOTE_PUNCTS)) break; continue; } prevRaw = toks[j].text; prev = prevRaw.toLowerCase(); break; }
        let next = '', nextRaw = ''; for (let j = i + 1; j < toks.length; j++) { if (toks[j].punct) break; nextRaw = toks[j].text; next = nextRaw.toLowerCase(); break; }
        const low = t.text.toLowerCase();
        let tag = BEFORE_VERB.has(prev) ? 'VERB' : BEFORE_NOUN.has(prev) ? 'NOUN' : null;
        if (low === 'read' && /^(have|has|had|was|were|been|already|just)$/.test(prev)) tag = 'VBD';
        // the letter A, not the word "a": before a variable ("u plus a t", "4 a c"), or after a number or a variable at the
        // end of a clause ("m a."). Before or after a number alone it stays the word: "a 10 minute walk", "In 1990 a war".
        const letterNext = /^[b-z]$/.test(nextRaw), maths = letterNext || ((/^\d+$/.test(prev) || /^[b-z]$/.test(prevRaw)) && !next);
        // a formula spelled out letter by letter ("sodium hydroxide, N A O H", "N A C L"): the A after a capital letter is
        // the letter too (it was said "en uh oh aitch", and a listener heard "NOH")
        const spelled = t.text === 'A' && /^[B-HJ-Z]$/.test(prevRaw);
        if (t.text === 'a' || t.text === 'A') t.p = (LETTER_A_NEXT.has(next) || LETTER_A_NOUN.has(prev) || (LETTER_A_LABEL.has(prev) && /^(?:of|lies|has|was)$/.test(next)) || (!next && prev) || maths || spelled) ? get(golds, 'A') : 'ɐ';
        else t.p = wordPhones(t.text, tag, ctx);
        if (t.p == null) t.p = '';
        ctx = nextCtx(ctx, t.p, t.text);
      }
      let out = '';
      for (const t of toks) { if (!t.p) { if (t.ws && out && !out.endsWith(' ')) out += ' '; continue; } out += t.p + (t.ws ? ' ' : ''); }
      const ph = out.replace(/\s+([;:,.!?…])/g, '$1').replace(/\s+/g, ' ').trim();
      const list = []; let at = 0;
      for (const t of toks) {
        if (t.punct || !t.p) continue;
        const p = t.p.replace(/\s+/g, ' ').trim(), a = p ? ph.indexOf(p, at) : -1;
        if (a < 0) continue;
        list.push({ w: t.text, a, b: a + p.length }); at = a + p.length;
      }
      return { ph, words: list };
    }
    return { phonemize, words, normalize, lookup: w => lexWord(w, null, { futureVowel: null, futureTo: false }), oov: w => fallback(w) };
  }

  const api = { create, applyStress, speech, reading, americanSpellings };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLG2P = api;
})(typeof self !== 'undefined' ? self : this);
