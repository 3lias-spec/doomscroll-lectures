/* Doomscroll Lectures: the built-in script writer. It runs on the device and needs no AI service.
   It reads the pasted text, finds the key terms and the sentences that carry the most meaning, and builds the same
   scene plan the AI writer uses (hook, stakes, promise, concepts, pause-and-guess, example, recap, question) plus a
   three-question quiz. It writes English and Swedish scaffolding; other languages get English scaffolding.
   Usage: DSLWriter.write(text, { len, range: [minScenes, maxScenes, seconds], level, tone, mode, focus }) -> lecture object */
(function (root) {
  'use strict';

  const STOP_EN = new Set(('a an the and or but if then so of to in on at by for with from as is are was were be been being this that these those it its ' +
    'they them their there here which who whom whose what when where why how not no yes can could will would should may might must do does did done have ' +
    'has had having into onto over under about above below between through during before after than too very also just only such each every all any some ' +
    'most more less many much few other another same own both either neither one two three first second new used use using called known often usually ' +
    'we you your our he she his her him i me my mine us out up down off again further once because while until although though however therefore thus ' +
    'like get gets got make makes made way ways thing things lot lots part parts kind kinds type types example examples instance case cases way well even ' +
    'still yet already around within without across along among per via etc eg ie e g i e also called whether since upon onto toward towards').split(/\s+/));
  const STOP_SV = new Set(('och att det som en ett är var för på med av inte den till har om de så vi man kan när från eller hur vad vilka vilken ' +
    'detta denna dessa där här ska skulle blir blev bli också men bara mycket mer mest många olika andra annan sin sina sitt dess deras vara varit ' +
    'hade efter innan under över mellan genom utan vid alla allt något några varje samma både kallas kallad används använder exempel till exempel ' +
    // adverbs, pronouns, helping verbs and the nouns of fixed phrases ("med hjälp av", "på grund av", "i stället för"): never
    // a key term ("Så vad är därför?" was a student's question in v8.6)
    'därför dessutom alltså sedan sen då nu redan ännu fortfarande ofta alltid aldrig ibland även ju väl nog kanske mindre lite ganska väldigt ' +
    'endast enbart bland annat främst särskilt eftersom medan tills trots varken antingen samt vilket därmed därefter därigenom dit varifrån vem vems ' +
    'jag du han hon mig dig honom henne oss er dem sig min mitt mina din ditt dina hans hennes vår vårt våra ert era själv själva egen eget egna ' +
    'ingen inget inga kunde kunnat skall vill ville måste får fick fått bör borde brukar gör gjorde gjort göra finns fanns funnits sker skedde går gick ' +
    'kommer kom tog ger gav lät låter behöver verkar blivit haft hos mot före kring runt bakom framför bredvid inom utanför längs enligt åt ' +
    'hjälp grund stället slutet början sätt').split(/\s+/));
  const ABBR = /\b(e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|fig|no|approx|ca|t\.ex|bl\.a|d\.v\.s|dvs|osv|st|jr|sr|inc|ltd|co)\./gi;

  /* ---------- small text helpers ---------- */
  const clean = t => String(t || '')
    .replace(/\r/g, '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\[(\d+[,–-]?\s*)+\]/g, ' ')                       // [1], [2-4]
    .replace(/\((?:see |cf\. )?(?:fig(?:ure)?|table|chapter|page|p\.)[^)]*\)/gi, ' ')
    .replace(/[ \t]+/g, ' ');
  const words = s => (String(s).toLowerCase().match(/[\p{L}\p{N}'’-]+/gu) || []).map(w => w.replace(/^['’-]+|['’-]+$/g, '')).filter(Boolean);
  const stem = w => w.length > 5 ? w.replace(/(ingly|edly|ments|ment|ness|ions|ion|ings|ing|ies|ied|ers|er|es|ed|ly|s)$/, '') : w.replace(/s$/, '');
  const cap1 = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const titleCase = s => String(s).split(/\s+/).map(w => w.length > 3 || /^[a-z]/i.test(w) ? cap1(w) : w).join(' ');
  const wc = s => (String(s).match(/\S+/g) || []).length;
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  const DANGLE = /\s+(?:and|or|but|of|to|from|with|the|a|an|by|for|in|on|at|as|that|which|who|whose|its|their|was|were|is|are|be|och|eller|men|av|till|från|med|i|på|som|att|den|det|en|ett|är|var)$/i;
  const undangle = s => { let t = String(s).replace(/[,;:–-]+$/, '').trim(), prev; do { prev = t; t = t.replace(DANGLE, '').replace(/[,;:–-]+$/, '').trim(); } while (t !== prev); return t; };
  /* A sentence too long for a short video is shortened at a clause break: a semicolon, a dash, or a comma between two
     real clauses ("…in Africa, and this led to…"), never at a comma inside a list ("military, economic, political and
     cultural": "this led to military, economic." makes no sense). With no clause break in reach the whole sentence is
     said: a long line beats one that stops mid-thought. */
  const CONJ = /^(?:and|or|but|och|eller|men)\s+/i, ITEM = /,|\s(?:and|or|och|eller)\s/i;
  function cutWords(s, max) {
    const t = String(s).trim(); if (t.split(/\s+/).length <= max + 4) return t;
    const count = x => x.trim().split(/\s+/).filter(Boolean).length;
    let best = -1; const re = /\s*;\s|\s[–—]\s|,\s/g; let m;
    while ((m = re.exec(t))) {
      const n = count(t.slice(0, m.index)); if (n < Math.min(8, max * 0.4) || n > max + 4) continue;
      if (m[0].startsWith(',') && (count(t.slice(0, m.index).split(',').pop()) < 4 || count(t.slice(m.index + m[0].length).replace(CONJ, '').split(ITEM)[0]) < 4)) continue;
      best = m.index;
    }
    return best > 0 ? undangle(t.slice(0, best)) : t;
  }
  const endDot = s => { s = String(s).trim().replace(/\s+([,.;:!?])/g, '$1'); return /[.!?]$/.test(s) ? s : s + '.'; };
  function shortPhrase(s, maxChars) {
    s = String(s).replace(/\s+/g, ' ').trim().replace(/[.!?;:,]+$/, '');
    if (s.length <= maxChars) return s;
    const cut = s.slice(0, maxChars + 1); const sp = cut.lastIndexOf(' ');
    return undangle(sp > maxChars * 0.5 ? cut.slice(0, sp) : s.slice(0, maxChars));
  }

  /* ---------- long guides ----------
     A long guide arrives condensed: "## heading" lines and "[…]" where text was left out. Headings are not sentences
     (they would run into the next one), and a generic heading ("Introduction", "Learning objectives") is not the topic.
     Textbook exports write y′ as y^(') and y⁗ as y^((4)). */
  const GENERIC_HEAD = /^(?:introduction|intro|overview|summary|conclusions?|preface|contents|table of contents|learning (?:objectives|outcomes|goals)|key (?:terms|concepts|equations|ideas)|review(?: questions)?|exercises|problems|practice(?: problems)?|answers?|glossary|references|further reading|(?:chapter|section|unit|lesson|part|module|topic)\s*[\dIVX.]*(?:\s*[:.-].*)?|inledning|introduktion|sammanfattning|översikt|innehåll|övningar|uppgifter|facit|ordlista|(?:kapitel|avsnitt|del|lektion)\s*[\d.]*(?:\s*[:.-].*)?)$/i;
  function prep(text) {
    const lines = String(text || '').replace(/\r/g, '').replace(/\s*\[(?:…|\.\.\.)\]\s*/g, '\n').split('\n');
    const out = [], heads = []; let firstText = true;
    for (const raw of lines) {
      const marked = /^\s*#{1,6}\s+/.test(raw), l = raw.replace(/^\s*#{1,6}\s+/, '').trim();
      if (!l) { out.push(''); continue; }
      const generic = GENERIC_HEAD.test(l.replace(/[.:]+$/, ''));
      if (generic) continue;                                       // never a topic, never a sentence
      if (marked) heads.push(l);                                   // section headings still say what the guide is about
      if (marked && !firstText) { out.push(''); continue; }         // later headings would run into the next sentence
      out.push(marked ? l : raw);
      firstText = false;
    }
    const prime = t => t.replace(/\^\(\s*(?:'''|‴)\s*\)/g, '‴').replace(/\^\(\s*(?:''|″)\s*\)/g, '″').replace(/\^\(\s*['′]\s*\)/g, '′').replace(/\^\(\((\d+)\)\)/g, '^($1)');
    return { text: prime(out.join('\n').replace(/\n{3,}/g, '\n\n').trim()), heads };
  }
  /* maths left in a spoken line is read out in words by the shared safety net (engine/aiprompt.js), when it is loaded */
  const explainNet = () => (root && root.DSLExplain) || (typeof self !== 'undefined' && self.DSLExplain) || (() => { try { return require('./explain.js'); } catch (e) { return null; } })();
  const spokenNet = () => (root && root.DSLAiPrompt) || (typeof self !== 'undefined' && self.DSLAiPrompt) || (() => { try { return require('./aiprompt.js'); } catch (e) { return null; } })();
  /* the sentence a scene is built on, short enough for the board: whole when it fits, else its first clause */
  function boardLine(s) {
    const t = dropAsides(s).replace(/\[[^\]]{0,80}\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length <= 110) return t || undefined;
    const m = /^(.{40,108}?)[,;:–—](?=\s)/.exec(t);
    return m ? m[1].trim() + '…' : shortPhrase(t, 100) + '…';
  }
  /* brackets right after a letter, digit or power are maths ("f(x)", "e^(−3x)"); other brackets are asides */
  const dropAsides = t => String(t).replace(/\([^)]{0,80}\)/g, (m, off, s) => (/[\p{L}\p{N}′″‴^]/u.test(s.charAt(off - 1)) && m.length <= 30) ? m : ' ');

  /* ---------- sentences ---------- */
  // minWords: shorter pieces are left out (a summary skips fragments; a whole-text video reads every real sentence)
  function sentences(text, minWords, max) {
    const protect = clean(text).replace(ABBR, m => m.replace(/\./g, '\u0001'));
    const out = [], min = minWords || 4;
    for (const block of protect.split(/\n\s*\n|\n(?=\s*(?:[-•*·▪]|\d+[.)])\s)/)) {
      const flat = block.replace(/\n/g, ' ').replace(/^\s*(?:[-•*·▪]|\d+[.)])\s+/, '').trim();
      if (!flat) continue;
      for (let s of flat.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'(“])/u)) {
        s = s.replace(/\u0001/g, '.').trim();
        if (wc(s) >= min && /\p{L}/u.test(s)) out.push(s);
      }
    }
    return out.slice(0, max || 400);
  }

  /* ---------- the whole text, section by section ----------
     A whole-text video reads everything, in order: the text keeps its sections (engine/aiprompt.js finds them), every
     block keeps its sentences, and a list stays a list. "(continued)" on a heading is only for the AI writers. */
  function prepWhole(text) {
    const net = spokenNet();
    const raw = String(text || '').replace(/\r/g, '').replace(/\s*\[(?:…|\.\.\.)\]\s*/g, '\n');
    const secsRaw = net && net.sections ? net.sections(raw) : [{ head: '', blocks: raw.split(/\n\s*\n/) }];
    const prime = t => t.replace(/\^\(\s*(?:'''|‴)\s*\)/g, '‴').replace(/\^\(\s*(?:''|″)\s*\)/g, '″').replace(/\^\(\s*['′]\s*\)/g, '′').replace(/\^\(\((\d+)\)\)/g, '^($1)');
    const all = [], heads = [], secs = [];
    secsRaw.forEach(sc => {
      const head = String(sc.head || '').replace(/^#+\s*/, '').replace(/\s*\(continued\)\s*$/i, '').trim();
      if (head && !GENERIC_HEAD.test(head.replace(/[.:]+$/, ''))) heads.push(head);
      const blocks = [];
      (sc.blocks || []).forEach(b => {
        const t = prime(String(b));
        const list = /^\s*(?:[-•*·▪]|\d+[.)])\s/.test(t), ordered = /^\s*\d+[.)]\s/.test(t);
        const idx = sentences(t, 2, 5000).map(x => { all.push(x); return all.length - 1; });
        if (idx.length) blocks.push({ idx, list, ordered });
      });
      if (blocks.length) secs.push({ head, blocks });
    });
    const first = secs[0] && secs[0].head && !GENERIC_HEAD.test(secs[0].head) ? secs[0].head : '';
    return { text: (first ? first + '\n' : '') + all.join(' '), heads, secs, all };
  }

  /* ---------- board visuals from what the text says ----------
     Dated sentences become a timeline, "First… Then… Finally…" or a list becomes steps, "X consists of A, B and C" the
     parts of a whole, two shares or amounts a bar chart, "X …, whereas Y …" a comparison, a quotation a quote card, a
     definition a term card. Everything is plain text and numbers; the app draws it. */
  const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|januari|februari|mars|april|maj|juni|juli|augusti|september|oktober|november|december';
  const DATE_FULL = [
    new RegExp('\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:' + MONTHS + ')\\s+\\d{3,4}\\b', 'i'),
    new RegExp('\\b(?:' + MONTHS + ')\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{3,4}\\b', 'i'),
    /\b\d{1,4}\s?(?:BC|AD|BCE|CE|f\.\s?Kr\.|e\.\s?Kr\.)(?![\p{L}])/u,
    /\b(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\s+century\b|\b\d{1,2}00-talet\b/i
  ];
  const DATE_PREP = /(?:^|\b(?:in|on|by|from|during|around|after|before|since|until|till|of|year|i|år|sedan|från|under|efter|före|omkring|runt)\s+(?:the\s+(?:year\s+)?|early\s+|late\s+|the\s+early\s+|the\s+late\s+|mid-)?)$/i;
  /** the first date in a sentence: { text, index } ("14 July 1789", "1792", "the 1950s", "44 BC"), or null */
  function dateIn(s) {
    for (const re of DATE_FULL) { const m = re.exec(s); if (m) return { text: m[0], index: m.index }; }
    const re = /\b(?:1[0-9]|20)\d{2}(?:s\b|\s?[–-]\s?(?:1[0-9]|20)?\d{2}\b)?/g; let m;
    while ((m = re.exec(s))) { const before = s.slice(0, m.index); if (!before.trim() || DATE_PREP.test(before.replace(/\s+$/, ' '))) return { text: m[0], index: m.index }; }
    return null;
  }
  const CUT_CLAUSE = /^(.{12,}?)(?:,\s+(?:a|an|the|which|who|where|when|while|and|but|so|vilket|som|där|när|och|men)\b|\s+(?:because|which|where|in which|so that|eftersom|vilket|där|därför att)\b|;)/i;
  const mainClause = (t, max) => { const m = String(t).match(CUT_CLAUSE); if (m && wc(m[1]) >= 3) t = m[1]; return cap1(shortPhrase(undangle(String(t).replace(/[.!?]+$/, '')), max)); };
  const PREP_END = /\b(?:in|on|by|from|during|around|after|before|since|until|till|of|i|år|sedan|från|under|efter|före|omkring|runt)\s+(?:the\s+(?:year\s+)?)?$/i;
  /** what happened at a date, in a few words ("In 1789, the king called the Estates-General because…" -> "The king called
      the Estates-General"; "…a period of change that began in 1789." -> "The French Revolution began") */
  function eventOf(s, d, ctx) {
    const t = s.replace(/[.!?]+$/, ''), before = t.slice(0, d.index), after = t.slice(d.index + d.text.length);
    const lead = before.replace(PREP_END, '').trim();
    if (!lead) return mainClause(after.replace(/^\s*[,:–-]?\s*/, ''), 56);
    if (!after.replace(/[\s,;.]/g, '')) {
      const w = lead.split(/\s+/), verb = w[w.length - 1], subj = ctx.subjectOf(lead);
      if (subj && ctx.isVerb(verb) && !subj.toLowerCase().endsWith(verb.toLowerCase())) return cap1((/^the\s/i.test(lead) ? 'the ' : '') + subj + ' ' + verb);
      return mainClause(lead, 56);
    }
    return mainClause((lead + ' ' + after.replace(/^\s*,\s*/, '')).replace(/\s+/g, ' '), 56);
  }
  const SEQ = /^(?:first(?:ly)?|to begin(?: with)?|second(?:ly)?|third(?:ly)?|then|next|after that|afterwards|finally|lastly|in the end|först|sedan|därefter|efter det|till sist|slutligen)\b,?\s*/i;
  const stepOf = s => mainClause(String(s).replace(SEQ, '').replace(/^\s*(?:[-•*·▪]|\d+[.)])\s+/, ''), 64);
  const UNIT = '%|percent|per cent|procent|million|millions|billion|billions|miljoner|miljarder|km²|km|kg|tonnes|tons|°C|°F|metres|meters|m';
  const AMOUNT = new RegExp('(\\d{1,3}(?:[ ,]\\d{3})+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?)\\s?(' + UNIT + ')(?![\\p{L}\\d])', 'giu');
  const FILLER = /\b(?:made up|make up|makes up|accounted for|accounts for|account for|was|were|is|are|had|has|have|reached|rose to|fell to|grew to|stood at|about|around|nearly|almost|over|under|roughly|approximately|only|just|of|var|är|hade|ungefär|nästan|cirka|omkring|drygt|knappt|av)\b/gi;
  const DETS = /\b(?:the|a|an|en|ett|den|det|de)\b/gi;
  /** two or more amounts with the same unit in a few sentences: a bar chart, each bar named by the words before it */
  function chartOf(sents) {
    const t = sents.join(' '), hits = [];
    let m; AMOUNT.lastIndex = 0;
    while ((m = AMOUNT.exec(t))) hits.push({ i: m.index, end: m.index + m[0].length, num: m[1], unit: m[2].toLowerCase() });
    const unitOf = u => /^(?:%|percent|per cent|procent)$/.test(u) ? '%' : /^(?:millions?|miljoner)$/.test(u) ? 'million' : /^(?:billions?|miljarder)$/.test(u) ? 'billion' : u;
    const groups = {}; hits.forEach(h => { (groups[unitOf(h.unit)] = groups[unitOf(h.unit)] || []).push(h); });
    const [unit, hs] = Object.entries(groups).sort((a, b) => b[1].length - a[1].length)[0] || [];
    if (!hs || hs.length < 2 || hs.length > 6) return null;
    const bars = [];
    for (let k = 0; k < hs.length; k++) {
      const from = k ? hs[k - 1].end : 0;
      let seg = t.slice(from, hs[k].i).split(/[,;:.]|\bwhile\b|\bwhereas\b|\bbut\b|\bmedan\b|\bmen\b/i).pop();
      const label = seg.replace(/^\s*(?:and|or|och|eller)\s+/i, ' ').replace(FILLER, ' ').replace(DETS, ' ').replace(/[^\p{L}\p{N}'’ -]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:and|or|och|eller)\s+|\s+(?:and|or|och|eller)$/i, '').split(' ').slice(-4).join(' ');
      let n = hs[k].num; n = /^\d{1,3}(?:[ ,]\d{3})+/.test(n) ? n.replace(/[ ,]/g, '') : n.replace(',', '.');
      const value = parseFloat(n);
      if (!label || !isFinite(value) || /^\d/.test(label)) return null;
      bars.push({ label: cap1(shortPhrase(label, 30)), value });
    }
    if (new Set(bars.map(b => b.label.toLowerCase())).size < bars.length) return null;
    const of = t.slice(hs[0].end).match(/^\s+of\s+(?:the\s+)?([\p{L}][\p{L} -]{2,30}?)(?=[,.;]|\s+(?:while|whereas|and|but)\b|$)/u);
    const title = of ? (unit === '%' ? 'Share of the ' + of[1].trim() : cap1(of[1].trim())) : '';
    return { title, unit, bars };
  }
  const CONTRAST = /^(.{6,}?),?\s+(?:whereas|while|but|medan|men)\s+(.{6,})$/i;
  /** "X …, whereas Y …": two things side by side */
  function compareOf(s, ctx) {
    const m = String(s).replace(/[.!?]+$/, '').match(CONTRAST); if (!m) return null;
    const side = c => {
      c = c.trim(); const sub = ctx.nounPhrase(c); if (!sub) return null;
      const last = sub.split(/\s+/).pop(), at = c.toLowerCase().search(new RegExp('(?:^|[^\\p{L}])' + last.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'u'));
      if (at < 0) return null;
      const pred = c.slice(at + (c.charAt(at).toLowerCase() === last.charAt(0).toLowerCase() ? 0 : 1) + last.length).replace(/^[\s,]+/, '').trim();
      return wc(pred) >= 2 ? [sub, pred] : null;
    };
    const a = side(m[1]), b = side(m[2]);
    if (!a || !b || a[0].toLowerCase() === b[0].toLowerCase()) return null;
    return { heads: [cap1(shortPhrase(a[0], 30)), cap1(shortPhrase(b[0], 30))], rows: [[shortPhrase(a[1], 46), shortPhrase(b[1], 46)]] };
  }
  const CONSISTS = /^(?:an?\s+|the\s+|en\s+|ett\s+)?(.{2,40}?)\s+(?:consists of|is made up of|is made of|is divided into|has (?:two|three|four|five|six) (?:main )?(?:parts|stages|layers|components|types|groups)(?::|,)?|består av|delas in i)\s+(.+?)\.?$/i;
  /** "An animal cell consists of a nucleus, cytoplasm and a cell membrane": the parts of a whole, with what each one is or
      does from the sentences that follow ("The nucleus contains the cell's DNA…") */
  function partsOf(s, following, ctx) {
    const m = String(s).match(CONSISTS); if (!m) return null;
    const list = m[2].replace(/^(?:two|three|four|five|six|several|två|tre|fyra|fem|sex|flera)\s+(?:main\s+)?(?:parts|things|components|stages|layers|types|groups|elements|pieces|delar|steg|lager|typer|grupper)\s*[,:]?\s*/i, '');
    const names = list.split(/,\s*|\s+(?:and|or|och|eller)\s+/i).map(x => x.replace(DETS, ' ').replace(/\s+/g, ' ').trim()).filter(x => x && wc(x) <= 4);
    if (names.length < 2 || names.length > 6) return null;
    const used = [];
    const items = names.map(n => {
      const re = new RegExp('^(?:the\\s+|its\\s+|their\\s+)?' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+(.+)$', 'i');
      const j = following.findIndex((f, k) => !used.includes(k) && re.test(f));
      let role = '';
      if (j >= 0) { used.push(j); role = mainClause(following[j].match(re)[1].replace(/^(?:is|are|är)\s+/i, ''), 56); role = role.charAt(0).toLowerCase() + role.slice(1); }
      return { name: cap1(shortPhrase(n, 30)), role };
    });
    return { whole: cap1(shortPhrase(m[1].trim(), 40)), items, used };
  }
  /** "The First Estate was the clergy, the Second Estate was the nobility, and the Third Estate was everyone else": the
      parts of a whole named one by one (the whole from the sentence before: "French society was divided into…") */
  const DIVIDED = /^(?:an?\s+|the\s+)?(.{2,40}?)\s+(?:was|is|were|are)\s+(?:divided|split|organi[sz]ed|made up|grouped)\s+(?:into|of)\b|^(?:an?\s+|the\s+)?(.{2,40}?)\s+(?:has|had|consists of|består av)\s+(?:two|three|four|five|six|several)\b/i;
  function pairsOf(s, prev) {
    const cl = String(s).replace(/[.!?]+$/, '').split(/,\s*(?:and\s+)?|\s+and\s+|;\s*/);
    const items = [];
    for (const c of cl) { const m = c.trim().match(/^(?:the\s+)?(.{2,30}?)\s+(?:was|is|were|are|är|var)\s+(.{2,48})$/i); if (!m) return null; items.push({ name: cap1(shortPhrase(m[1], 30)), role: shortPhrase(m[2], 48) }); }
    if (items.length < 2 || items.length > 6 || items.some(x => /^(?:there|it|this|that|these|those|they|he|she|det|den|detta|de)$/i.test(x.name))) return null;
    const d = prev ? String(prev).match(DIVIDED) : null;            // only after "… was divided into three …"
    return d ? { whole: cap1(shortPhrase((d[1] || d[2]).trim(), 40)), items } : null;
  }
  /** a quotation in a sentence, with who said or wrote it */
  function quoteOf(s) {
    const m = String(s).match(/["“«„]([^"”»]{12,220})["”»]/); if (!m || wc(m[1]) < 4) return null;
    const w = String(s).slice(0, m.index).match(/^(?:the\s+)?(.{2,60}?)\s+(?:said|says|wrote|writes|declared|stated|argued|claimed|asked|promised|sa|skrev|förklarade)\b/i);
    return { text: shortPhrase(cap1(m[1].trim()), 160) + (/[.!?]$/.test(m[1].trim()) ? '' : ''), who: w ? cap1(shortPhrase(w[1], 50)) : '' };
  }

  /* ---------- formulas: find them, make LaTeX, and say them aloud ---------- */
  const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', 'ⁿ': 'n' };
  // up to 8 maths "words" on each side of "=" (or an arrow). Words are split only at spaces, so a long sentence can't make
  // the search try every way of cutting a word into pieces (that took seconds per sentence)
  const FORMULA = /(?:[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−]+\s+){0,7}[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−]+\s*(?:=|→|->|⇌)\s*[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−]+(?:\s+[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−]+){0,7}/u;
  const formulaSeen = new Map();
  function findFormula(s) {
    s = String(s);
    if (!/=|→|->|⇌/.test(s)) return null;
    if (formulaSeen.has(s)) return formulaSeen.get(s);
    const r = findFormula1(s);
    if (formulaSeen.size > 4000) formulaSeen.clear();
    formulaSeen.set(s, r);
    return r;
  }
  function findFormula1(s) {
    const m = s.match(FORMULA); if (!m) return null;
    // the match can carry words on both sides ("of the form y=x^2+C is a solution"): keep the run of maths around the "="
    const mathy = t => /[\d=+\-−*/^×·()²³⁴ⁿ′″‴→⇌<>]/.test(t) || /^\p{L}[,.;:]?$/u.test(t) || /^(?:sin|cos|tan|ln|log|exp|sqrt|lim)[,.;:]?$/i.test(t);
    const toks = m[0].trim().split(/\s+/), eq = toks.findIndex(t => /=|→|->|⇌/.test(t));
    if (eq < 0) return null;
    let a = eq, b = eq; while (a > 0 && mathy(toks[a - 1])) a--; while (b < toks.length - 1 && mathy(toks[b + 1])) b++;
    const f = toks.slice(a, b + 1).join(' ').replace(/[.,;:]+$/, '');
    if (!/[=→⇌]|->/.test(f) || f.length < 5 || wc(f) > 14) return null;
    // needs a symbol-ish side: digits, a single letter, a power or a chemical formula, not just words ("A = the area")
    if (!/[\d²³^]|(?:^|\s)[a-zA-Z](?:\s|$)|[A-Z][a-z]?\d/.test(f)) return null;
    return f;
  }
  function toLatex(f) {
    let t = String(f).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]+/g, m => '^{' + [...m].map(c => SUP[c]).join('') + '}');
    t = t.replace(/\^(\w+)/g, '^{$1}').replace(/->|→/g, ' \\rightarrow ').replace(/⇌/g, ' \\rightleftharpoons ').replace(/×|·/g, ' \\times ').replace(/−/g, '-');
    t = t.replace(/\b((?:[A-Z][a-z]?\d*)+)\b/g, w => /[A-Z][a-z]?\d/.test(w) ? w.replace(/([A-Za-z])(\d+)/g, '$1_{$2}') : w);   // CO2 -> CO_{2}
    return t.replace(/\s+/g, ' ').trim().slice(0, 150);
  }
  function speakFormula(f, sv) {
    let t = String(f).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]+/g, m => '^' + [...m].map(c => SUP[c]).join(''));
    const W = sv ? { sq: ' i kvadrat', cube: ' i kubik', pow: ' upphöjt till ', eq: ' är lika med ', plus: ' plus ', minus: ' minus ', times: ' gånger ', arrow: ' blir ', over: ' delat med ' }
      : { sq: ' squared', cube: ' cubed', pow: ' to the power of ', eq: ' equals ', plus: ' plus ', minus: ' minus ', times: ' times ', arrow: ' gives ', over: ' divided by ' };
    t = t.replace(/\^2\b/g, W.sq).replace(/\^3\b/g, W.cube).replace(/\^(\w+)/g, W.pow + '$1')
      .replace(/->|→|⇌/g, W.arrow).replace(/=/g, W.eq).replace(/\+/g, W.plus).replace(/[−]|(?<=\s)-(?=\s)/g, W.minus).replace(/[×·*]/g, W.times).replace(/\//g, W.over);
    return t.replace(/\s+/g, ' ').trim();
  }

  const IS_ARE = t => { const w = String(t).trim().split(/\s+/).pop(); return (/(?:[^su]s|ies)$/i.test(w) || (/(?:ae|ia)$/.test(w) && !/^\p{Lu}/u.test(w))) && !/(?:ss|us|is|sis)$/i.test(w) ? 'are' : 'is'; };
  // "what a differential equation is": a thing you can count gets "a"; ideas and substances ("photosynthesis") don't
  const COUNT = /(?:equation|function|theorem|triangle|circle|angle|cell|atom|molecule|number|fraction|polynomial|derivative|integral|vector|matrix|graph|force|reaction|bond|organism|treaty|law|rule|formula|principle|model|method|variable|ratio|sequence|series|limit|proof|machine|engine|organ|gland|planet|star|wave|current|circuit|word|clause|sentence|verb|noun|poem|novel|war|revolution|empire|state|system)$/i;
  const withAFor = sv => t => sv || !t || !/^\p{Ll}/u.test(t) || /^(?:a|an|the|this|that|your|our|their)\s/i.test(t) || IS_ARE(t) === 'are' || !COUNT.test(String(t).trim()) ? t : (/^[aeiou]/i.test(t) ? 'an ' : 'a ') + t;

  /* ---------- two characters talking (like the anime explainer shorts) ----------
     The teacher says what the one-character script says; the student asks what a viewer would ask before it, reacts
     after it, waits in the "pause and guess" scene and sums up in the recap. */
  const nameOf = (v, d) => { const t = String(v || '').replace(/[^\p{L}\p{N} '’-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20); return t || d; };
  const lcFirst = t => t ? t.charAt(0).toLowerCase() + t.slice(1) : t;
  /* a line longer than the caption bubble holds is said as several lines, split where a speaker would pause: at a
     sentence end, then a semicolon or colon, a comma or dash, before "and/which/because…", and only then at any space.
     Nothing is ever dropped (a cut-off line like "This led to military, economic." makes no sense). */
  const BREAKS = [/[.!?…]["”’)]?(?=\s)/g, /[;:](?=\s)/g, /[,—–](?=\s)/g, /(?=\s(?:and|or|but|which|who|whose|that|because|while|whereas|although|so|then|when|where|och|eller|men|som|eftersom|medan|fast|så|när|där)\s)/gi, /(?=\s)/g];
  const splitLine = (t, n) => {
    t = String(t).replace(/\s+/g, ' ').trim();
    const out = [];
    while (t.length > n) {
      let k = -1;
      for (const re of BREAKS) {
        re.lastIndex = 0; let m;
        while ((m = re.exec(t)) && m.index < n) { const e = m.index + m[0].length; if (e >= n * 0.35 && e <= n) k = e; if (!m[0].length) re.lastIndex++; }
        if (k > 0) break;
      }
      if (k <= 0) k = n;                                   // one enormous word: split it where it has to be
      out.push(t.slice(0, k).trim()); t = t.slice(k).trim();
    }
    if (t) out.push(t);
    return out;
  };
  function talkItThrough(scenes, c) {
    const N = { t: nameOf(c.names && c.names.t, 'Yuki'), s: nameOf(c.names && c.names.s, 'Momo') };
    const sv = c.sv, term = c.term || '';
    // a person as the topic: "who was…", in the text's own tense
    const who = t => !!c.person && String(t || '').replace(/^(?:the|den|det)\s+/i, '').trim() === c.person, be = sv ? (c.past ? 'var' : 'är') : (c.past ? 'was' : 'is');
    const L = sv ? {
      hook: () => who(term) ? N.t + ', vem ' + be + ' egentligen ' + term + '?' : N.t + ', vad är egentligen ' + term + '?', hookT: 'Ge mig en minut, så kan du förklara det själv.',
      hwHook: N.t + ', jag kör fast på uppgiften. Var börjar man ens?', hwHookT: 'Då knäcker vi metoden tillsammans.',
      stakes: () => 'Varför spelar ' + term + ' ens roll?', loop: 'Kör!',
      ask: [t => t ? (who(t) ? 'Så vem ' + be + ' ' + t + '?' : 'Så vad är ' + t + '?') : 'Så vad betyder det?', () => 'Okej, och sen då?', () => 'Vänta, vad betyder det?', () => 'Hur funkar det då?'],
      askMore: ['Och vad kommer sen?', 'Fortsätt, jag hänger med.', 'Berätta mer.', 'Okej, vad händer sen?'],
      react: ['Aha, det låter logiskt.', 'Okej, jag fattar.', 'Oj, det visste jag inte.', 'Smart.', 'Det är faktiskt rätt coolt.'],
      hookWholeT: 'Vi går igenom det tillsammans, steg för steg.',
      explain: [t => 'Vänta, vad betyder ' + t + ' egentligen?', t => 'Och ' + t + '? Vad är det, exakt?', t => 'Vänta lite, vad är ' + t + ' med enkla ord?', t => 'Förlåt, vad var ' + t + ' nu igen?'],
      between: ['Jaha.', 'Okej…', 'Japp.'],
      predictS: 'Hmm... ge mig en sekund.', exampleS: 'Kan du visa ett exempel?',
      recapS: 'Jag sammanfattar: ', recapT: 'Precis. Du har fattat det.', questionS: 'Lätt! Tror jag…',
      recapCut: /^(?:snabb sammanfattning)[.:]\s*/i
    } : {
      hook: () => who(term) ? N.t + ', who ' + be + ' ' + term + ', really?' : N.t + ', what ' + c.isAre(term) + ' ' + c.withA(term) + ', really?', hookT: "Give me one minute, and you'll explain it yourself.",
      hwHook: N.t + ", I'm stuck on this task. Where do I even start?", hwHookT: "Then let's crack the method together.",
      stakes: () => (c.isAre(term) === 'are' ? 'Why do ' : 'Why does ') + c.withA(term) + ' even matter?', loop: 'Deal.',
      ask: [t => t ? (who(t) ? 'So who ' + be + ' ' + t + '?' : 'So what ' + c.isAre(t) + ' ' + c.withA(t) + '?') : 'So what does that mean?', () => 'Okay, and then?', () => 'Wait, what does that mean?', () => 'How does that work?'],
      askMore: ['And what comes next?', "Go on, I'm listening.", 'Tell me more.', 'Okay, what happens then?'],
      react: ['Oh, that actually makes sense.', 'Okay, got it.', "Huh, I didn't know that.", 'Clever.', "That's actually pretty cool."],
      hookWholeT: "Let's go through it together, step by step.",
      explain: [t => 'Wait, what does ' + t + ' actually mean?', t => 'And ' + t + '? What ' + (c.isAre(t) === 'are' ? 'are those' : 'is that') + ', exactly?',
        t => 'Hold on, what ' + c.isAre(t) + ' ' + c.withA(t) + ', in plain words?', t => 'Sorry, what ' + (c.isAre(t) === 'are' ? 'were' : 'was') + ' ' + t + ' again?'],
      between: ['I see.', 'Okay…', 'Right.'],
      predictS: 'Hmm... give me a second.', exampleS: 'Can you show me an example?',
      recapS: 'Let me sum it up: ', recapT: "Exactly. You've got it.", questionS: 'Easy! I think…',
      recapCut: /^(?:quick recap|so)[.:,]?\s*/i
    };
    // a long explanation is said in two parts, with a short "I see" from the student in between
    const teach = (txt, k) => {
      const parts = String(txt).split(/(?<=[.!?])\s+/).filter(Boolean);
      const say = x => splitLine(x, 220).map(text => ({ who: 't', text }));
      if (parts.length < 2 || txt.split(/\s+/).length <= 24) return say(txt);
      let best = 1, bestD = 1e9, acc = 0; const total = txt.length;
      for (let i = 1; i < parts.length; i++) { acc += parts[i - 1].length + 1; const d = Math.abs(acc - total / 2); if (d < bestD) { bestD = d; best = i; } }
      return [...say(parts.slice(0, best).join(' ')), { who: 's', text: L.between[k % L.between.length] }, ...say(parts.slice(best).join(' '))];
    };
    // a word the text uses without explaining it (explanations from Wikipedia, see write()): the student asks, the teacher
    // answers plainly, after the text's own words
    const named1 = t => c.named && c.named(String(t).split(/\s/)[0]) ? t : lcFirst(t);
    let ne = 0;
    const explainLines = sc => (sc.explain || []).flatMap(e => [{ who: 's', text: who(e.term) ? (sv ? 'Vänta, vem ' + be + ' ' + e.term + ' egentligen?' : 'Wait, who ' + be + ' ' + e.term + ', exactly?') : L.explain[ne++ % L.explain.length](named1(e.term)) },
      ...splitLine(e.text, 220).map(text => ({ who: 't', text }))]);
    let nc = 0;
    scenes.forEach((sc, i) => {
      const n = sc.narration, lines = [];
      if (sc.type === 'hook') { lines.push({ who: 's', text: c.homework ? L.hwHook : L.hook() }, { who: 't', text: c.homework ? L.hwHookT : c.whole ? L.hookWholeT : L.hookT }); }
      else if (sc.type === 'stakes') { lines.push({ who: 's', text: L.stakes() }, ...teach(n, i)); }
      else if (sc.type === 'loop') { lines.push(...teach(n, i), { who: 's', text: L.loop }); }
      else if (sc.type === 'concept') {
        // the thing asked about, spelled as the teacher says it ("the French Revolution", "cytoplasm")
        const said = w => { const m = new RegExp('(?:^|[^\\p{L}])(' + String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![\\p{L}])', 'iu').exec(n); return keep(m ? m[1] : w); };
        const keep = t => c.named && c.named(String(t).split(/\s/)[0]) ? t : lcFirst(t);
        const card = sc.screen && sc.screen.terms && sc.screen.terms[0] && sc.screen.terms[0].term;
        const head = sc.screen && sc.screen.title && !/[=^]/.test(sc.screen.title) && sc.screen.title.split(/\s+/).length <= 4 ? sc.screen.title : '';
        const t = card ? said(card) : !c.whole && head ? said(head) : '';
        const q = c.whole && !card && nc % L.ask.length === 0 ? L.askMore[(nc / L.ask.length | 0) % L.askMore.length] : L.ask[nc % L.ask.length](nc % L.ask.length === 0 || card ? t : '');
        lines.push({ who: 's', text: card ? L.ask[0](t) : q }, ...teach(n, i), ...explainLines(sc));
        if (nc % 2 === 1) lines.push({ who: 's', text: L.react[(nc >> 1) % L.react.length] });
        nc++;
      }
      else if (sc.type === 'predict') { lines.push({ who: 't', text: N.s + ', ' + lcFirst(n) }, { who: 's', text: L.predictS }); }
      else if (sc.type === 'example') { lines.push({ who: 's', text: L.exampleS }, ...teach(n, i), ...explainLines(sc)); }
      else if (sc.type === 'recap') {
        // a long sum-up is said in a few lines, each ending at a full stop (never cut in the middle of a sentence)
        const parts = [];
        for (const sn of (L.recapS + n.replace(L.recapCut, '')).split(/(?<=[.!?])\s+/)) { if (parts.length && (parts[parts.length - 1] + ' ' + sn).length <= 220) parts[parts.length - 1] += ' ' + sn; else parts.push(...splitLine(sn, 220)); }
        lines.push(...parts.map(t => ({ who: 's', text: t })), { who: 't', text: L.recapT });
      }
      else if (sc.type === 'question') { lines.push(...teach(n, i), { who: 's', text: L.questionS }); }
      else lines.push(...teach(n, i));
      sc.lines = lines.filter(l => l.text);
      sc.narration = sc.lines.map(l => l.text).join(' ');
    });
  }

  /* ---------- the writer ---------- */
  function write(text, opts) {
    opts = opts || {};
    // the whole text, as long as it needs (every sentence read, in order), or a summary of a fixed length
    const whole = !!(opts.whole || opts.len === 'whole' || opts.len === 'series');
    const prepped = whole ? prepWhole(text) : prep(text); text = prepped.text;
    const range = Array.isArray(opts.range) ? opts.range : [8, 9, 60];
    const all = whole ? prepped.all : sentences(text);
    if (whole ? !all.length : all.length < 2 && wc(text) < 25) throw new Error('Paste at least a paragraph so there is something to explain.');
    const sents = all.length ? all : [String(text).trim()];
    const lw = words(text);
    const svScore = lw.filter(w => STOP_SV.has(w)).length, enScore = lw.filter(w => STOP_EN.has(w)).length;
    const sv = svScore > enScore * 1.2 && svScore > 4;
    const STOP = sv ? STOP_SV : STOP_EN;
    const homework = opts.mode === 'homework';

    /* key terms: phrases of 1-3 content words, scored by how often they appear, with a bonus when the text defines them.
       Without a dictionary of word classes, the words around a word tell nouns from verbs: a noun often follows "the" or
       starts a sentence; a verb is often followed by "the". */
    const DET = sv ? new Set('en ett den det de denna detta dessa sin sitt sina deras dess vår vårt våra'.split(' ')) : new Set('the a an its their this these that his her our your each every'.split(' '));
    const GENERIC = sv ? new Set('process sätt del resultat exempel ekvation fråga svar metod steg orsak sak saker lösning värde funktion'.split(' '))
      : new Set('process way part result example equation question answer method step reason thing overall main key important following number amount kind type form use lot side solution value function'.split(' '));
    const nounish = new Map(), verbish = new Map();
    const bump = (m, w) => m.set(w, (m.get(w) || 0) + 1);
    sents.forEach(s => {
      const toks = (s.match(/[\p{L}\p{N}'’-]+/gu) || []).map(w => w.toLowerCase());
      let firstContent = true;
      toks.forEach((w, i) => {
        const prev = toks[i - 1], next = toks[i + 1];
        if (prev && DET.has(prev)) bump(nounish, w);
        if (!STOP.has(w) && firstContent) { bump(nounish, w); firstContent = false; }
        if (next && DET.has(next) && i > 0) bump(verbish, w);
        if (!sv && /(?:ed|ing)$/.test(w) && !(prev && DET.has(prev))) bump(verbish, w);
        if (!sv && i > 0 && /[^s]s$/.test(w) && prev && !STOP.has(prev) && !DET.has(prev) && i <= 3) bump(verbish, w);   // "Gravity pulls"
      });
    });
    const VERBS = new Set(('take make use give find form produce release contain control carry cause change help show keep become begin call come happen include increase decrease reduce ' +
      'allow create move live grow lead mean need provide require absorb convert break build store transport enter leave travel spread follow pull push fall rise turn ' +
      'work act react combine depend determine develop describe explain measure consist occur exist remain seem appear affect protect support connect divide multiply ' +
      'add subtract equal fix fit put set run see look feel know think say tell ask try start stop end open close kill win lose pay buy sell send receive hold bring ' +
      'get go let eat drink breathe burn heat cool melt freeze boil flow pass reach return hit cut mix separate attract repel reflect emit transform transfer execute ' +
      'storm proclaim declare rule vote elect fight invade attack defend sign trade check solve write read lean show stand sit lie die born marry found place').split(' '));
    const IRREG = new Set('began took made gave found became came led meant grew fell rose ran saw knew thought said told held brought got went ate drank built spread kept left lost paid sold sent won wrote stood sat lay died born began begun taken given known shown grown fallen risen seen'.split(' '));
    const verbForm = w => { if (sv) return /(?:as|ade|ande|ende)$/.test(w) && w.length > 4; if (IRREG.has(w)) return 'inflected'; if (VERBS.has(w)) return 'base';
      for (const [suf, rep] of [['ies', 'y'], ['es', ''], ['s', ''], ['ed', ''], ['ed', 'e'], ['ing', ''], ['ing', 'e'], ['d', '']]) if (w.endsWith(suf) && VERBS.has(w.slice(0, -suf.length) + rep)) return 'inflected';
      if (/^(\w+?)(\w)\2(?:ed|ing)$/.test(w) && VERBS.has(w.replace(/(\w)\1(?:ed|ing)$/, '$1'))) return 'inflected';
      return false; };
    const before = new Map(), seen = new Map();
    sents.forEach(s => { const toks = (s.match(/[\p{L}\p{N}'’-]+/gu) || []).map(w => w.toLowerCase()); toks.forEach((w, i) => { bump(seen, w); if (toks[i + 1] && !STOP.has(toks[i + 1]) && !DET.has(toks[i + 1]) && !/^\d/.test(toks[i + 1])) bump(before, w); }); });
    const modifier = w => (seen.get(w) || 0) >= 2 && (before.get(w) || 0) / seen.get(w) >= 0.8;
    const subjectOf = sentence => {
      const toks = (String(sentence).match(/[\p{L}\p{N}'’-]+/gu) || []); const out = [];
      for (let i = 0; i < toks.length && out.length < 4; i++) {
        const w = toks[i], lw = w.toLowerCase();
        if (!out.length && DET.has(lw)) continue;
        const nameGoesOn = /^\p{Lu}/u.test(w) && toks[i + 1] && /^\p{Lu}/u.test(toks[i + 1]) && !(i === 0 && DET.has(lw));   // "First World War"
        if (!nameGoesOn && (STOP.has(lw) || DET.has(lw) || verbForm(lw) || /\d/.test(w))) break;
        out.push(w);
      }
      return out.join(' ');
    };
    const subj0 = subjectOf(sents[0] || ''), subj0Key = words(subj0).filter(w => !STOP.has(w)).map(stem).join(' ');
    const heading = (() => {
      const first = String(text).trim().split('\n')[0].trim();
      if (first.length <= 60 && wc(first) <= 7 && !/[()]/.test(first) && !/[,;]/.test(first) && (first.length < String(text).trim().length)) return first;
      const lead = (String(text).trim().match(/^[^.!?\n]{3,60}[.!?]?/) || [''])[0].trim();
      const lw2 = words(lead);
      if (lw2.length >= 1 && lw2.length <= 6 && !lw2.some(w => verbForm(w) || /^(?:is|are|was|were|är|var)$/.test(w)) && /[.]$/.test(lead)) return lead;
      return '';
    })();
    const headWords = new Set(words(heading).filter(w => !STOP.has(w)).map(stem));
    const secHeads = prepped.heads.map(h => ' ' + words(h).filter(w => !STOP.has(w)).map(stem).join(' ') + ' ');
    // a name or a proper adjective: the text itself writes it with a capital in the middle of a sentence ("…allowed French
    // troops…", "the CFA franc"), so it keeps that capital wherever it is said ("French intervention", never "french")
    const named = w => /^\p{Lu}/u.test(w || '') && new RegExp('[\\p{Ll},;:]\\s+' + String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'u').test(String(text));
    const phraseCount = new Map(), firstSeen = new Map(), variants = new Map();
    const display = { has: k => variants.has(k), set: (k, v) => { if (!variants.has(k)) variants.set(k, new Map([[v, 1]])); }, get: k => {
      const m = variants.get(k); if (!m) return undefined; let best = null, bv = -1; m.forEach((c, v) => { if (c > bv) { best = v; bv = c; } }); return best; } };
    sents.forEach((s, si) => {
      const toks = (s.match(/[\p{L}\p{N}'’-]+/gu) || []);
      for (let i = 0; i < toks.length; i++) {
        for (let n = 1; n <= 3 && i + n <= toks.length; n++) {
          const span = toks.slice(i, i + n), low = span.map(w => w.toLowerCase());
          if (STOP.has(low[0]) || STOP.has(low[n - 1]) || low.some(w => /^\d+$/.test(w) || w.length < 2)) continue;
          if (n === 3 && STOP.has(low[1]) && low[1] !== (sv ? 'av' : 'of')) continue;
          if (n === 2 && (STOP.has(low[1]) || STOP.has(low[0]))) continue;
          if (n === 1 && (low[0].length < 4 || STOP.has(low[0]))) continue;
          const key = low.map(stem).join(' ');
          phraseCount.set(key, (phraseCount.get(key) || 0) + 1);
          if (!firstSeen.has(key)) firstSeen.set(key, si);
          // a capital that only starts the sentence doesn't count as the term's spelling
          const spelled = i === 0 && /^\p{Lu}\p{Ll}/u.test(span[0]) && !named(span[0]) ? [span[0].toLowerCase(), ...span.slice(1)].join(' ') : span.join(' ');
          const vm = variants.get(key) || new Map(); vm.set(spelled, (vm.get(spelled) || 0) + (i === 0 ? 0.5 : 1)); variants.set(key, vm);
        }
      }
    });
    const DEF = sv ? /^(?:en |ett |den |det )?(.{3,48}?)\s+(?:är|kallas|betyder|innebär|beskriver)\s+(.{6,})$/i
      : /^(?:an? |the )?(.{3,48}?)\s+(?:is|are|means|refers to|is called|are called|is known as|describes|is defined as)\s+(.{6,})$/i;
    const PREP = sv ? /^(?:i|på|under|efter|före|när|om|av|med|för|vid|sedan)\b/i : /^(?:in|on|at|during|after|before|when|if|by|for|with|from|since|while|as|so|then)\b/i;
    const defs = new Map();     // term key -> definition sentence index
    sents.forEach((s, si) => {
      const m = s.match(DEF); if (!m) return;
      const subj = m[1].replace(/^[^\p{L}]+/u, '').trim(); if (wc(subj) > 4 || wc(subj) < 1 || PREP.test(subj) || /\d/.test(subj)) return;
      if (findFormula(m[2]) || /^(?:also|not|very|often|usually|mainly|the same|a lot)\b/i.test(m[2])) return;
      const key = words(subj).filter(w => !STOP.has(w)).map(stem).join(' ');
      if (key && !defs.has(key)) { defs.set(key, si); phraseCount.set(key, (phraseCount.get(key) || 0) + 2); if (!display.has(key)) { display.set(key, subj); firstSeen.set(key, si); } }
    });
    const scored = [...phraseCount.entries()].map(([k, c]) => {
      const parts = k.split(' '), n = parts.length, disp = display.get(k) || k, lowDisp = disp.toLowerCase().split(' ');
      let sc = c * (1 + 0.6 * (n - 1)) * (defs.has(k) ? 2.2 : 1);
      const isSubj0 = n >= 2 && subj0Key && k === subj0Key;
      if (c < 2 && !defs.has(k) && !isSubj0) sc *= 0.35;
      if (isSubj0) sc *= 2;
      if (parts.some(w => headWords.has(w))) sc *= 2;
      const inHeads = secHeads.filter(h => h.includes(' ' + k + ' ')).length;   // a phrase that names several sections is what the guide is about
      if (inHeads >= 2) sc *= 1 + Math.min(3, inHeads) * (n >= 2 ? 1.2 : 0.4);
      if (subj0Key && (k === subj0Key || (n === 1 && subj0Key.split(' ').pop() === k))) sc *= 2.5;
      if (homework && /\b(?:theorem|law|rule|formula|principle|equation|method|sats|satsen|lag|lagen|regel|regeln|formel|formeln)\b/i.test(disp)) sc *= 4;
      const head = lowDisp[n - 1];
      if (GENERIC.has(head) || GENERIC.has(lowDisp[0])) sc *= 0.3;
      if (n === 1) {
        const w = lowDisp[0], nn = nounish.get(w) || 0, vv = verbish.get(w) || 0, vf = verbForm(w);
        sc *= (1 + 0.4 * Math.min(nn, 4)) * (vv > nn ? 0.3 : 1);
        if (vf === 'inflected' || (vf && sv)) sc *= 0.2; else if (vf === 'base' && nn < 1) sc *= 0.5;
        if (modifier(w)) sc *= 0.35;
        if (!sv && /(?:ive|ous|ful|less|able|ible|ly)$/.test(w) && !nn) sc *= 0.4;
      } else {
        if ((verbish.get(head) || 0) > (nounish.get(head) || 0)) sc *= 0.4;
        if (verbForm(lowDisp[0])) sc *= 0.2;
        if (lowDisp.slice(1).some(w => { const vf = verbForm(w); return vf === 'inflected' || (vf === 'base' && !(nounish.get(w) || 0)); })) sc *= 0.2;
        if (!sv && /(?:al|ive|ous|ic|ful|less|able|ible)$/.test(head)) sc *= 0.3;
        if (n === 3 && c < 2 && !isSubj0) sc *= 0.3;
      }
      return { key: k, disp, sc, first: firstSeen.get(k), count: c };
    }).sort((a, b) => b.sc - a.sc || a.first - b.first);
    // a phrase that covers at least half the uses of one of its words stands in for that word ("right triangle", not "right")
    const byKey = new Map(scored.map(t => [t.key, t]));
    for (const t of scored) {
      const ws = t.key.split(' '); if (ws.length < 2 || t.count < 2) continue;
      for (const w of ws) { const single = byKey.get(w); if (single && t.count >= 0.5 * single.count && t.sc < single.sc) { t.sc = single.sc * 1.01; single.sc *= 0.5; } }
    }
    scored.sort((a, b) => b.sc - a.sc || a.first - b.first);
    const terms = [];
    const floor = scored.length ? scored[0].sc * 0.12 : 0;
    for (const t of scored) {
      if (terms.length >= 8) break;
      t.strong = t.sc >= floor;
      if (terms.some(u => (' ' + u.key + ' ').includes(' ' + t.key + ' ') || (' ' + t.key + ' ').includes(' ' + u.key + ' '))) continue;
      terms.push(t);
    }
    let topic = terms[0] ? terms[0].disp : (sv ? 'det här ämnet' : 'this topic');
    const lowerFirst = t => !sv && /^(?:The|A|An)\s+\p{Lu}/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) :   // "what is the French Revolution"
      /^\p{Lu}\p{Ll}+(?:\s|$)/u.test(t) && !/^(?:I|[A-ZÅÄÖ]{2,})\b/.test(t) && words(t).length > 1 && !named(t.split(/\s/)[0]) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
    let subject = '';
    if (heading) { subject = lowerFirst(heading.replace(/[.:]+$/, '')); if (/^\p{Lu}\p{Ll}+$/u.test(subject) && new RegExp('(?:^|[^\\p{L}])' + subject.toLowerCase() + '(?![\\p{L}])', 'u').test(String(text).slice(subject.length))) subject = subject.toLowerCase(); }
    else if (terms[0] && subj0 && wc(subj0) >= 2 && (' ' + subj0Key + ' ').includes(' ' + terms[0].key + ' ')) {
      const det = /^the\s/i.test(sents[0]) && !sv ? 'the ' : '';
      subject = det + subj0;
    }
    if (subject) topic = subject;
    /* a person as the topic ("Napoleon Bonaparte", "Gustav Vasa"): every word a name, the text says "he" or "she" about
       them, and the topic is no war, union or river. Asked about with "who" ("Who was Gustav Vasa, really?", not "What
       is…"), and a sentence that begins "He was born…" right after one about them is said with their name. */
    const NOT_PERSON = sv ? /(?:unionen|riket|kriget|krigen|freden|revolutionen|staden|landet|ön|öarna|sjön|floden|berget|bergen|kyrkan|partiet|bolaget|perioden|tiden|eran|dynastin|reformationen|upplysningen|pesten)$/i
      : /\b(?:revolution|wars?|empire|union|republic|kingdom|treaty|act|river|mountains?|sea|ocean|islands?|church|party|company|age|period|era|dynasty|movement|league|council|states?|city|bay|lake|desert|plan|deal|crisis|wall|canal|bridge|tower|palace|castle|cathedral|museum|university|school|code|laws?|theory|effect|cycle|system|model|process|principle|equation|reaction|road|trade|plague|famine|rebellion|uprising|reformation|renaissance|enlightenment|games|cup|prize|award)$/i;
    const nameWords = String(topic || '').replace(/^(?:the|den|det)\s+/i, '').trim();
    const personName = nameWords && nameWords.split(/\s+/).length <= 4 && nameWords.split(/\s+/).every(w => /^\p{Lu}/u.test(w) || /^(?:von|van|der|de|la|af|da|di|of|bin|ibn|al)$/i.test(w)) &&
      !NOT_PERSON.test(nameWords) && (String(text).match(sv ? /(?:^|[^\p{L}])(?:han|hon|hans|hennes|honom)(?![\p{L}])/giu : /\b(?:he|she|his|her|him)\b/gi) || []).length >= 2 &&
      String(text).includes(nameWords) ? nameWords : '';
    const past = sv ? /(?:^|[^\p{L}])(?:var|blev|föddes|dog|levde)(?![\p{L}])/iu.test(text) : /\b(?:was|were|became|died)\b/i.test(text);
    const isPerson = t => !!personName && String(t || '').replace(/^(?:the|den|det)\s+/i, '').trim() === personName;
    if (homework) { const mi = terms.findIndex(t => /\b(?:theorem|law|rule|formula|principle|equation|method|sats|satsen|lag|lagen|regel|regeln|formel|formeln)\b/i.test(t.disp)); if (mi > 0) { const [m] = terms.splice(mi, 1); m.strong = true; terms.unshift(m); } }
    const strong = terms.filter(t => t.strong);       // weaker terms only serve as wrong answers in the quiz
    const termOf = s => { const ws = words(s).map(stem).join(' '); return strong.find(t => (' ' + ws + ' ').includes(' ' + t.key + ' ')); };

    /* sentence ranking: shared content words between sentences (a light TextRank), plus bonuses */
    const bags = sents.map(s => new Set(words(s).filter(w => !STOP.has(w) && w.length > 2).map(stem)));
    const N = sents.length; let rank = new Array(N).fill(1);
    if (N > 2 && N <= 600) {
      const W = bags.map((a, i) => bags.map((b, j) => { if (i === j || !a.size || !b.size) return 0; let o = 0; a.forEach(w => { if (b.has(w)) o++; }); return o / (Math.log(a.size + 1) + Math.log(b.size + 1)); }));
      const out = W.map(r => r.reduce((x, y) => x + y, 0) || 1);
      for (let it = 0; it < 24; it++) rank = rank.map((_, i) => 0.15 + 0.85 * W.reduce((acc, row, j) => acc + (row[i] ? row[i] * rank[j] / out[j] : 0), 0));
    }
    const focusWords = new Set(words(opts.focus || '').filter(w => !STOP.has(w)).map(stem));
    const score = sents.map((s, i) => {
      const n = wc(s);
      let v = rank[i] * (1 + (termOf(s) ? 0.6 : 0) + ([...defs.values()].includes(i) ? 0.6 : 0) + (i < Math.max(2, N * 0.15) ? 0.3 : 0));
      if (focusWords.size) { let hit = 0; bags[i].forEach(w => { if (focusWords.has(w)) hit++; }); v *= 1 + hit; }
      if (n > 45) v *= 0.6; if (n < 6) v *= 0.6; if (/\?$/.test(s) && !homework) v *= 0.5;
      return v;
    });

    /* a sentence that leans on the one before it ("It takes place in…", "Using light, it combines them…", "This is
       called…") makes no sense read out on its own */
    const LEANS = sv ? /^(?:den|de|dem|han|hon|dess|deras|sådan|sådana)\b|^(?:detta|denna|dessa|det)\s+(?:är|var|kallas|betyder|innebär|gör|leder|kan|ger)\b/i
      : /^(?:it|its|they|them|their|he|she|his|her)\b|^(?:this|that|these|those)\s+(?:is|are|was|were|means|meant|makes|made|happens|happened|leads|led|can|could|will|would|explains|shows|allows|lets|gives|causes|caused)\b/i;
    const leans = s => { const t = String(s).trim(); return LEANS.test(t) || LEANS.test(t.replace(/^[^,]{1,60},\s+/, '')); };
    /* narration from a source sentence: spoken, short, no symbols */
    const formulaOf = new Map();
    const speakable = (s, maxW, keepAsides) => {
      let t = (keepAsides ? String(s).replace(/\s\(([^()]{1,160})\)/g, (m, a) => /^(?:see |cf\.|fig)/i.test(a) ? ' ' : /\p{L}{3,}/u.test(a) && !/[=^+*/]|\d\p{L}|\p{L}\d/u.test(a) ? ', ' + a + ',' : m) : dropAsides(s)).replace(/\[[^\]]{0,80}\]/g, ' ').replace(/["“”]/g, '').replace(/\s+/g, ' ').replace(/,\s*([,.;:!?])/g, '$1').trim();
      const f = findFormula(t); if (f) t = t.replace(f, ' ' + speakFormula(f, sv) + ' ');
      t = t.replace(/%/g, sv ? ' procent' : ' percent').replace(/&/g, sv ? ' och ' : ' and ').replace(/\s*[;:]\s*/g, ', ').replace(/\s+/g, ' ');
      const net = spokenNet(); if (net && net.spoken) t = net.spoken(t, sv ? 'sv' : 'en');
      return endDot(cutWords(t, maxW));
    };
    // a sentence that leans on the one before is read together with it
    // "He was born in Corsica" after "Napoleon Bonaparte was a French military leader": said with the name, not after
    // the sentence before it again (only when the sentence before is about the person, so "he" is really them)
    const PRON1 = sv ? /^(?:han|hon)(?=\s)/i : /^(?:he|she)(?=\s)/i, POSS1 = sv ? /^(?:hans|hennes)(?=\s)/i : /^(?:his|her)(?=\s)/i;
    // the sentences before, back to the last one not begun with "he": is it about the person? ("His brother Joseph became
    // king" is about Joseph, so a "He ruled Spain" after it keeps its "He")
    const aboutPerson = si => { for (let j = si - 1; j >= 0 && j >= si - 3; j--) { const t = String(sents[j]).trim(); if (PRON1.test(t)) continue; return t.startsWith(personName) || t.startsWith(personName.split(/\s+/).pop() + ' '); } return false; };
    const withName = (si, maxW) => {
      const t = String(sents[si]).trim();
      if (!personName || si === 0 || !(PRON1.test(t) || POSS1.test(t)) || !aboutPerson(si)) return '';
      const poss = sv ? (/s$/i.test(personName) ? personName : personName + 's') : personName + "'s";
      return speakable(PRON1.test(t) ? t.replace(PRON1, personName) : t.replace(POSS1, poss), maxW);
    };
    const sayOf = (si, maxW, readBefore) => withName(si, maxW) || (leans(sents[si]) && si > 0 && !readBefore.includes(si - 1) ? speakable(sents[si - 1], Math.round(maxW * 0.7)) + ' ' : '') + speakable(sents[si], maxW);
    // the gist of a sentence for the recap: its main clause, at most 14 words
    const gist = s => {
      let t = speakable(String(s).replace(SEQ, ''), 60).replace(/[.!?]+$/, '');
      if (wc(t) > 20) {
        const m = t.match(/^(.{20,}?)(?:,\s*(?:which|where|who|while|so|but|because|vilket|där|som|men|eftersom)\b|;\s| – | — )/i);
        t = m && wc(m[1]) >= 6 && wc(m[1]) <= 20 ? m[1] : '';
      }
      return t ? cap1(t) : '';
    };
    // a definition as a quiz clue: whole if it fits, else up to a natural break (never in the middle of a list)
    const clauseOf = (d, max) => {
      d = String(d).replace(/[.!?]+$/, '').trim(); if (d.length <= max) return d;
      const m = d.slice(0, max).match(/^(.{30,}?)(?:,\s*(?:which|where|who|while|so|but|because|vilket|där|som|men|eftersom)\b|;\s| – | — )/i);
      return m ? m[1] : shortPhrase(d, max) + '…';
    };

    const isAre = IS_ARE, withA = withAFor(sv);
    const [minS, maxS, secs] = range;
    const wordBudget = Math.round(secs * 2.5);
    const fixed = 6;                                            // hook, stakes, promise, guess, recap, question
    let nConcepts = Math.max(1, Math.min(maxS - fixed - 1, Math.max(minS - fixed - 1, Math.round((wordBudget - 70) / 20))));
    const scenes = [];
    const T = sv ? {
      hookQ: t => 'Vad är egentligen ' + t + '?', hookBig: t => shortPhrase('Vad är ' + t, 39) + '?',
      hookSay: t => 'Vet du vad ' + t + ' egentligen är? Om en minut gör du det.',
      hookWhole: t => 'Vet du vad ' + t + ' egentligen är? Vi går igenom det tillsammans, steg för steg.',
      stakes: t => 'Förstår du ' + t + ' blir resten av ämnet mycket lättare.',
      loop: (a, b) => 'När vi är klara kan du förklara ' + a + (b ? ' och ' + b : '') + ' med egna ord.',
      predict: t => t ? 'Pausa och gissa: vad tror du att ' + t + ' är?' : 'Pausa och gissa: vad tror du kommer härnäst?',
      predictLink: (t, topic) => 'Pausa och gissa: vad tror du att ' + t + ' har med ' + topic + ' att göra?',
      exampleLead: 'Så här ser det ut i praktiken: ',
      recapSay: (a, b, c) => 'Snabb sammanfattning: ' + [a, b, c].filter(Boolean).join(', ') + '.',
      recapFacts: f => 'Snabb sammanfattning. ' + f.join('. ') + '.',
      question: t => 'Kan du nu förklara vad ' + t + ' är?',
      quizWhich: d => 'Vilket begrepp passar beskrivningen: "' + d + '"?',
      quizBlank: s => 'Fyll i luckan: ' + s,
      recallQ: t => 'Förklara med egna ord vad ' + t + ' är.',
      deeper: t => 'Mer om ' + t,
      focus: t => 'Förklara ' + t + ' mer ingående, med texten som sammanhang.',
      hwHook: 'Kör du fast på uppgiften? Vi knäcker metoden tillsammans.', hwBig: 'Vi knäcker den',
      hwStakes: 'Kan du metoden kan du lösa alla uppgifter av den här typen.',
      hwLoop: 'När vi är klara vet du precis hur du ska börja.',
      hwGiven: 'Börja med att skriva upp vad uppgiften ger dig och vad den frågar efter.',
      hwRule: t => 'Uppgiften handlar om ' + t + '. Tänk på vad ' + t + ' betyder innan du räknar.',
      hwPredict: 'Pausa och gissa: vilken regel passar den här uppgiften?',
      hwExample: 'Skriv upp regeln, sätt in dina värden och räkna ett steg i taget. Kontrollera sedan att svaret är rimligt.',
      hwRecap: ['Vad ges, vad frågas', 'Välj rätt regel', 'Kontrollera svaret'],
      hwQuestion: 'Prova nu din egen uppgift. Vad är ditt första steg?',
      hwQuizQ: 'Vad ska du göra först i en sådan här uppgift?',
      hwQuizOpts: ['Skriva upp vad som ges och vad som frågas', 'Gissa svaret direkt', 'Hoppa till sista steget', 'Kopiera siffrorna utan att läsa'],
      hwWhy: 'Med givna värden och frågan framför dig ser du vilken regel som passar.',
      hwRecallQ: 'Förklara med egna ord hur du angriper en sådan här uppgift.',
      hwRecallA: 'Jag skriver upp vad som ges och vad som frågas, väljer regeln, räknar steg för steg och kontrollerar svaret.',
      given: 'Givet', asked: 'Sökt', steps: 'Steg', recapTitle: 'Sammanfattning', exampleTitle: 'Exempel'
    } : {
      hookQ: t => 'What ' + isAre(t) + ' ' + withA(t) + ', really?', hookBig: t => shortPhrase('What ' + isAre(t) + ' ' + withA(t), 39) + '?',
      hookSay: t => 'Do you actually know what ' + withA(t) + ' ' + isAre(t) + '? In a minute, you will.',
      hookWhole: t => 'Do you actually know what ' + withA(t) + ' ' + isAre(t) + "? Let's go through it together, step by step.",
      stakes: t => 'Once you get ' + t + ', the rest of this topic gets much easier.',
      loop: (a, b) => "By the end, you'll be able to explain " + a + (b ? ' and ' + b : '') + ' in your own words.',
      predict: t => t ? 'Pause and guess: what do you think ' + t + ' ' + isAre(t) + '?' : 'Pause and guess: what do you think comes next?',
      predictLink: (t, topic) => 'Pause and guess: what do you think ' + t + ' ' + (isAre(t) === 'are' ? 'have' : 'has') + ' to do with ' + topic + '?',
      exampleLead: "Here's how it plays out: ",
      recapSay: (a, b, c) => 'Quick recap: ' + [a, b, c].filter(Boolean).join(', ') + '.',
      recapFacts: f => 'Quick recap. ' + f.join('. ') + '.',
      question: t => 'So, can you explain what ' + withA(t) + ' ' + isAre(t) + '?',
      quizWhich: d => 'Which term matches this description: "' + d + '"?',
      quizBlank: s => 'Fill in the blank: ' + s,
      recallQ: t => 'In your own words, explain what ' + withA(t) + ' ' + isAre(t) + '.',
      deeper: t => 'More about ' + t,
      focus: t => 'Explain ' + t + ' in more depth, using the source as context.',
      hwHook: "Stuck on this task? Let's crack the method together.", hwBig: "Let's crack it",
      hwStakes: 'Once you know the method, you can solve every task like this one.',
      hwLoop: "By the end, you'll know exactly how to start.",
      hwGiven: 'First, write down what the task gives you and what it asks for.',
      hwRule: t => 'This task is about ' + t + '. Remind yourself what ' + t + ' means before you calculate.',
      hwPredict: 'Pause and guess: which rule fits this task?',
      hwExample: 'Write down the rule, put in your values and work one step at a time. Then check that the answer makes sense.',
      hwRecap: ['Given and asked', 'Pick the right rule', 'Check your answer'],
      hwQuestion: "Now try your own task the same way. What's your first step?",
      hwQuizQ: 'What should you do first in a task like this?',
      hwQuizOpts: ['Write down what is given and what is asked', 'Guess the answer straight away', 'Skip to the last step', 'Copy the numbers without reading'],
      hwWhy: 'With the given values and the question in front of you, you can see which rule fits.',
      hwRecallQ: 'In your own words, explain how you approach a task like this.',
      hwRecallA: 'I write down what is given and what is asked, pick the rule, work step by step and check the answer.',
      given: 'Given', asked: 'Asked', steps: 'Steps', recapTitle: 'Recap', exampleTitle: 'Example'
    };
    if (personName) {                                            // a person: "who", in the text's own tense
      const be = sv ? (past ? 'var' : 'är') : (past ? 'was' : 'is'), O = Object.assign({}, T);
      T.predictNext = t => sv ? 'Pausa och gissa: vad tror du att ' + t + ' gjorde sedan?' : 'Pause and guess: what do you think ' + t + ' did next?';
      Object.assign(T, sv ? {
        hookQ: t => isPerson(t) ? 'Vem ' + be + ' egentligen ' + t + '?' : O.hookQ(t), hookBig: t => isPerson(t) ? shortPhrase('Vem ' + be + ' ' + t, 39) + '?' : O.hookBig(t),
        hookSay: t => isPerson(t) ? 'Vet du vem ' + t + ' egentligen ' + be + '? Om en minut gör du det.' : O.hookSay(t),
        hookWhole: t => isPerson(t) ? 'Vet du vem ' + t + ' egentligen ' + be + '? Vi går igenom det tillsammans, steg för steg.' : O.hookWhole(t),
        stakes: t => isPerson(t) ? 'Vet du vem ' + t + ' ' + be + ' blir resten av ämnet mycket lättare.' : O.stakes(t),
        question: t => isPerson(t) ? 'Kan du nu förklara vem ' + t + ' ' + be + '?' : O.question(t),
        recallQ: t => isPerson(t) ? 'Förklara med egna ord vem ' + t + ' ' + be + '.' : O.recallQ(t)
      } : {
        hookQ: t => isPerson(t) ? 'Who ' + be + ' ' + t + ', really?' : O.hookQ(t), hookBig: t => isPerson(t) ? shortPhrase('Who ' + be + ' ' + t, 39) + '?' : O.hookBig(t),
        hookSay: t => isPerson(t) ? 'Do you actually know who ' + t + ' ' + be + '? In a minute, you will.' : O.hookSay(t),
        hookWhole: t => isPerson(t) ? 'Do you actually know who ' + t + ' ' + be + "? Let's go through it together, step by step." : O.hookWhole(t),
        stakes: t => isPerson(t) ? 'Once you know who ' + t + ' ' + be + ', the rest of this topic gets much easier.' : O.stakes(t),
        question: t => isPerson(t) ? 'So, can you explain who ' + t + ' ' + be + '?' : O.question(t),
        recallQ: t => isPerson(t) ? 'In your own words, explain who ' + t + ' ' + be + '.' : O.recallQ(t)
      });
    }
    const tName = t => (t && t.disp) || topic;
    const lowName = tName;
    const POSES_CONCEPT = ['point', 'idle', 'point', 'happy', 'point', 'idle'];

    let quiz = [], deeper = null, title, duoTerm = tName(terms[0]);
    if (homework) {
      title = shortPhrase((sv ? 'Så löser du: ' : 'How to solve: ') + tName(terms[0]), 48);
      const nums = [...new Set((String(text).match(/\d+(?:[.,]\d+)?\s*(?:%|cm|mm|m|km|kg|g|s|h|°C|N|J|W|kr|\$)?/g) || []).map(x => x.trim()))].slice(0, 3);
      const ask = sents.find(s => /\?$/.test(s)) || sents[sents.length - 1];
      scenes.push({ type: 'hook', pose: 'surprised', narration: T.hwHook, screen: { big: T.hwBig } });
      if (maxS > 7) scenes.push({ type: 'stakes', pose: 'point', narration: T.hwStakes, screen: { title: tName(terms[0]) } });
      scenes.push({ type: 'loop', pose: 'idle', narration: T.hwLoop, screen: { big: sv ? 'Hur börjar man?' : 'How do I start?' } });
      scenes.push({ type: 'concept', pose: 'point', narration: T.hwGiven, screen: { title: T.given + ' / ' + T.asked, items: [('*' + T.given + '*: ' + (nums.join(', ') || '…')).slice(0, 34), ('*' + T.asked + '*: ' + shortPhrase(ask.replace(/\?$/, ''), 24)).slice(0, 34)] } });
      terms.slice(0, Math.max(maxS > 7 ? 1 : 0, nConcepts - 1)).forEach((t, i) => {
        const defIdx = defs.get(t.key);
        const narr = defIdx != null ? speakable(sents[defIdx], 24) : T.hwRule(lowName(t));
        const f = findFormula(defIdx != null ? sents[defIdx] : '') || (i === 0 ? findFormula(text) : null);
        scenes.push({ type: 'concept', pose: POSES_CONCEPT[i % POSES_CONCEPT.length], narration: narr, screen: { title: shortPhrase(titleCase(tName(t)), 40), formula: f ? toLatex(f) : undefined, items: f ? [] : ['*' + shortPhrase(tName(t), 30) + '*'] } });
      });
      scenes.push({ type: 'predict', pose: 'thinking', narration: T.hwPredict, screen: { big: sv ? 'Pausa och gissa' : 'Pause and guess' } });
      scenes.push({ type: 'example', pose: 'happy', narration: T.hwExample, screen: { title: T.steps, items: T.hwRecap.map((x, i) => (i + 1) + '. *' + x + '*').map(x => x.slice(0, 34)) } });
      scenes.push({ type: 'recap', pose: 'point', narration: T.recapSay(...T.hwRecap.map(x => x.toLowerCase())), screen: { title: T.recapTitle, items: T.hwRecap.map(x => '*' + x + '*') } });
      scenes.push({ type: 'question', pose: 'confused', narration: T.hwQuestion, screen: { big: sv ? 'Ditt första steg?' : 'Your first step?' } });
      const order = [0, 1, 2, 3].sort((a, b) => hash(a + title) - hash(b + title));
      quiz.push({ kind: 'mcq', q: T.hwQuizQ, options: order.map(i => T.hwQuizOpts[i]), answer: order.indexOf(0), why: T.hwWhy });
      if (terms.length >= 2) {
        const opts2 = [terms[0], ...terms.slice(1, 4)].map(t => tName(t)); const ord2 = opts2.map((_, i) => i).sort((a, b) => hash(b + 'q2' + title) - hash(a + 'q2' + title));
        quiz.push({ kind: 'mcq', q: sv ? 'Vilket begrepp handlar uppgiften mest om?' : 'Which idea is this task mostly about?', options: ord2.map(i => opts2[i]), answer: ord2.indexOf(0), why: (sv ? 'Uppgiften bygger på ' : 'The task is built on ') + lowName(terms[0]) + '.' });
      }
      quiz.push({ kind: 'recall', q: T.hwRecallQ, answer: T.hwRecallA });
    } else {
      const defIdxs = new Set(defs.values());
      const EX = sv ? /\b(till exempel|t\.ex|exempelvis|som när|tänk dig)\b/i : /\b(for example|for instance|e\.g\.|such as|imagine|consider)\b/i;
      const used = new Set();
      let concepts = [], recapIdx = [], hookTerm = subject || lowName(terms[0]);
      /* what goes on the board for a few sentences: the visual that fits what they say (see "board visuals" above) */
      const nounPhrase = c => {
        const a = subjectOf(c); if (!a) return '';
        const last = a.split(/\s+/).pop(), at = c.toLowerCase().indexOf(last.toLowerCase());
        const m = at >= 0 ? c.slice(at + last.length).match(/^\s+(and|or|och|eller)\s+(.+)$/i) : null;
        const b = m ? subjectOf(m[2]) : '';
        return b ? a + ' ' + m[1].toLowerCase() + ' ' + b : a;                 // "the clergy and the nobles" -> "clergy and nobles"
      };
      const ctx = { sv, subjectOf: c => subjectOf(c), nounPhrase, isVerb: w => !!verbForm(String(w).toLowerCase()) || /ed$/i.test(w) };
      // a term card names a thing and says what it is: "Acceleration is the derivative of velocity", not "The reason is that…",
      // "What is the order…?" or "This is called…"
      const NOT_TERM = /^(?:there|this|that|these|those|it|its|they|we|our|you|your|he|she|his|her|their|what|which|who|how|why|where|when|because|since|if|although|though|so|thus|then|notice|note|example|here|det|den|detta|denna|dessa|vad|vilken|vilket|hur|varför|när|eftersom|om|så)\b/i;
      const VAGUE = /^(?:same|reason|rule|general rule|goal|aim|purpose|step|next step|first step|last step|result|answer|problem|idea|point|question|solution|thing|way|key|trick|fact|case|answer|units?(?:\s+of\s+\S+)?)$/i;
      const defCard = s => {
        const m = String(s).match(DEF); if (!m || /\?\s*$/.test(s)) return null;
        const subj = m[1].replace(/^[^\p{L}]+/u, '').trim();
        if (NOT_TERM.test(subj) || VAGUE.test(subj.replace(/^(?:the|a|an)\s+/i, '')) || /[:,;]/.test(subj)) return null;
        if (!/^(?:an?|the|any|one|how|when|what|something|someone|en|ett|den|det|när|hur)\s/i.test(m[2]) && !/\b(?:means|refers to|is called|are called|is known as|is defined as|describes|betyder|innebär|kallas|beskriver)\s/i.test(s)) return null;
        if (wc(subj) > 4 || wc(subj) < 1 || PREP.test(subj) || /\d/.test(subj) || findFormula(m[2]) || /^(?:also|not|very|often|usually|mainly|the same|a lot|made|found|used|able)\b/i.test(m[2]) || /^(?:all|some|many|most|every|each|no|these|those|such|both|other|alla|vissa|många|de flesta|varje)\b/i.test(subj)) return null;
        return { term: cap1(shortPhrase(subj, 40)), def: lcFirst(mainClause(m[2], 100)) };
      };
      const keyItem = ss => { const t = ss.map(termOf).find(Boolean); if (t) used.add(t.key); return t ? ['*' + shortPhrase(tName(t), 30) + '*'] : []; };
      function boardFor(gp) {
        const ss = gp.idx.map(i => sents[i]);
        if (gp.kind === 'list' || gp.kind === 'steps') {
          const steps = gp.idx.filter(i => !gp.intro || i !== gp.intro).map(i => stepOf(sents[i])).filter(Boolean);
          if (gp.kind === 'list' && !gp.ordered && steps.length <= 4) return { text: gp.intro != null ? boardLine(sents[gp.intro]) : undefined, items: steps.map(x => shortPhrase(x, 60)) };
          return steps.length >= 2 ? { steps } : { text: boardLine(ss[0]) };
        }
        if (gp.kind === 'timeline') return { timeline: ss.map(x => { const d = dateIn(x); return { when: shortPhrase(d.text.replace(/^the\s+/i, ''), 24), what: eventOf(x, d, ctx) }; }) };
        if (gp.kind === 'parts') return { parts: { whole: gp.parts.whole, items: gp.parts.items.map(x => ({ name: x.name, role: x.role })) } };
        const f = ss.map(findFormula).find(Boolean);
        if (f) return { formula: toLatex(f), text: boardLine(ss[0]), items: keyItem(ss).slice(0, 1) };
        const ch = chartOf(ss); if (ch) return { chart: ch };
        const cp = ss.map(x => compareOf(x, ctx)).find(Boolean); if (cp) return { compare: cp };
        const qu = ss.map(quoteOf).find(Boolean); if (qu) return { quote: qu };
        const dc = defCard(ss[0]); if (dc) { const t = termOf(ss[0]); if (t) used.add(t.key); return { terms: [dc], text: ss[1] ? boardLine(ss[1]) : undefined }; }
        const dc2 = ss[1] && defCard(ss[1]); if (dc2) return { text: boardLine(ss[0]), terms: [dc2] };
        return { text: boardLine(ss[0]), items: keyItem(ss) };
      }
      if (whole) {
        /* The whole text, in order: every sentence is read. A scene reads one or two sentences (or a run of dated events, the
           steps of a list or a sequence, the parts of a whole), under its section's heading, with the visual that fits. */
        const MAXW = 48, ANNOUNCE = /\b(?:several|two|three|four|five|six|steps?|stages?|phases?|causes?|reasons?|ways?|parts?|following|process|method|procedure|cycle|steg|orsaker|sätt|delar|följande|processen|metoden)\b|:\s*$/i;
        const groupsOf = sec => {
          const it = []; sec.blocks.forEach(b => b.idx.forEach(i => it.push({ i, s: sents[i], list: b.list, ordered: b.ordered })));
          const out = [];
          const takeIntro = (p) => { const g = out[out.length - 1]; if (g && g.kind === 'plain' && g.idx.length === 1 && g.idx[0] === it[p - 1].i && ANNOUNCE.test(it[p - 1].s) && wc(it[p - 1].s) <= 30) { out.pop(); return g.idx[0]; } return null; };
          for (let p = 0; p < it.length;) {
            const x = it[p];
            if (x.list) {
              let q = p; while (q < it.length && it[q].list) q++;
              const intro = p > 0 ? takeIntro(p) : null;
              for (let a = p; a < q; a += 5) { const ids = it.slice(a, Math.min(q, a + 5)).map(y => y.i); out.push({ kind: 'list', ordered: x.ordered || q - p > 4, intro: a === p ? intro : null, idx: a === p && intro != null ? [intro, ...ids] : ids }); }
              p = q; continue;
            }
            if (dateIn(x.s) && p + 1 < it.length && !it[p + 1].list && dateIn(it[p + 1].s)) {
              let q = p, w = 0; while (q < it.length && !it[q].list && dateIn(it[q].s) && q - p < 5 && w + wc(it[q].s) <= 95) { w += wc(it[q].s); q++; }
              if (q - p >= 2) { out.push({ kind: 'timeline', idx: it.slice(p, q).map(y => y.i) }); p = q; continue; }
            }
            if (/^(?:first(?:ly)?|to begin|först)\b/i.test(x.s)) {
              let q = p + 1, w = wc(x.s); while (q < it.length && !it[q].list && SEQ.test(it[q].s) && q - p < 6 && w + wc(it[q].s) <= 95) { w += wc(it[q].s); q++; }
              if (q - p >= 2) { const intro = p > 0 ? takeIntro(p) : null; const ids = it.slice(p, q).map(y => y.i); out.push({ kind: 'steps', intro, idx: intro != null ? [intro, ...ids] : ids }); p = q; continue; }
            }
            const pr = pairsOf(x.s, p > 0 ? it[p - 1].s : '');
            if (pr) {
              const g0 = out[out.length - 1], withPrev = pr.whole && g0 && g0.kind === 'plain' && g0.idx[g0.idx.length - 1] === it[p - 1].i && g0.idx.length === 1;
              if (withPrev) out.pop();
              out.push({ kind: 'parts', parts: pr, idx: withPrev ? [it[p - 1].i, x.i] : [x.i] }); p++; continue;
            }
            const fol = []; for (let q = p + 1; q < it.length && q <= p + 6 && !it[q].list; q++) fol.push(it[q].s);
            const pm = partsOf(x.s, fol, ctx);
            if (pm && (!pm.used.length || Math.max(...pm.used) === pm.used.length - 1)) {
              const n = pm.used.length, w = it.slice(p, p + 1 + n).reduce((a, y) => a + wc(y.s), 0);
              if (w <= 110) { out.push({ kind: 'parts', parts: pm, idx: it.slice(p, p + 1 + n).map(y => y.i) }); p += 1 + n; continue; }
            }
            const g = { kind: 'plain', idx: [x.i] }; let q = p + 1, w = wc(x.s);
            const lone = s => findFormula(s) || defCard(s) || CONSISTS.test(s) || pairsOf(s, it[q - 1].s) || /^(?:first(?:ly)?|to begin|först)\b/i.test(s) || (dateIn(s) && q + 1 < it.length && dateIn(it[q + 1].s));
            if (!findFormula(x.s)) while (q < it.length && q - p < 2 && !it[q].list && w + wc(it[q].s) <= MAXW && !lone(it[q].s)) { g.idx.push(it[q].i); w += wc(it[q].s); q++; }
            out.push(g); p = q;
          }
          return out;
        };
        title = heading && heading.length <= 48 ? heading.replace(/[.:]+$/, '') : shortPhrase(cap1(topic), 48);
        duoTerm = hookTerm;
        scenes.push({ type: 'hook', pose: 'surprised', narration: T.hookWhole(hookTerm), screen: { big: T.hookBig(hookTerm) } });
        let since = 0, k = 0, lastHead = shortPhrase(titleCase(tName(terms[0]) || topic), 40);
        prepped.secs.forEach((sec, si) => {
          const head = sec.head && !GENERIC_HEAD.test(sec.head.replace(/[.:]+$/, '')) ? shortPhrase(sec.head, 44) : '';
          if (head) lastHead = head;
          groupsOf(sec).forEach((gp, gi) => {
            const dc = gp.kind === 'plain' && defCard(sents[gp.idx[0]]);
            if (since >= 6 && ((gi === 0 && head && si > 0) || dc)) {        // a guess now and then: before a new definition or section
              scenes.push({ type: 'predict', pose: 'thinking', narration: dc ? T.predict(dc.term.charAt(0).toLowerCase() + dc.term.slice(1)) : T.predict(''), screen: { big: sv ? 'Pausa och gissa' : 'Pause and guess' } });
              since = 0;
            }
            const screen = boardFor(gp);
            screen.title = gp.kind === 'plain' && !head && screen.terms ? shortPhrase(titleCase(screen.terms[0].term), 40) : lastHead;
            const first = sents[gp.idx[0]];
            scenes.push({ type: EX.test(first) ? 'example' : 'concept', pose: screen.formula || screen.steps ? 'point' : POSES_CONCEPT[k % POSES_CONCEPT.length], narration: gp.idx.map(i => speakable(sents[i], 400, true)).join(' '), screen });
            k++; since++;
          });
        });
        // the quiz and the recap draw on the most important sentences, from all over the text
        concepts = sents.map((_, i) => i).sort((a, b) => score[b] - score[a]);
        const secOf = new Map(); prepped.secs.forEach((sec, si) => sec.blocks.forEach(b => b.idx.forEach(i => secOf.set(i, si))));
        const seen = new Set();
        for (const i of concepts) { if (recapIdx.length >= 3) break; if (seen.has(secOf.get(i)) && prepped.secs.length >= 3) continue; seen.add(secOf.get(i)); recapIdx.push(i); }
        recapIdx.sort((a, b) => a - b);
      } else {
        /* pick the concept sentences: the best ones, read in the original order, never two very similar ones */
        const picked = [];
        const order = sents.map((_, i) => i).sort((a, b) => score[b] - score[a]);
        for (const i of order) {
          if (picked.length >= nConcepts + 1) break;
          const dup = picked.some(j => { let o = 0; bags[i].forEach(w => { if (bags[j].has(w)) o++; }); return o / Math.max(1, Math.min(bags[i].size, bags[j].size)) > 0.7; });
          if (!dup) picked.push(i);
        }
        // the example: a sentence that gives an example, or else the lowest-ranked of the picks
        let exIdx = sents.findIndex(s => EX.test(s) && wc(s) >= 6);
        if (exIdx < 0) exIdx = picked.length > nConcepts ? picked[nConcepts] : -1;
        concepts = picked.filter(i => i !== exIdx).slice(0, nConcepts).sort((a, b) => a - b);
        if (exIdx > 0 && leans(sents[exIdx]) && concepts.length > 1) concepts = concepts.filter(i => i !== exIdx - 1);   // read once, as the example's lead-in
        title = shortPhrase(subject ? cap1(topic) : defIdxs.size && terms[0] ? (sv ? cap1(tName(terms[0])) + ' på en minut' : cap1(tName(terms[0])) + ' in 60 seconds') : cap1(topic), 48);
        if (heading && heading.length <= 48) title = heading.replace(/[.:]+$/, '');
        duoTerm = hookTerm;
        scenes.push({ type: 'hook', pose: 'surprised', narration: T.hookSay(hookTerm), screen: { big: T.hookBig(hookTerm) } });
        scenes.push({ type: 'stakes', pose: 'point', narration: T.stakes(hookTerm), screen: { title: shortPhrase(titleCase(tName(terms[0])), 40) } });
        scenes.push({ type: 'loop', pose: 'idle', narration: T.loop(hookTerm, terms[1] && defs.has(terms[1].key) && terms[1].strong ? lowName(terms[1]) : ''), screen: { big: shortPhrase(sv ? 'Du kommer att kunna förklara det' : 'You will explain it', 40) } });
        concepts.forEach((si, k) => {
          const s = sents[si], t = termOf(s) || terms[k] || terms[0];
          const f = findFormula(s);
          const def = s.match(DEF);
          const items = [];
          if (t) { items.push('*' + shortPhrase(tName(t), 30) + '*'); used.add(t.key); }
          if (def && !f) items.push(shortPhrase(def[2], 34));
          // a definition, two things side by side, real numbers, a quotation or the parts of a whole: the visual that fits
          const vis = f ? null : boardFor({ kind: 'plain', idx: [si] });
          const screen = vis && (vis.terms || vis.compare || vis.chart || vis.quote) ? Object.assign({ title: shortPhrase(titleCase(tName(t)), 40) }, vis, { text: vis.terms ? undefined : vis.text })
            : { title: shortPhrase(titleCase(tName(t)), 40), text: boardLine(sents[si]), formula: f ? toLatex(f) : undefined, items: f ? items.slice(0, 1) : items };
          const pm = !f && partsOf(s, [], ctx); if (pm) { delete screen.text; delete screen.items; screen.parts = { whole: pm.whole, items: pm.items.map(x => ({ name: x.name, role: x.role })) }; }
          scenes.push({ type: 'concept', pose: f ? 'point' : POSES_CONCEPT[k % POSES_CONCEPT.length], narration: sayOf(si, 30, k > 0 && !(k - 1 === Math.floor((concepts.length - 1) / 2) && concepts.length > 1) ? [concepts[k - 1]] : []), screen });
          if (k === Math.floor((concepts.length - 1) / 2) && concepts.length > 1) {
            const nxt = sents[concepts[k + 1]] || '', dm = nxt.match(DEF), dk = dm ? words(dm[1]).filter(w => !STOP.has(w)).map(stem).join(' ') : '';
            const dt = dk && terms.find(u => u.key === dk);
            const nt = dt ? null : termOf(nxt), link = nt && nt.key !== (terms[0] && terms[0].key) ? lowName(nt) : '';
            scenes.push({ type: 'predict', pose: 'thinking', narration: dt ? T.predict(lowName(dt)) : personName && past && isPerson(hookTerm) ? T.predictNext(personName) : link ? T.predictLink(link, hookTerm) : T.predict(''), screen: { big: sv ? 'Pausa och gissa' : 'Pause and guess' } });
          }
        });
        if (!scenes.some(s => s.type === 'predict')) scenes.push({ type: 'predict', pose: 'thinking', narration: T.predict(''), screen: { big: sv ? 'Pausa och gissa' : 'Pause and guess' } });
        if (exIdx >= 0) {
          const s = sents[exIdx]; const f = findFormula(s);
          const isEx = EX.test(s), tt = termOf(s);
          scenes.push({ type: 'example', pose: 'happy', narration: sayOf(exIdx, 32, []), screen: { title: isEx ? T.exampleTitle : (sv ? 'Så hänger det ihop' : 'Putting it together'), text: f ? undefined : boardLine(sents[exIdx]), formula: f ? toLatex(f) : undefined, items: f ? [] : [tt ? '*' + shortPhrase(tName(tt), 30) + '*' : shortPhrase(s.replace(EX, '').replace(/^[\s,]+/, ''), 34)] } });
        }
        recapIdx = concepts;
      }
      const rec = strong.concat(terms.filter(t => !t.strong)).slice(0, 3).map(t => shortPhrase(tName(t), 30));
      const facts = []; let fw = 0;
      for (const i of recapIdx) {
        const own = withName(i, 60);                               // "He was born in Corsica" about the person: with their name
        if ((leans(sents[i]) && !own) || findFormula(sents[i])) continue;
        const g = gist(own || sents[i]); if (!g || fw + wc(g) > 42) continue; facts.push(g); fw += wc(g); if (facts.length === 3) break;
      }
      scenes.push({ type: 'recap', pose: 'point', narration: facts.length >= 2 ? T.recapFacts(facts) : T.recapSay(...rec), screen: { title: T.recapTitle, items: rec.map(r => '*' + r + '*') } });
      const bigQ = shortPhrase(T.hookQ(hookTerm), 40) + '?';
      scenes.push({ type: 'question', pose: 'confused', narration: T.question(hookTerm), screen: { big: bigQ } });

      /* quiz: which term matches a definition, fill in a blank, explain in your own words */
      const others = terms.slice(1, 6);
      const mcq = (q, right, wrong, why, salt) => {
        const opts = [right, ...wrong.slice(0, 3)].map(x => shortPhrase(x, 60));
        if (new Set(opts.map(o => o.toLowerCase())).size < opts.length || opts.length < 2) return null;
        const ord = opts.map((_, i) => i).sort((a, b) => hash(b + salt + title) - hash(a + salt + title));
        return { kind: 'mcq', q, options: ord.map(i => opts[i]), answer: ord.indexOf(0), why };
      };
      const defTerm = terms.find(t => defs.has(t.key));
      if (defTerm && others.length) {
        const m = sents[defs.get(defTerm.key)].match(DEF);
        const desc = (m ? m[2] : sents[defs.get(defTerm.key)]).replace(/[.!?]+$/, ''); const clause = clauseOf(desc, 140);
        const q1 = mcq(T.quizWhich(clause), tName(defTerm), terms.filter(t => t !== defTerm).slice(0, 3).map(tName), endDot(cutWords(sents[defs.get(defTerm.key)], 30)), 'a');
        if (q1) quiz.push(q1);
      }
      for (const si of concepts) {
        if (quiz.length >= 2) break;
        const s = sents[si], t = termOf(s); if (!t) continue;
        const re = new RegExp('\\b' + tName(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
        if (!re.test(s) || wc(s) > 34) continue;
        const q2 = mcq(T.quizBlank(endDot(s.replace(re, '_____'))), tName(t), terms.filter(u => u !== t).slice(0, 3).map(tName), endDot(cutWords(s, 30)), 'b' + si);
        if (q2 && !quiz.some(q => q.q === q2.q)) quiz.push(q2);
      }
      const rt = defTerm || terms[0];
      if (rt) quiz.push({ kind: 'recall', q: T.recallQ(rt === terms[0] && subject ? topic : lowName(rt)), answer: endDot(cutWords(sents[defs.has(rt.key) ? defs.get(rt.key) : concepts[0] || 0], 40)) });
      // the question scene asks the same as quiz item 1, as in the AI writer's template
      if (quiz[0] && quiz[0].kind === 'mcq' && !quiz[0].q.includes('_____')) {
        const spoken = quiz[0].q.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
        scenes[scenes.length - 1] = { type: 'question', pose: 'confused', narration: /\?$/.test(spoken) ? spoken : spoken + '?', screen: { big: bigQ } };
      }
      const nextTerm = terms.find(t => !used.has(t.key) && t !== terms[0]) || terms[1];
      if (nextTerm) deeper = { label: shortPhrase(T.deeper(tName(nextTerm)), 40), focus: T.focus(lowName(nextTerm)) };
    }
    /* explanations from Wikipedia (engine/explain.js, looked up by the page before writing): a word the text uses without
       explaining it gets the plain first sentences of its article, said after the text's own words in the scene that
       first talks about it; the topic, when no scene names it, in the first one. At most four a video and two a scene;
       a word the text explains itself (or whose explanation it already says) gets nothing more. */
    const wiki = [];
    const exp = Array.isArray(opts.explain) ? opts.explain.filter(it => it && typeof it.term === 'string' && typeof it.page === 'string' && typeof it.text === 'string' && it.text.trim()) : [];
    if (exp.length) {
      const X = explainNet(), lg = sv ? 'sv' : 'en';
      const SUF = sv ? '(?:en|et|n|t|na|erna|arna|orna|er|ar|or|s)?' : "(?:s|es|'s|’s)?";
      const bare = w => String(w).replace(/\s*\([^)]*\)/g, '').trim();
      const re = w => new RegExp('(?:^|[^\\p{L}\\p{N}])' + bare(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + SUF + '(?![\\p{L}\\p{N}])', 'iu');
      const flat = t => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const all = flat(text);
      const room = s => (s.type === 'concept' || s.type === 'example') && (s.explain || []).length < 2;
      for (const it of exp) {
        if (wiki.length >= 4) break;
        if (X && X.defines && (X.defines(text, it.term, lg) || X.defines(text, bare(it.page), lg))) continue;
        if (all.includes(flat(it.text).slice(0, 80))) continue;
        const ns = [it.term, it.page].filter(w => bare(w));
        let sc = null, word = '';
        for (const s of scenes) { if (!room(s)) continue; const w = ns.find(n => re(n).test(s.narration)); if (w) { sc = s; word = w; break; } }
        if (!sc && it.kind === 'topic') { sc = scenes.find(room) || null; word = it.page; }     // the article's name: "force", not "forces and motion"
        if (!sc) continue;
        (sc.explain = sc.explain || []).push({ term: bare(word), text: it.text.replace(/\s+/g, ' ').trim() });
        wiki.push({ page: it.page, site: it.site });
      }
    }
    const net = spokenNet();                                       // nothing the voice can't read, in any line
    if (net && net.spoken) scenes.forEach(s => { s.narration = net.spoken(s.narration, sv ? 'sv' : 'en'); (s.explain || []).forEach(e => { e.text = net.spoken(e.text, sv ? 'sv' : 'en'); }); });
    // one voice: "Put simply, friction is…" after the scene's own words
    if (!opts.duo) scenes.forEach(s => { (s.explain || []).forEach(e => { s.narration += ' ' + (sv ? 'Enkelt uttryckt: ' : 'Put simply, ') + (named(e.text.split(/\s/)[0]) ? e.text : lcFirst(e.text)); }); });
    if (opts.duo) talkItThrough(scenes, { sv, homework, whole, term: duoTerm, isAre, withA, names: opts.duo, named, person: personName, past });
    scenes.forEach(s => { delete s.explain; });
    const lec = { title: title || cap1(topic), language: sv ? 'sv' : 'en', scenes: whole ? scenes : scenes.slice(0, 14), quiz: quiz.slice(0, 3), deeper, writer: 'built-in' };
    if (wiki.length) lec.wiki = wiki;                              // the articles it used, credited in the video
    return lec;
  }

  /** 'sv' or 'en': the language the text is mostly written in (the same test the writer uses). */
  function detect(text) {
    const lw = words(text), sv = lw.filter(w => STOP_SV.has(w)).length, en = lw.filter(w => STOP_EN.has(w)).length;
    return sv > en * 1.2 && sv > 4 ? 'sv' : 'en';
  }

  /* A one-character script from another writer (Chrome's built-in AI, say) becomes a conversation the same way: the
     teacher keeps every line, the student asks and reacts around them. The student's first question is about the first
     term the script marked on the board (*term*), else the title without "Solving", "How to" and the like. The board's
     word marks move with their words (moveMarks). */
  const topicOf = (title, sv) => {
    let t = String(title || '').replace(/[?!.:]+$/, '').trim();
    t = t.replace(sv ? /^(?:så\s+|hur\s+man\s+|vad\s+är\s+|introduktion\s+till\s+|att\s+)/i
      : /^(?:how\s+to\s+|what\s+(?:is|are)\s+|an?\s+introduction\s+to\s+|introduction\s+to\s+|intro\s+to\s+|understanding\s+|solving\s+|using\s+|learning\s+|the\s+basics\s+of\s+)/i, '');
    // a title is in title case and the question is a sentence: "Separable Differential Equations" -> "separable differential equations"
    return t.split(/\s+/).map(w => /^\p{Lu}\p{Ll}+$/u.test(w) ? w.toLowerCase() : w).join(' ').trim() || (sv ? 'det här' : 'this');
  };
  function duoize(lec, opts) {
    if (!lec || !Array.isArray(lec.scenes) || !lec.scenes.length) return lec;
    if (lec.scenes.some(s => Array.isArray(s.lines) && s.lines.length)) return lec;
    opts = opts || {};
    const sv = /^sv\b/i.test(String(lec.language || ''));
    let term = '';
    for (const s of lec.scenes) {
      const m = ((s.screen && s.screen.items) || []).map(x => String(x).match(/\*([^*]{2,60})\*/)).find(Boolean);
      if (m) { term = m[1].trim(); break; }
    }
    if (!term) term = topicOf(lec.title, sv);
    const before = lec.scenes.map(s => s.narration);
    talkItThrough(lec.scenes, { sv, homework: opts.mode === 'homework', term, isAre: IS_ARE, withA: withAFor(sv), names: opts.duo });
    lec.scenes.forEach((s, i) => moveMarks(s, before[i]));
    return lec;
  }
  /* The board's word marks counted the one-character narration: they move to the same words in the conversation. Only
     lines made from the narration count (the teacher's, and the student's summary in the recap), not her questions. */
  function moveMarks(sc, oldNarr) {
    const rv = sc.screen && sc.screen.reveal; if (!Array.isArray(rv)) return;
    const norm = w => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const ow = String(oldNarr || '').trim().split(/\s+/).filter(Boolean).map(norm), have = new Set(ow);
    const nw = [], made = [];
    sc.lines.forEach(l => {
      const ws = String(l.text).trim().split(/\s+/).filter(Boolean).map(norm);
      const mine = ws.filter(w => w && have.has(w)).length >= Math.max(1, ws.length * 0.4);
      ws.forEach(w => { nw.push(w); made.push(mine); });
    });
    const map = new Array(ow.length).fill(-1); let j = 0;
    for (let i = 0; i < ow.length; i++) {
      let k = j; while (k < nw.length && !(made[k] && nw[k] === ow[i])) k++;
      if (k < nw.length) { map[i] = k; j = k + 1; }
    }
    for (let i = ow.length - 1, next = Math.max(0, nw.length - 1); i >= 0; i--) { if (map[i] < 0) map[i] = next; else next = map[i]; }   // a word that was cut: the next one kept
    sc.screen.reveal = rv.map(x => Number.isInteger(x) && ow.length ? map[Math.min(Math.max(0, x), ow.length - 1)] : null);
  }

  const api = Object.freeze({ write, detect, sentences, findFormula, toLatex, duoize, splitLine });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLWriter = api;
})(typeof self !== 'undefined' ? self : this);
