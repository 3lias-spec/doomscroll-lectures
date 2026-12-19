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
    const t = dropAsides(s).replace(/\s*-+>\s*/g, ' → ').replace(/\[[^\]]{0,80}\]/g, ' ').replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
    if (!t || t.length <= 130) return t || undefined;
    const m = /^(.{40,128}?)[,;:–—](?=\s)/.exec(t);
    return m ? m[1].trim() + '…' : shortPhrase(t, 120) + '…';
  }
  /* brackets right after a letter, digit or power are maths ("f(x)", "e^(−3x)"); other brackets are asides */
  const dropAsides = t => String(t).replace(/\((?:[^()]|\([^()]*\)){0,80}\)/g, (m, off, s) => ((/[\p{L}\p{N}′″‴^(√+\-−*/=±×]/u.test(s.charAt(off - 1)) || /[√+\-−*/=±×]\s*$/.test(s.slice(Math.max(0, off - 3), off)) || /[\p{L}\p{N}]/u.test(s.charAt(off + m.length))) && m.length <= 40) ? m : ' ');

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
    /* a long page about a theory or a thing (mostly in the present tense, like a pasted Wikipedia article): the story of
       how it was found and who it is named after is left out of the video ("History", "It is also named the Gillespie–
       Nyholm theory after its two main developers…"); a history text, mostly in the past tense, keeps everything */
    const nPastW = (raw.match(/(?:^|[^\p{L}])(?:was|were|had|became|began|led|grew|came|went|built|fought|won|lost|fell|rose|took|gave|held|var|blev|hade|kom|gick|började|ledde|växte|byggdes|föll)(?![\p{L}])/giu) || []).length;
    const nPresW = (raw.match(/(?:^|[^\p{L}])(?:is|are|has|have|can|does|do|gives|makes|är|har|blir|kan|ger|gör|finns)(?![\p{L}])/giu) || []).length;
    const aboutThing = raw.length > 2500 && nPresW >= 15 && nPresW > nPastW * 1.5;
    const STORY_HEAD = /^(?:history|historical (?:background|development|overview)|etymology|names?|naming|nomenclature|terminology|historia|etymologi|namn|namngivning)$/i;
    const NAMED_AFTER = /\b(?:is|are|was) (?:also )?(?:named|called|known as) (?:the )?\p{Lu}[^,.]{1,60}? after (?:its|the|their|his|her|\p{Lu})|\b(?:kallas|uppkallad|uppkallat) (?:också |även )?\p{Lu}[^,.]{1,60}? efter /u;
    secsRaw.forEach(sc => {
      const head = String(sc.head || '').replace(/^#+\s*/, '').replace(/\s*\(continued\)\s*$/i, '').trim();
      if (aboutThing && STORY_HEAD.test(head.replace(/[.:]+$/, ''))) return;
      if (head && !GENERIC_HEAD.test(head.replace(/[.:]+$/, ''))) heads.push(head);
      const blocks = [];
      (sc.blocks || []).forEach(b => {
        const t = prime(String(b));
        const list = /^\s*(?:[-•*·▪]|\d+[.)])\s/.test(t), ordered = /^\s*\d+[.)]\s/.test(t);
        const idx = sentences(t, 2, 5000).filter(x => !(aboutThing && NAMED_AFTER.test(x))).map(x => { all.push(x); return all.length - 1; });
        if (idx.length) blocks.push({ idx, list, ordered });
      });
      if (blocks.length) secs.push({ head, blocks });
    });
    const full = all.join(' ');
    for (let i = 0; i < all.length; i++) all[i] = all[i].replace(/\s*\(([A-Za-z][A-Za-z0-9]{0,6}(?:\s?[–-]\s?[A-Za-z][A-Za-z0-9]{0,6})?(?:\s(?:or|eller)\s[A-Za-z][A-Za-z0-9]{1,6})?)\)/g, (m, a) => {
      if (!/[A-Z]/.test(a) && !/[–-]/.test(a)) return m;
      if (/\d/.test(a) || /^(?:[A-Z][a-z]?\d*){2,}$/.test(a) && /[a-z]/.test(a)) return m;          // H2SO4, NaOH: a formula, not an abbreviation
      const a0 = a.split(/\s(?:or|eller)\s/)[0], used = (full.match(new RegExp('(?:^|[^\\p{L}\\p{N}])' + a0.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'gu')) || []).length;
      return used <= 1 ? '' : m;
    }).replace(/\s+([,.;:])/g, '$1');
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
    // "The idea of … was originally proposed in 1939 by Ryutaro Tsuchida in Japan": "Ryutaro Tsuchida proposed the idea"
    const pv = /^(?:[Tt]he\s+)?(\p{L}+)(?:\s+(?:of|between|for|om|för|av)\s[^,]*?)?\s+(?:was|were)\s+(?:\p{L}+ly\s+)?(\p{L}+ed)\s+(?:in\s+)?(?:\S+\s+)?by\s+(\p{Lu}\p{L}+(?:\s+\p{Lu}\p{L}+){0,3})/u.exec(t.replace(d.text, '').replace(/\s+/g, ' '));
    if (pv && /^the\s/i.test(t)) return cap1(pv[3] + ' ' + pv[2] + ' the ' + pv[1]);
    // "Ronald Gillespie and Ronald Sydney Nyholm of University College London refined …": the names do it
    const noPlace = x => x.replace(/(\p{Lu}\p{L}+)\s+of\s+(?:the\s+)?\p{Lu}\p{L}+(?:\s+\p{Lu}\p{L}+){1,4}/gu, '$1')
      .replace(/^(?:\p{Lu}\p{L}+\s+)+(\p{Lu}\p{L}+)\s+(and|och)\s+(?:\p{Lu}\p{L}+\s+)+(\p{Lu}\p{L}+)(?=\s+\p{Ll})/u, '$1 $2 $3');   // two full names: "Gillespie and Nyholm" 
    const lead = before.replace(PREP_END, '').trim();
    // a cut event ends before its last unfinished "into a more …", not in the middle of it
    const whole = x => { const r = mainClause(x, 56); if (r.replace(/…$/, '').length >= x.length - 1) return r; const ws = r.replace(/…$/, '').split(/\s+/);
      for (let k = ws.length - 1; k >= 3; k--) if (/^(?:into|in|of|with|for|to|from|between|by|on|at|about|till|med|av|för|från|mellan|i|på)$/i.test(ws[k])) return ws.slice(0, k).join(' ');
      return r; };
    if (!lead) return whole(noPlace(after.replace(/^\s*[,:–-]?\s*/, '')));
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
      const p2 = pred.replace(/^(?:is|are|är)\s+(?:defined|described|known|definieras|beskrivs)(?:\s+[^,]{0,30}?)?\s+(?:as|som)\s+(?:an?|the|en|ett)\s+\p{L}+\s+(?:which|that|who|som)\s+/iu, '');
      return wc(p2) >= 2 ? [sub, p2] : null;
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
  const FORMULA = /(?:[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−±√|₀-₉]+\s+){0,7}[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−±√|₀-₉]+\s*(?:=|→|->|⇌)\s*[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−±√|₀-₉]+(?:\s+[\p{L}\p{N}()²³⁴ⁿ^.·×*/+\-−±√|₀-₉=]+){0,11}/u;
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
    const mathy = t0 => { const t = String(t0).replace(/[.,;:]+$/, ''); return /^(?:[A-Z][a-z]?\d*){1,6}[+-]?$/.test(t) && /[A-Z].*[A-Z]|\d/.test(t) || mathy1(t); };
    const mathy1 = t => /[\d=+\-−*/^×·()²³⁴ⁿ′″‴→⇌<>±√|₀-₉]/.test(t) || /^\p{L}[,.;:]?$/u.test(t) || (/^[a-z]{2}$/.test(t) && !/^(?:is|an|of|to|in|on|at|as|be|by|or|if|it|we|so|do|no|up|är|en|av|på|om|så|då|ty|nu|ju|vi|du|de|ni|me|my|he|us)$/.test(t)) || /^(?=.*[A-Z])(?=.*[a-z])[a-zA-Z]{2,3}$/.test(t) && !/^(?:The|And|For|But|Its|An|In|On|At|If|It|We|So|No|Is|Or|By|To|Of|As|Be|Do|Up|He|My|Me|Us)$/.test(t) || /^[b-df-hj-np-tv-z]{2,3}$/.test(t) || /^(?:sin|cos|tan|ln|log|exp|sqrt|lim)[,.;:]?$/i.test(t);
    const toks = m[0].trim().split(/\s+/), eq = toks.findIndex(t => /=|→|->|⇌/.test(t));
    if (eq < 0) return null;
    let a = eq, b = eq; while (a > 0 && mathy(toks[a - 1])) a--; while (b < toks.length - 1 && mathy(toks[b + 1])) b++;
    if (a === eq && eq > 0 && /^\p{L}{1,14}$/u.test(toks[eq - 1]) && b > eq) a = eq - 1;          // "speed = distance/time": the word it defines
    const f = toks.slice(a, b + 1).join(' ').replace(/[.,;:]+$/, '');
    if (!/[=→⇌]|->/.test(f) || f.length < 5 || wc(f) > 16 || /^[=→⇌+*/]/.test(f)) return null;
    // needs a symbol-ish side: digits, a single letter, a power or a chemical formula, not just words ("A = the area")
    if (!/[\d²³^/√±]|(?:^|\s)[a-zA-Z](?:\s|$)|[A-Z][a-z]?\d/.test(f)) return null;
    if (!/[+\-−×*/^√±²³→⇌>]|(?:^|[\s(])[a-zA-Z](?:[\s)]|$)|[A-Z][a-z]?\d|\w\(/.test(f)) return null;     // "1947 = USA" is no formula
    // a bracket that only opens or only closes ("(C = 0" … "A = 0)"), or wraps all of it, isn't part of the formula
    let g = f; const bal = x => (x.match(/\(/g) || []).length - (x.match(/\)/g) || []).length;
    if (/^\(/.test(g) && bal(g) > 0) g = g.slice(1);
    if (/\)$/.test(g) && bal(g) < 0) g = g.slice(0, -1);
    if (/^\((?:[^()]|\([^()]*\))*\)$/.test(g)) g = g.slice(1, -1);
    if (isBondFormula(g, s) || g.length < 5) return null;
    return g;
  }
  const ELEMENTS = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr'.split(' '));
  const CHEM_CTX = /\b(?:bonds?|bonded|bonding|molecules?|molecular|atoms?|ions?|carbon|oxygen|hydrogen|nitrogen|compounds?|angles?|chemi\w*|vinkel\w*|bindning\w*|molekyl\w*|atom\w*|jon\w*|förening\w*)\b/i;
  const chainOf = f => /^(?:\((?:[A-Z][a-z]?[\d₀-₉]*)+\)[\d₀-₉]*|[A-Z][a-z]?[\d₀-₉]*)+(?:[-−–=≡](?:\((?:[A-Z][a-z]?[\d₀-₉]*)+\)[\d₀-₉]*|[A-Z][a-z]?[\d₀-₉]*)+)+$/.test(f) && (f.match(/[A-Z][a-z]?/g) || []).every(e => ELEMENTS.has(e));
  /** "H3C-N=C=O", "(H3C)2C=CH2", "O–H": bonds between atoms, where the line is about chemistry */
  const isBondFormula = (f, s) => { const g = String(f).trim(); return !/\s/.test(g) && chainOf(g) && (/[\d₀-₉]/.test(g) || (g.match(/[-−–=≡]/g) || []).length >= 2 || /[-−–]/.test(g) || CHEM_CTX.test(String(s || ''))); };
  const SUBS_W = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
  function allFormulas(s) {
    const out = []; let rest = String(s);
    for (let k = 0; k < 4 && out.length < 3; k++) { const f = findFormula(rest); if (!f) break; const at = rest.indexOf(f); if (at < 0) break; if (!out.includes(f)) out.push(f); rest = rest.slice(at + f.length); }
    return out;
  }
  function toLatex(f) {
    let t = String(f).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]+/g, m => '^{' + [...m].map(c => SUP[c]).join('') + '}').replace(/[₀-₉]+/g, m => '_{' + [...m].map(c => SUBS_W[c]).join('') + '}');
    // "e^(x²/2)" is e^{x^{2}/2} (a bracket after ^ is the whole exponent), "√((p/2)² - q)" a root over all of it
    for (let i = 0; i < 4; i++) t = t.replace(/\^\(((?:[^()]|\([^()]*\))*)\)/g, '^{$1}').replace(/√\(((?:[^()]|\([^()]*\))*)\)/g, '\\sqrt{$1}');
    t = t.replace(/√\s*([\w.]+)/g, '\\sqrt{$1}').replace(/±/g, ' \\pm ').replace(/\bln\b/g, '\\ln ').replace(/\b(sin|cos|tan|log)\b/g, '\\$1 ');
    t = t.replace(/\^(\w+)/g, '^{$1}').replace(/->|→/g, ' \\rightarrow ').replace(/⇌/g, ' \\rightleftharpoons ').replace(/×/g, ' \\times ').replace(/·/g, ' \\cdot ').replace(/−/g, '-');
    t = t.replace(/(^|[^\w\\])(\d*)((?:[A-Z][a-z]?\d*)+)\b/g, (m, p, k, w) => p + k + (/[A-Z][a-z]?\d/.test(w) ? w.replace(/([A-Za-z])(\d+)/g, '$1_{$2}') : w));   // 6CO2 -> 6CO_{2}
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

  // the word that decides "is" or "are": the last one, or in "causes of the First World War" the first ("causes")
  const headWord = t => { const m = /^(?:the\s+|den\s+|de\s+)?(.+?)\s+(?:of|in|on|for|about|during|from|av|för|i|på|om|under|till|från)\s/i.exec(String(t).trim()); return m ? m[1].split(/\s+/).pop() : String(t).trim().split(/\s+/).pop(); };
  const IS_ARE = t => { const w = headWord(t); return (/(?:[^su]s|ies)$/i.test(w) || (/(?:ae|ia)$/.test(w) && !/^\p{Lu}/u.test(w))) && !/(?:ss|us|is|sis)$/i.test(w) ? 'are' : 'is'; };
  // "what a differential equation is": a thing you can count gets "a"; ideas and substances ("photosynthesis") don't
  const COUNT = /(?:equation|function|theorem|triangle|circle|angle|cell|atom|molecule|number|fraction|polynomial|derivative|integral|vector|matrix|graph|force|reaction|bond|organism|treaty|law|rule|formula|principle|model|method|variable|ratio|sequence|series|limit|proof|machine|engine|organ|gland|planet|star|wave|current|circuit|word|clause|sentence|verb|noun|poem|novel|war|revolution|empire|state|system)$/i;
  const EVENT = /\s(?:War|Wars|Revolution|Empire|Republic|Union|Crisis|Doctrine|Treaty|Age|Era|Depression|Renaissance|Reformation|Enlightenment|Holocaust|Wall|Kingdom|Dynasty|Conquest|Rebellion|Movement)$/;
  const withAFor = sv => t => !sv && t && /^\p{Lu}/u.test(t) && EVENT.test(t) && String(t).split(/\s+/).every(w => /^\p{Lu}/u.test(w)) ? 'the ' + t : !sv && t && /^\p{Ll}\S*\s+of\s/u.test(t) && !/^(?:a|an|the|this|that|your|our|their)\s/i.test(t) ? 'the ' + t : sv || !t || !/^\p{Ll}/u.test(t) || /^(?:a|an|the|this|that|your|our|their)\s/i.test(t) || IS_ARE(t) === 'are' || !COUNT.test(String(t).trim()) ? t : (/^[aeiou]/i.test(t) ? 'an ' : 'a ') + t;

  /* ---------- two characters talking (like the anime explainer shorts) ----------
     Yuki explains, Momo asks. Everything Momo says has to fit what comes next: in v8.7 test students found her
     questions came out of nowhere ("Wait, what does that mean?" before a new fact, "And what comes next?" before
     anything had come), a guess with no guess, a recap that listed words and a last question nobody answered. So she
     only asks what the text itself answers next:
     - the text's own question, or a new section's heading ("What about separable equations?");
     - a definition: "So what is a differential equation?", "What does solving a differential equation mean?", "What
       are alkalis?" (before "Bases that dissolve in water are called alkalis");
     - a label in a list or in notes ("Prophase: …", "Militarism: …", "limiting factors: …"): "What happens in
       prophase?", "What about militarism?", "What about the limiting factors?"; Yuki then says what follows it;
     - "For example…": "Can you give me an example?"; "This is called…": "Is there a name for that?"; "This means…":
       "What does that mean?"; "Then…": "And then?"; "If A, B.": "What if A?" – "Then B."; "A because B.": "A." – "Why?"
       – "Because B."; "X is different from Y": "Is that the same as Y?" – "No. X is different from Y…".
     Otherwise she says nothing, or a short "Okay." in a long explanation. Yuki answers the opening question with the
     text itself; a guess is only asked about what the next scene answers; the recap says the text's structure or its
     definitions; the last question is one Momo answers, and Yuki says it's right. */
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
  // the sentences of a scene as it will be said (already sayable: no abbreviations left to trip over)
  /* a sentence's content words, with the usual other names of a few countries and wars made one ("the United States"
     is "USA"), cut to five letters: for "does this sentence only say again what was just said?" */
  const CW_STOP = /^(?:the|and|for|was|were|are|that|this|with|from|which|who|its|their|has|had|have|been|between|each|other|why|called|also|into|than|then|there|they|them|det|och|som|för|var|med|från|att|den|har|hade|varit|mellan|varandra|varför|kallas|också|sedan|där|dem|deras|vara|blev)$/;
  const cwOf = x => String(x || '').toLowerCase()
    .replace(/\bunited states(?: of america)?\b/g, 'usa').replace(/\bsoviet union\b|sovjetunionen/g, 'ussr')
    .replace(/\bunited kingdom\b|\bgreat britain\b|\bbritain\b|storbritannien/g, 'uk')
    .replace(/\bsecond world war\b|\bworld war (?:two|2|ii)\b|\bww2\b|andra världskriget/g, 'ww2').replace(/\bfirst world war\b|\bworld war (?:one|1|i)\b|\bww1\b|första världskriget/g, 'ww1')
    .split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !CW_STOP.test(w)).map(w => w.replace(/(?<=\p{L}{3})s$/u, '').slice(0, 5));
  // a sentence that leans on the one before it ("It carries…", "This is how…", "Den innehåller…")
  const LEANS = /^(?:it|its|they|their|this|these|that|those|he|she|his|her|there|den|det|dess|de|deras|dessa|detta|han|hon|hans|hennes|där)\b/i;
  // does `by` already say (nearly) everything `x` says?
  const coveredBy = (x, by, th) => { const b = cwOf(x), bag = new Set(cwOf(by)); return b.length >= 3 && b.filter(w => bag.has(w)).length >= b.length * (th || 0.7); };
  const saidSentences = t => String(t || '').split(/(?<=[.!?])\s+(?=["“(]?[\p{Lu}\p{N}])/u).map(s => s.trim()).filter(Boolean);
  const NOT_LABEL = /\b(?:is|are|was|were|be|been|has|have|had|can|could|will|would|shall|should|may|might|must|do|does|did|gives|makes|means|shows|says|är|var|vara|har|hade|kan|kunde|ska|skulle|blir|blev|ger|gör|betyder|visar|säger)\b/i;
  const LABEL_START = /^(?:then|so|thus|now|next|first|finally|also|and|but|or|if|when|after|before|while|here|there|this|that|these|those|it|we|you|i|they|he|she|in|on|at|for|with|by|from|to|of|as|sedan|sen|så|nu|först|slutligen|också|och|men|eller|om|när|efter|innan|medan|här|där|detta|denna|dessa|vi|du|jag|han|hon|man|på|vid|för|med|av|från|till|som)\b|\b(?:we|you|they|vi|du|jag|ni)\b/i;
  const notLabel = t => NOT_LABEL.test(t) || LABEL_START.test(String(t).trim());
  const FUNC1 = /^(?:när|om|då|det|den|de|detta|denna|dessa|en|ett|i|på|för|med|efter|innan|under|eftersom|så|man|vi|du|alla|många|the|a|an|when|if|then|this|that|these|those|in|on|at|for|with|after|before|during|because|so|it|its|there|here|we|you|they|many|all|some|each|every|one)$/i;
  const LABEL = /^((?:[\p{L}][\p{L}\p{N}'’\-]*)(?: [\p{L}\p{N}'’\-]+){0,4})(?:, ([^:,]{2,40}))?: (.{4,})$/u;
  // "Truman Doctrine 1947: …": the label and its year
  const LABEL_YEAR = /^((?:\p{Lu}[\p{L}'’\-]*)(?: \p{Lu}[\p{L}'’\-]*){0,4}) (1[0-9]\d{2}|20[0-2]\d)[:,] (.{4,})$/u;
  // an example in passing ("If we know a value, for example y(0) = 3, we can…") is not where a sentence's parts meet
  const EXQ = /^(?:for example|for instance|e\.g\.?|such as|say|till exempel|t\.ex\.?|exempelvis)\b/i;
  /** "If A, (for example X,) B." -> { cond: A, rest: B, ex: X } ("Om A, så B." the same), or null */
  const condSplit = (s, sv) => {
    const m = (sv ? /^om\s+(.+)$/i : /^if\s+(.+)$/i).exec(String(s).trim()); if (!m) return null;
    const parts = m[1].split(/,\s+/); if (parts.length < 2) return null;
    let i = 1; const ex = [];
    while (i < parts.length - 1 && EXQ.test(parts[i])) ex.push(parts[i++]);
    const cond = parts[0], rest = parts.slice(i).join(', ').replace(sv ? /^(?:så|då)\s+/i : /^then\s+/i, '');
    if (cond.length < 6 || cond.length > 140 || rest.length < 6 || EXQ.test(rest) || /^(?:because|which|who|where|so that|but|and|eftersom|därför att|vilket|som|där|men|och)\b/i.test(rest)) return null;
    return { cond, rest, ex: ex.join(', ') };
  };
  const exSentence = (x, sv) => cap1(String(x).replace(sv ? /^(till exempel|exempelvis)\s+/i : /^(for example|for instance)\s+/i, '$1, ').replace(/[.!?]+$/, '')) + '.';
  const SUP_RE = sv => sv ? /^(.{3,40}?)(?:,[^,]{3,70},)?\s+(blev|var|är)\s+((?:\S+\s+){0,2}(?:viktigaste|största|första|sista|äldsta|vanligaste|främsta)(?:\s+\S+){1,3})\.?$/i
    : /^(.{3,40}?)(?:,[^,]{3,70},)?\s+(became|was|is)\s+(the\s+(?:\S+\s+){0,1}(?:most important|biggest|largest|first|last|oldest|most common|main)(?:\s+\S+){1,3})\.?$/i;
  /** a quick check from the text's own sentences, as said: why something is so ("We need the constant because…"), else
      what happens if ("If k is negative, …"); null when the text has neither */
  function checkOf(ss, sv) {
    const P = sv ? SENT_PAT.sv : SENT_PAT.en, MATH = sv ? /\b(?:är lika med|upphöjt till|gånger)\b/i : /\b(?:equals|to the power of|times)\b/i;
    ss = ss.map(s => { const m = LABEL.exec(s); return m && !notLabel(m[1]) && m[1].split(' ').length <= 5 ? cap1(m[3]) : s; });
    const out = {};
    for (const s of ss) {
      const m = P.because.exec(s); if (!m || EXQ.test(s) || MATH.test(m[1]) || /["“”]/.test(m[1])) continue;
      const a = m[1].replace(/,$/, '').trim(), b = m[2].replace(/[.!?]+$/, '').trim();
      if (wc(a) >= 3 && wc(a) <= 14 && wc(b) >= 3 && wc(b) <= 18) { out.why = { a, b }; break; }
    }
    for (const s of ss) {
      const c = condSplit(s, sv); if (!c) continue;
      const rest = c.rest.replace(/,\s*(?:for example|for instance|till exempel|t\.ex\.?)\b.*$/i, '').replace(/[.!?]+$/, '').trim();
      if (wc(c.cond) >= 2 && wc(c.cond) <= 16 && wc(rest) >= 3 && wc(rest) <= 18) { out.ifq = { cond: c.cond, rest }; break; }
    }
    const SUP = SUP_RE(sv);
    for (const s of ss) {
      const m = SUP.exec(s); if (!m || P.pron.test(m[1].split(' ')[0]) || /\d/.test(m[1])) continue;
      out.sup = { x: m[1].trim(), v: m[2].toLowerCase(), y: m[3].replace(/[.!?]+$/, '').trim() }; break;
    }
    for (const s of ss) {
      const d = dateIn(s); if (!d) continue;
      const m = new RegExp('^(.{10,90}?)\\s+(?:in|on|i|år|den)\\s+' + d.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[.,!]|\\s+(?:to|för att|when|när|after|efter)\\b|$)', 'i').exec(s);
      if (!m || wc(m[1]) < 4 || wc(m[1]) > 12 || P.pron.test(m[1].split(' ')[0]) || /,/.test(m[1])) continue;
      out.when = { d: d.text.replace(/^(?:the|in|on)\s+/i, ''), a: m[1], full: /\d{1,2}(?:st|nd|rd|th)?\s+\p{L}+\s+\d{3,4}|\p{L}+\s+\d{1,2},?\s+\d{3,4}/u.test(d.text) }; break;
    }
    return out.why || out.ifq || out.sup || out.when ? out : null;
  }
  const PHASE = /(?:phase|kinesis|stage|fas|fasen|stadiet)$/i;
  const SENT_PAT = {
    en: {
      example: /^(?:for example|for instance|example)[,:]?\s+(.+)$/i,
      name: /^(?:this|that|it|these|those)(?: \w+)? (?:is|are|was|were) (?:called|known as|named) ([^,.;]{2,60})/i,
      means: /^(?:(?:this|that) means\b|in other words\b|that is,)/i,
      then: /^(?:then|next|after that|afterwards|finally|later|eventually)\b/i,
      cond: /^if (.{6,140}?),\s*(?:then\s+)?(.{6,})$/i,
      called: /^(.{3,60}?) (is|are|was|were) (?:called|known as) (?:an? |the )?([^,.;]{2,40})(.*)$/i,
      def: /^((?:an? |the )?[\p{L}][\p{L}\p{N}'’\-]*(?: [\p{L}\p{N}'’\-]+){0,4}?) (is|are|means|refers to) (.{6,})$/iu,
      defStart: /^(?:an?|the|one|any|when|where|how|what|something|someone|finding|making|using|the process)\b/i,
      diff: /\s(?:is|are) (?:different from|not the same as) ([^,.;]{2,40})/i,
      because: /^(.{12,}?),?\s+because\s+(.{5,})$/i,
      pron: /^(?:it|this|that|they|these|those|he|she|we|you|i|there|here|each|all|some|most|many|one)$/i,
      causes: /^(?:causes?|reasons?|background)$/i, effects: /^(?:consequences?|effects?|results?|impact)$/i, skip: /^(?:definition|note|notes|summary|answer)$/i
    },
    sv: {
      example: /^(?:till exempel|exempel|t\.ex\.|ett exempel)[,:]?\s+(.+)$/i,
      name: /^(?:detta|det|den|dessa|de) (?:kallas(?: för)?|heter|brukar kallas) ([^,.;]{2,60})/i,
      means: /^(?:(?:det|detta) (?:betyder|innebär)\b|med andra ord\b)/i,
      then: /^(?:sedan|sen|därefter|till slut|slutligen|senare|efter det)\b/i,
      cond: /^om (.{6,140}?),\s*(?:så\s+)?(.{6,})$/i,
      called: /^(.{3,60}?) (kallas|kallades)(?: för)? ([^,.;]{2,40})(.*)$/i,
      def: /^((?:en |ett |den |det )?[\p{L}][\p{L}\p{N}'’\-]*(?: [\p{L}\p{N}'’\-]+){0,4}?) (är|betyder|innebär) (.{6,})$/iu,
      defStart: /^(?:en|ett|den|det|de|när|hur|något|någon|att)\b/i,
      diff: /\s(?:skiljer sig från|är inte samma sak som) ([^,.;]{2,40})/i,
      because: /^(.{12,}?),?\s+(?:eftersom|därför att)\s+(.{5,})$/i,
      pron: /^(?:det|den|detta|denna|de|dessa|han|hon|vi|du|jag|man|där|här|alla|många|varje)$/i,
      causes: /^(?:orsaker|orsak|orsakerna|bakgrund)$/i, effects: /^(?:konsekvenser|följder|följderna|effekter|resultat)$/i, skip: /^(?:definition|anteckningar|sammanfattning|svar)$/i
    }
  };

  function talkItThrough(scenes, c) {
    const N = { t: nameOf(c.names && c.names.t, 'Yuki'), s: nameOf(c.names && c.names.s, 'Momo') };
    const sv = c.sv, term = c.term || '', P = sv ? SENT_PAT.sv : SENT_PAT.en;
    // a person as the topic: "who was…", in the text's own tense
    const who = t => !!c.person && String(t || '').replace(/^(?:the|den|det)\s+/i, '').trim() === c.person, be = sv ? (c.past ? 'var' : 'är') : (c.past ? 'was' : 'is');
    // headings that aren't a thing to define ("History", "Uses") get the question a student would ask
    const SPECIAL_HEAD = sv ? [
      [/^(?:historia|historik|bakgrund|ursprung|framväxt|upptäckt(?:en)?)$/i, t => 'Hur kom ' + t + ' till?'],
      [/^(?:användning(?:ar)?|användningsområden|tillämpningar?)$/i, t => 'Vad används ' + t + ' till?'],
      [/^exempel$/i, () => 'Kan du ge några exempel?'], [/^undantag$/i, () => 'Finns det några undantag?'],
      [/^(?:kritik|begränsningar|svagheter|problem)$/i, () => 'Finns det några svagheter?'],
      [/^(?:typer|sorter|indelning|klassificering|olika typer)$/i, () => 'Vilka sorter finns det?'],
      [/^(?:etymologi|namnet|namn)$/i, () => 'Varifrån kommer namnet?']
    ] : [
      [/^(?:history|background|origins?|historical background|development|discovery)$/i, t => 'How did ' + t + ' come about?'],
      [/^(?:applications?|uses?|usage)$/i, t => 'What is ' + t + ' used for?'],
      [/^examples?$/i, () => 'Can you give me some examples?'], [/^exceptions?$/i, () => 'Are there any exceptions?'],
      [/^(?:criticism|limitations?|weaknesses|shortcomings|problems)$/i, () => 'Does it have any weak spots?'],
      [/^(?:types|kinds|classification|categories)$/i, () => 'What kinds are there?'],
      [/^(?:etymology|name|naming|terminology)$/i, () => 'Where does the name come from?']
    ];
    const keep = t => { if (/^\s*[A-Za-zÅÄÖ]\s*$/.test(String(t))) return String(t).trim(); const w = String(t).split(/\s/)[0]; return FUNC1.test(w) ? lcFirst(t) : String(t).split(/\s+/).length >= 2 && String(t).split(/\s+/).slice(0, 2).every(x => /^\p{Lu}/u.test(x)) ? t : (c.named && c.named(w)) || (sv ? /^\p{Lu}\p{Ll}+s$/u.test(w) && !/(?:ens|ets|nas|ernas|arnas|ornas)$/.test(w) && String(t).split(/\s/).length > 1 : /^\p{Lu}\p{Ll}+['’]s$/u.test(w)) || /^[A-ZÅÄÖ]{2,}\d*$/.test(w) || /^[B-ZÅÄÖ]$/.test(w) ? t : lcFirst(t); };   // "the French Revolution", "cytoplasm", "H C L"
    const isAre = t => c.isAre(t);
    const L = sv ? {
      hook: () => who(term) ? N.t + ', vem ' + be + ' egentligen ' + term + '?' : N.t + ', ' + (/^\p{L}+s\s+\p{L}+(?:ar|er|or|na|delar|lagar)$/iu.test(term) ? 'vilka ' : 'vad ') + (c.pastText ? 'var' : 'är') + ' egentligen ' + term + '?', hookT: 'Ge mig en minut, så kan du förklara det själv.',
      hwHook: N.t + ', jag kör fast på uppgiften. Var börjar man ens?', hwHookT: 'Då knäcker vi metoden tillsammans.',
      stakes: () => 'Varför spelar ' + term + ' ens roll?', loop: 'Kör!',
      what: (x, so) => (so ? 'Så vad är ' : 'Och vad är ') + x + '?', whatMean: x => 'Vad betyder ' + x + '?', whoQ: x => 'Så vem ' + be + ' ' + x + '?',
      about: x => 'Och ' + x + '?', happensIn: x => 'Vad händer under ' + x + '?', causes: 'Vilka var orsakerna?', effects: 'Och vilka blev följderna?',
      labList: x => 'Vilka är ' + x + '?', labFormula: x => 'Hur ser ' + x + ' ut?', labDef: x => 'Vad är ' + x + '?', labDoes: x => 'Vad gör ' + x + '?', labAnd: x => 'Och ' + x + ' då?', labLast: x => 'Och den sista, ' + x + '?',
      itIs: x => 'Det är ' + x, itDoes: (lab, x) => (/(?:et|t)$/i.test(lab) ? 'Det ' : /(?:na|erna|arna|orna)$/i.test(lab) ? 'De ' : 'Den ') + x,
      phaseIntro: (t, p) => cap1(t) + ' sker i flera faser, en efter en. Den första är ' + p + '.', phaseNext: ['Och vad händer sen?', 'Och efter det?', 'Och sen då?'], phaseLast: 'Och hur slutar det?',
      phaseNextSay: (p, x, i) => ['Sedan kommer ', 'Därefter kommer ', 'Efter det kommer '][(i || 0) % 3] + p + ': ' + x, phaseLastSay: (p, x) => (/^cytokines/i.test(p) ? 'Efter mitosen kommer ' : 'Sist kommer ') + p + ': ' + x,
      andDef: x => 'Och ' + x + ' då?', andIf: x => 'Men om ' + x + ' då?', andSubj: x => 'Och ' + x + ' då?', dated: (d, full) => 'Vad hände ' + (full ? 'den ' : '') + d + '?', andDated: (d, full) => 'Och ' + (full ? 'den ' : '') + d + '?',
      sameAs: (x, y) => 'Är ' + x + ' samma sak som ' + y + '?',
      example: 'Kan du ge ett exempel?', examples: ['Kan du ge ett exempel?', 'Som vad då?', 'Har du något exempel?', 'Hur kan det se ut?', 'Finns det något exempel på det?', 'Till exempel?'], sure: x => 'Visst, ' + x, yes: 'Ja. ', name: 'Har det ett namn?', means: 'Vad betyder det?', then: ['Och sen?', 'Vad händer sen?'],
      whatIf: x => 'Och om ' + x + '?', thenSay: x => 'Då ' + x, why: ['Varför då?', 'Hur kommer det sig?'], because: x => 'Eftersom ' + x,
      same: y => 'Är det samma sak som ' + y + '?', no: 'Nej. ', alsoCalled: x => 'Den kallas också ' + x + '.', isAlsoCalled: x => ' kallas också ' + x + '.',
      between: ['Okej.', 'Mm.', 'Aha.'], react: ['Aha, det låter logiskt.', 'Okej, jag fattar.', 'Jaha, då förstår jag.'],
      explain: [t => 'Vänta, vad betyder ' + t + ' egentligen?', t => 'Vänta, vad är ' + t + ' för något?', t => 'Vänta lite, vad menas med ' + t + '?', t => 'Förlåt, vad är ' + t + '?'],
      explainWho: t => 'Vänta, vem ' + be + ' ' + t + ' egentligen?',
      guess: q => N.s + ', gissa snabbt: ' + q, guessDef: x => 'vad tror du att ' + x + ' är?', guessIf: x => 'vad tror du händer om ' + x + '?', guessIn: x => 'vad tror du händer under ' + x + '?', guessLabel: x => 'vad tror du att ' + x + ' betyder?',
      guessS: 'Hmm, jag vet inte. Berätta!',
      sumQ: 'Kan du sammanfatta?', sumT: x => 'Visst. ' + x, sumS: x => 'Okej, så om jag har fattat rätt: ' + x, sumOk: 'Ja! Snyggt sammanfattat.', list: xs => xs.length > 1 ? xs.slice(0, -1).join(', ') + ' och ' + xs[xs.length - 1] : xs[0],
      checkQ: d => 'Snabbkoll, ' + N.s + ': vad kallas ' + d + '?', checkWhy: a => 'Snabbkoll, ' + N.s + ': ' + a + '. Men varför?', checkWhyS: b => 'Eftersom ' + b + '!', checkIf: x => 'Snabbkoll, ' + N.s + ': vad händer om ' + x + '?', checkIfS: x => 'Då ' + x + '!', checkSup: (v, y) => 'Snabbkoll, ' + N.s + ': vad ' + v + ' ' + y + '?', checkWhen: (d, full) => 'Snabbkoll, ' + N.s + ': vad hände ' + (full ? 'den ' : '') + d + '?', checkList: x => 'Snabbkoll, ' + N.s + ': vilka är ' + x + '?', checkT: 'Precis. Bra jobbat.',
      closeT: 'Det var allt! Testa dig själv med quizet nu.', closeS: 'Kör!'
    } : {
      hook: () => who(term) ? N.t + ', who actually ' + be + ' ' + term + '?' : /^(?:the\s+)?(?:main\s+)?causes?\s+of\s+/i.test(term) ? N.t + ', what actually caused ' + term.replace(/^(?:the\s+)?(?:main\s+)?causes?\s+of\s+/i, '') + '?' : N.t + ', what actually ' + (c.pastText ? (isAre(term) === 'are' ? 'were' : 'was') : isAre(term)) + ' ' + c.withA(term) + '?', hookT: "Give me one minute, and you'll explain it yourself.",
      hwHook: N.t + ", I'm stuck on this task. Where do I even start?", hwHookT: "Then let's crack the method together.",
      stakes: () => (isAre(term) === 'are' ? 'Why do ' : 'Why does ') + c.withA(term) + ' even matter?', loop: 'Deal.',
      what: (x, v, so) => (so ? 'So what ' : 'And what ') + v + ' ' + x + '?', whatMean: x => 'What does ' + x + ' mean?', whoQ: x => 'So who ' + be + ' ' + x + '?',
      about: x => 'What about ' + x + '?', happensIn: x => 'What happens in ' + x + '?', causes: 'What were the causes?', effects: 'And what were the consequences?',
      labList: x => 'What are ' + x + '?', labFormula: x => "What's " + x + '?', labDef: x => 'What does ' + x + ' mean?', labDoes: x => 'What does ' + x + ' do?', labAnd: x => 'And ' + x + '?', labLast: x => 'And the last one, ' + x + '?',
      itIs: x => "It's " + x, itDoes: (lab, x) => 'It ' + x,
      phaseIntro: (t, p) => cap1(t) + ' happens in phases, one after the other. The first one is ' + p + '.', phaseNext: ['And what happens next?', 'And after that?', 'Then what?'], phaseLast: 'And how does it end?',
      phaseNextSay: (p, x, i) => ['Next comes ', 'Then comes ', 'After that comes '][(i || 0) % 3] + p + ': ' + x, phaseLastSay: (p, x) => (/^cytokines/i.test(p) ? 'After mitosis comes ' : 'Last comes ') + p + ': ' + x,
      andDef: x => 'And ' + x + '?', andIf: x => 'And if ' + x + '?', andSubj: x => 'And ' + x + '?', dated: (d, full) => 'What happened ' + (full ? 'on ' : 'in ') + d + '?', andDated: (d, full) => 'And ' + (full ? 'on ' : 'in ') + d + '?',
      sameAs: (x, y) => 'Is ' + x + ' the same as ' + y + '?',
      example: 'Can you give me an example?', examples: ['Can you give me an example?', 'Like what?', "What's an example of that?", 'What would that look like?', 'Is there an example?', 'Got an example?'], sure: x => 'Sure, ' + x, yes: 'Yes. ', name: 'Is there a name for that?', means: 'What does that mean?', then: ['And then?', 'What happens next?'],
      whatIf: x => 'What if ' + x + '?', thenSay: x => 'Then ' + x, why: ['Why?', 'How come?', "Why's that?"], because: x => 'Because ' + x,
      same: y => 'Is that the same as ' + y + '?', no: 'No. ', alsoCalled: x => "It's also called " + x + '.', isAlsoCalled: x => ' is also called ' + x + '.',
      between: ['Okay.', 'Mm-hm.', 'Right.'], react: ['That makes sense.', 'Okay, got it.', 'Oh, I see.'],
      explain: [t => 'Wait, what does ' + t + ' actually mean?', t => 'Hold on, what' + (isAre(t) === 'are' ? ' are ' : "'s ") + theA(t) + '?', t => 'Sorry, what' + (isAre(t) === 'are' ? ' are ' : "'s ") + theA(t) + '?'],
      explainWho: t => 'Wait, who ' + be + ' ' + t + ', exactly?',
      guess: q => N.s + ', quick guess: ' + q, guessDef: (x, v) => 'what do you think ' + x + ' ' + v + '?', guessIf: x => 'what do you think happens if ' + x + '?', guessIn: x => 'what do you think happens in ' + x + '?', guessLabel: x => 'what do you think ' + x + ' means?',
      guessS: "Hmm, I'm not sure. Tell me!",
      sumQ: 'Can you sum it up for me?', sumT: x => 'Sure. ' + x, sumS: x => 'Okay, let me see if I got this right. ' + x, sumOk: 'Yes! Nicely summed up.', list: xs => xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : xs[0],
      checkQ: d => 'Quick check, ' + N.s + ': what do we call ' + d + '?', checkWhy: a => 'Quick check, ' + N.s + ': ' + a + '. But why?', checkWhyS: b => 'Because ' + b + '!', checkIf: x => 'Quick check, ' + N.s + ': what ' + (/\b(?:went|was|were|had|did|came|became|\w+ed)\b/i.test(x) ? 'would happen' : 'happens') + ' if ' + x + '?', checkIfS: x => cap1(x) + '!', checkSup: (v, y) => 'Quick check, ' + N.s + ': what ' + (v === 'became' ? 'became' : 'was') + ' ' + y + '?', checkWhen: (d, full) => 'Quick check, ' + N.s + ': what happened ' + (full ? 'on ' : 'in ') + d + '?', checkList: x => 'Quick check, ' + N.s + ': what ' + isAre(x) + ' ' + x + '?', checkT: 'Exactly. Well done.',
      closeT: "That's it! Now test yourself with the quiz.", closeS: "Let's do it!"
    };

    /* what kind of thing a named event or document is, said plainly ("Truman Doctrine" → "It was a policy from"),
       so "What was the Truman Doctrine?" is answered with what it was, not only when; '' when the name doesn't say */
    const whatKind = name => {
      const ws = String(name).toLowerCase().split(/\s+/), head = ws.includes('of') ? ws[ws.indexOf('of') - 1] : ws[ws.length - 1];
      if (sv) {
        const K = [[/doktrin(?:en)?$/, 'Det var en princip från'], [/kris(?:en)?$/, 'Det var en kris'], [/plan(?:en)?$/, 'Det var en plan från'], [/krig(?:et)?$/, 'Det var ett krig'],
          [/(?:fördrag|avtal|pakt)(?:et|en)?$/, 'Det var ett avtal från'], [/mur(?:en)?$/, 'Det var en mur från'], [/revolution(?:en)?$/, 'Det var en revolution'], [/blockad(?:en)?$/, 'Det var en blockad'],
          [/(?:lag|lagen)$/, 'Det var en lag från'], [/(?:slag|slaget)$/, 'Det var ett slag'], [/(?:upprorer|uppror|upproret)$/, 'Det var ett uppror'], [/(?:reform|reformen)$/, 'Det var en reform från']];
        const k = K.find(([re]) => re.test(ws[ws.length - 1])); return k ? k[1] + (/från$/.test(k[1]) ? '' : ' år') : '';
      }
      const K = { doctrine: 'a policy from', policy: 'a policy from', plan: 'a plan from', treaty: 'an agreement from', pact: 'an agreement from', agreement: 'an agreement from', act: 'a law from',
        law: 'a law from', declaration: 'a statement from', crisis: 'a crisis in', war: 'a war in', battle: 'a battle in', revolution: 'a revolution in', blockade: 'a blockade in', airlift: 'an airlift in',
        invasion: 'an invasion in', rebellion: 'a rebellion in', uprising: 'an uprising in', strike: 'a strike in', conference: 'a meeting in', summit: 'a meeting in', election: 'an election in',
        speech: 'a speech in', wall: 'a wall from', reform: 'a reform from', reforms: 'reforms from', programme: 'a programme from', program: 'a program from', deal: 'a deal from', embargo: 'an embargo from' };
      return K[head] ? (/s from$/.test(K[head]) && !/^an? /.test(K[head]) ? 'They were ' : 'It was ') + K[head] : '';
    };
    const label = s => {
      const my = LABEL_YEAR.exec(s);
      if (my && !notLabel(my[1])) {
        const kind = whatKind(my[1]), body = sv ? my[3] : my[3].replace(/\bwill\b/g, 'would');
        const rest = kind ? kind + ' ' + my[2] + ': ' + lcFirst(body).replace(/^(?=\p{Lu}{2})/u, '') : (sv ? 'Det var ' + my[2] + '. ' : 'That was in ' + my[2] + '. ') + cap1(body);
        return { lab: my[1], aside: '', rest, year: my[2] };
      }
      const m = LABEL.exec(s); if (!m) return null;
      const lab = m[1].trim(), aside = m[2] && m[2].trim(), rest = m[3].trim();
      if (lab.split(' ').length > 5 || notLabel(lab) || P.pron.test(lab) || /\d/.test(lab)) return null;
      return { lab, aside, rest };
    };
    const kindOf = s => {
      let m;
      if (/\?$/.test(s)) return { k: 'q' };
      if ((m = P.example.exec(s))) return { k: 'example', rest: keep(m[1]) };
      const lb = label(s);
      if (lb) {
        if (P.skip.test(lb.lab)) return { k: 'plain', say: cap1(lb.rest) };
        if (P.causes.test(lb.lab)) return { k: 'label', ask: L.causes, say: cap1(lb.rest), lab: lb.lab, plain: cap1(lb.lab) + ': ' + keep(lb.rest) };
        if (P.effects.test(lb.lab)) return { k: 'label', ask: L.effects, say: cap1(lb.rest), lab: lb.lab, plain: cap1(lb.lab) + ': ' + keep(lb.rest) };
        const named = (c.named && c.named(lb.lab.split(' ')[0])) || keep(lb.lab) === lb.lab;
        const x = named ? lb.lab : lb.lab.split(' ').length > 1 && !sv ? 'the ' + lcFirst(lb.lab) : lcFirst(lb.lab);
        if (PHASE.test(lb.lab)) { const say = (sv ? 'Under ' : 'In ') + lcFirst(lb.lab) + ', ' + keep(lb.rest); return { k: 'label', phase: true, ask: L.happensIn(lcFirst(lb.lab)), say, lab: lb.lab, rest: lb.rest, plain: say }; }
        // what follows the label: a list ("light intensity, CO2 concentration and temperature"), a formula, a definition
        // ("a comparison using like or as", "cellens kraftverk"), what it does ("innehåller DNA"), or a whole clause
        const r = lb.rest, w1 = (r.split(/\s+/)[0] || '').toLowerCase();
        const type = /(?:equals|gives|plus|är lika med|ger)\b|[=+→]/.test(r) && wc(r) <= 24 ? 'formula'
          : (r.match(/,/g) || []).length >= 1 && /\b(?:and|och)\b/.test(r) && r.split(/,|\b(?:and|och)\b/).every(it => wc(it) <= 4) ? 'list'
          : (sv ? /^(?:en|ett)\s/i.test(r) || (/^\p{L}+(?:ens|ets|s)\s/iu.test(r) && wc(r) <= 4) : /^(?:an?\s|\p{L}+ing\s|the\s+\p{L}+\s+of\s)/iu.test(r)) ? 'def'
          : (sv ? /^\p{Ll}+(?:er|ar)\s/u.test(r) && w1.length >= 5 : /^\p{Ll}+s\s/u.test(r) && !/^(?:is|was|has|this|its)$/.test(w1)) ? 'does' : 'clause';
        const say = type === 'def' ? L.itIs(lcFirst(r)) : type === 'does' ? L.itDoes(lb.lab, lcFirst(r)) : cap1(r);
        return { k: 'label', type, x, say: (lb.aside ? L.alsoCalled(lb.aside) + ' ' : '') + say, lab: lb.lab, rest: r,
          plain: lb.aside ? cap1(named ? lb.lab : lcFirst(lb.lab)).replace(/^./, ch => ch.toUpperCase()) + L.isAlsoCalled(lb.aside) + ' ' + cap1(r) : cap1(lb.lab) + ': ' + keep(r) };
      }
      if (P.name.test(s)) return { k: 'name' };
      if (P.means.test(s)) return { k: 'means' };
      if ((m = condSplit(s, sv))) return { k: 'cond', cond: keep(m.cond), rest: m.rest, ex: m.ex };
      if ((m = P.called.exec(s)) && !P.pron.test(m[1].trim().split(' ')[0])) {          // "Bases that dissolve in water are called alkalis"
        const xx = m[1].trim(), y = m[3].trim(), pl = sv ? /(?:na|erna|arna|orna)$/i.test(xx.split(/\s+/)[0]) : /^(?:are|were)$/i.test(m[2]), rest = m[4] || '';
        const pro = sv ? (pl ? 'de' : /^\p{L}+(?:et|t)\b/iu.test(xx) ? 'det' : 'den') : (pl ? "they're" : "it's");
        return { k: 'called', ask: sv ? 'Finns det ett namn för ' + lcFirst(xx) + '?' : 'Is there a name for ' + lcFirst(xx) + '?', say: (sv ? 'Ja, ' + pro + ' kallas ' : 'Yes, ' + pro + ' called ') + y + rest.replace(/[.!?]*$/, '') + '.' };
      }
      if ((m = P.def.exec(s)) && !/^["“‘']/.test(s)) {
        const x = m[1].trim(), v = m[2].toLowerCase(), first = x.replace(/^(?:an?|the|en|ett|den|det)\s+/i, '').split(' ')[0];
        const mean = /^(?:means|refers to|betyder|innebär)$/.test(v);
        if (!P.pron.test(first) && !NOT_LABEL.test(x) && (mean || P.defStart.test(m[3])) && x.split(' ').length <= 5) {
          const xs = keep(x), so = heardOf(x);
          if (who(x)) return { k: 'def', ask: L.whoQ(xs) };
          return { k: 'def', x: xs, ask: mean ? L.whatMean(xs) : sv ? L.what(xs, so) : L.what(xs, v, so), guess: mean ? (sv ? L.guessLabel(xs) : 'what do you think ' + xs + ' means?') : sv ? L.guessDef(xs) : L.guessDef(xs, v) };
        }
      }
      if ((m = (sv ? /^(lösningen|lösningarna|svaret|derivatan|integralen|resultatet|värdet|summan|arean|rötterna)((?:\s+(?:till|av|på|för)\s+[^,]{2,70}?)?)\s+(?:är|blir)\s+(?:alltså\s+|då\s+)?(.{3,})$/i : /^(the (?:solution|solutions|answer|derivative|integral|result|value|sum|product|area|volume|roots?))((?:\s+(?:of|to|for)\s+[^,]{2,70}?)?)\s+(?:is|are)\s+(.{3,})$/i).exec(s)))
        return { k: 'result', ask: sv ? 'Så vad ' + (/arna$|na$/.test(m[1]) ? 'blir ' : 'blir ') + lcFirst(m[1]) + m[2] + '?' : "So what's " + lcFirst(m[1]) + m[2] + '?', say: cap1(m[3]) };
      if ((m = SUP_RE(sv).exec(s)) && !P.pron.test(m[1].split(' ')[0]) && !/\d/.test(m[1])) return { k: 'sup', ask: sv ? 'Vad ' + m[2].toLowerCase() + ' ' + m[3].replace(/[.!?]+$/, '') + '?' : 'What ' + (m[2].toLowerCase() === 'became' ? 'became' : m[2].toLowerCase() === 'is' ? 'is' : 'was') + ' ' + m[3].replace(/[.!?]+$/, '') + '?' };
      if ((m = P.diff.exec(s))) { const x = s.slice(0, m.index).replace(/\s+$/, ''), wh = /,\s*(?:which|som)\s+(.+)$/i.exec(s); return { k: 'diff', y: m[1].trim(), x: wc(x) <= 4 ? keep(x) : '', say: wh ? L.no + cap1(m[1].trim()) + ' ' + wh[1] : L.no + s }; }
      if (P.then.test(s)) return { k: 'then' };
      if ((m = P.because.exec(s)) && /\s/.test(m[1]) && m[1].split(' ').length >= 3) return { k: 'because', a: m[1].replace(/,$/, ''), b: m[2] };
      return null;
    };

    const askedKeys = []; let nEx = 0, listIntro = false;
    // "the nuclear membrane" when the text says "the nuclear membrane", "a centromere" when it says "a centromere"
    const theA = t => { const tx = ' ' + String(c.text || '') + ' ', e = String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (isAre(t) === 'are' || /^\p{Lu}/u.test(t) || /(?:sion|tion|ism|ity|ness|ance|ence|ics)$/i.test(t)) return t;     // "what's diffusion?", not "a diffusion"
      if (new RegExp('\\bthe\\s+' + e + '\\b', 'i').test(tx)) return 'the ' + t;
      const m = new RegExp('\\b(an?)\\s+(?:\\p{L}+\\s+)?' + e + '\\b', 'iu').exec(tx) || (!/s$/i.test(t) && new RegExp('\\b' + e + '(?:s|es)\\b', 'i').test(tx));
      return m ? (/^[aeiou]/i.test(t) ? 'an ' : 'a ') + t : t; };
    let askedTip = false;
    let nWhy = 0, nThen = 0, ne = 0, sinceReact = 3, guesses = 0, heard = ' ', heardNow = '', lastAsk = '', labForm = '', nPhase = 0, nNext = 0;
    const flat = t => ' ' + String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
    const heardOf = x => { const w = flat(String(x).replace(/^(?:an?|the|en|ett|den|det)\s+/i, '')).trim(); return !!w && (heard + heardNow).includes(' ' + w); };
    // something sad in the scene: no "Okay, got it." after it (a test student heard that after child labour)
    const SAD = /\b(?:died|deaths?|killed|murdered|slaves?|slavery|child labour|children worked|famine|starv\w*|genocide|executed|dog|döda|dödade|dödades|slavar|slaveri|barnarbete|barn arbetade|svält|avrättad\w*)\b/i;
    const explainLines = sc => (sc.explain || []).filter(e => !e.topic).flatMap(e => [{ who: 's', text: who(e.term) ? L.explainWho(e.term) : L.explain[ne++ % L.explain.length](keep(e.term)) },
      ...splitLine(e.text, 220).map(text => ({ who: 't', text }))]);
    const topicLines = sc => (sc.explain || []).filter(e => e.topic).flatMap(e => splitLine(e.text, 220).map(text => ({ who: 't', text })));
    // the things the text lists ("Militarism: …", "Prophase: …"), in order: where each stands decides how Momo asks
    const seqLabels = [], seqPhases = [];
    const labSceneIdx = [], phaseDescs = [];          // read before the conversation replaces the scenes' text
    scenes.forEach((sc, xi) => { if (sc.type === 'concept' || sc.type === 'example') saidSentences(sc.narration).forEach(x => { const lb = label(x); if (!lb || P.skip.test(lb.lab) || P.causes.test(lb.lab) || P.effects.test(lb.lab)) return; (PHASE.test(lb.lab) ? seqPhases : seqLabels).push(lb.lab.toLowerCase()); labSceneIdx.push(xi);
      if (PHASE.test(lb.lab) && !/^cytokines/i.test(lb.lab)) phaseDescs.push({ lab: lb.lab, rest: String(x).replace(/^[^:]{1,40}:\s*/, '').replace(/[.!?]+$/, '') }); }); });
    // the subject of a sentence ("The law of supply says…"): its words before the verb
    const SUBJ_V = sv ? /^(.{3,50}?)\s+(?:säger|är|var|har|hade|blir|blev|kan|gör)\s/i : /^(.{3,50}?)\s+(?:says|say|is|are|was|were|has|have|had|can|does|do)\s/i;
    const subjOf = x => { const m = SUBJ_V.exec(x); return m && !P.pron.test(m[1].split(' ')[0]) && wc(m[1]) >= 2 && wc(m[1]) <= 6 && !/[,;:]/.test(m[1]) ? m[1] : ''; };
    /* the steps a worked example skips, said out loud: the pq-formula with numbers (p halva, minus minus q, the root,
       plus and minus), and an initial value put into an exponential solution (e to the 0 is 1). Only numbers the text gives. */
    const num0 = x => Number(String(x).replace('−', '-').replace(',', '.'));
    const say0 = n => (n < 0 ? (sv ? 'minus ' : 'minus ') + String(Math.abs(n)) : String(n)).replace('.', sv ? ',' : '.');
    const pqM = /\bp\s*=\s*([−-]?\d+(?:[.,]\d+)?)\s*(?:och|and|,)\s*q\s*=\s*([−-]?\d+(?:[.,]\d+)?)/.exec(String(c.text || ''));
    const PQ = pqM ? (() => { const p0 = num0(pqM[1]), q0 = num0(pqM[2]), h = p0 / 2, r = h * h - q0, sq = r >= 0 ? Math.sqrt(r) : NaN; return { p: p0, q: q0, h, r, sq, ok: Number.isInteger(sq) || (r >= 0 && Number.isInteger(sq * 2)) }; })() : null;
    const steps = s0 => {
      if (PQ && PQ.ok && sv && (/±\s*√/.test(s0) || /plus minus roten ur/.test(s0)) && !/p halva|[pq]\s*\/\s*2/.test(s0)) {
        const { h, q, r, sq } = PQ, out = [];
        out.push({ who: 't', text: 'p halva är ' + say0(h) + ', så vi får ' + say0(-h) + ', plus minus roten ur ' + say0(h) + ' i kvadrat minus ' + say0(q) + '.' });
        if (q < 0) { out.push({ who: 's', text: 'Minus ' + say0(q) + '?' }); out.push({ who: 't', text: 'Ja, minus minus blir plus. Under roten står alltså ' + say0(h * h) + ' plus ' + say0(-q) + ', det är ' + say0(r) + ', och roten ur ' + say0(r) + ' är ' + say0(sq) + '. Så x är lika med ' + say0(-h) + ' plus minus ' + say0(sq) + '.' }); }
        else out.push({ who: 't', text: 'Under roten står ' + say0(h * h) + ' minus ' + say0(q) + ', det är ' + say0(r) + ', och roten ur ' + say0(r) + ' är ' + say0(sq) + '. Så x är lika med ' + say0(-h) + ' plus minus ' + say0(sq) + '.' });
        return out;
      }
      if (PQ && PQ.ok && sv && (/\bx\s*=\s*[−-]?\d+(?:[.,]\d+)?\s+och\s+x\s*=\s*[−-]?\d+/.test(s0) || /\bx (?:är )?lika med (?:minus )?\d+(?:,\d+)? och x (?:är )?lika med /.test(s0)) && sq0(PQ))
        return [{ who: 't', text: 'Med plus får vi ' + say0(-PQ.h) + ' plus ' + say0(PQ.sq) + ', alltså ' + say0(-PQ.h + PQ.sq) + '. Med minus får vi ' + say0(-PQ.h) + ' minus ' + say0(PQ.sq) + ', alltså ' + say0(-PQ.h - PQ.sq) + '.' }, { who: 't', text: s0 }];
      const iv = /\by\s*=\s*([A-Z])\s*·?\s*e\^/.exec(s0) || /\by equals ([A-Z]) times e to the power of/.exec(s0), y0 = /\by\s*\(\s*0\s*\)\s*=\s*([−-]?\d+(?:[.,]\d+)?)/.exec(s0) || /\by of 0 equals ((?:minus )?\d+(?:\.\d+)?)/.exec(s0);
      if (!sv && iv && y0 && (new RegExp('\\b' + iv[1] + '\\s*=\\s*' + y0[1].replace('-', '[−-]')).test(s0) || new RegExp('\\b' + iv[1] + ' equals ' + y0[1] + '\\b').test(s0)))
        return [{ who: 't', text: 'Put in x equals 0. e to the power of 0 is 1, so y of 0 is just ' + iv[1] + '.' }, { who: 't', text: s0 }];
      const sep = !sv && /^(?:for example,\s*)?(d y by d x equals .+?)\s+can be written as\s+(d y over y equals .+?)[.!?]?$/i.exec(s0);
      if (sep) return [{ who: 't', text: 'For example, take ' + sep[1] + '.' }, { who: 't', text: 'Divide both sides by y and multiply both sides by d x, and you get ' + sep[2] + '.' }];
      const lnM = !sv && (/ln\s*\|\s*y\s*\||natural log of the absolute value of y/.test(s0)) && /,?\s*(?:which gives|so|giving)\s+(y\s*(?:=|equals)\s*[A-Z]\b[^.]*)/.exec(s0);
      if (lnM) return [{ who: 't', text: s0.slice(0, lnM.index).trim() + '.' }, { who: 's', text: 'But how do I get y on its own?' }, { who: 't', text: 'Take e to the power of both sides. e to the power of C is just a new constant, which we call A. So ' + lnM[1].trim() + '.' }];
      return null;
    };
    const sq0 = P0 => P0 && Number.isFinite(P0.sq);
    // a scene's sentences as Yuki's lines, with Momo's questions where something fits
    const talk = (sc, opt) => {
      const out = []; let said = [], asked = 0, since = 0, react = false;
      const flush = () => { if (said.length) { splitLine(said.join(' '), 220).forEach(text => out.push({ who: 't', text })); said = []; } };
      const ask = t => { flush(); out.push({ who: 's', text: t }); asked++; since = 0; };
      const ss = saidSentences(sc.narration);
      ss.forEach((s, j) => {
        heardNow = flat(ss.slice(0, j).join(' '));
        const st = steps(s);
        if (st) { st.forEach(l => { if (l.who === 's') ask(l.text); else said.push(l.text); }); since++; return; }
        const k0 = kindOf(s);
        const k = j === 0 && opt.noAsk ? (k0 && k0.k === 'label' && !k0.phase ? { k: 'plain', say: k0.plain } : k0 && k0.k === 'label' && k0.phase ? k0 : null) : k0;
        const may = j === 0 || since >= 1;          // never two of her questions without Yuki saying something in between
        const askAs = (t, kind) => { ask(t); lastAsk = kind; };
        if (k && k.k === 'q' && may) { askAs(s, 'q'); return; }
        if (k && k.k === 'label' && k.phase) {
          // phases in order: the first is introduced, then "And what happens next?" … "And how does it end?"
          const li = seqPhases.indexOf(k.lab.toLowerCase()), last = seqPhases.length >= 3 && li === seqPhases.length - 1, ph = lcFirst(k.lab);
          if (li <= 0 || nPhase === 0) {
            if (seqPhases.length >= 3 && wc(term) <= 3 && !who(term)) { flush(); said.push(L.phaseIntro(keep(term), ph)); flush(); }
            if (may || seqPhases.length >= 3) askAs(L.happensIn(ph), 'phase'); said.push(k.say);
          } else if (last) { askAs(L.phaseLast, 'phase'); said.push(L.phaseLastSay(ph, keep(k.rest))); }
          else { askAs(L.phaseNext[nNext % L.phaseNext.length], 'phase'); said.push(L.phaseNextSay(ph, keep(k.rest), nNext)); nNext++; }
          nPhase++; since++; return;
        }
        if (k && k.k === 'label') {
          if (!may) { said.push(k.plain); since++; return; }
          // the question fits what follows the label, and isn't the same question as the one before
          const li = seqLabels.indexOf(k.lab.toLowerCase()), last = seqLabels.length >= 3 && li === seqLabels.length - 1 && li > 0;
          // a name ("Truman Doctrine 1947: …") is asked about as a name: "What was the Truman Doctrine?", "And the Cuban Missile Crisis?"
          const nameLab = !sv && String(k.x).split(/\s+/).length >= 2 && String(k.x).split(/\s+/).every(w => /^\p{Lu}/u.test(w));
          const kx = nameLab && EVENT.test(' ' + k.x) && !/^the\s/i.test(k.x) ? 'the ' + k.x : k.x;
          const form = nameLab && (k.type === 'clause' || !k.type) ? x => (c.pastText ? 'What was ' : "What's ") + x + '?' : { list: L.labList, formula: L.labFormula, def: L.labDef, does: L.labDoes, clause: L.about }[k.type] || L.about;
          let counted = /\b(?:first|second|third|1st|2nd|3rd|första|andra|tredje)\b/i.test(seqLabels.join(' '));
          if (li === 0 && !counted && seqLabels.length >= 3 && seqLabels.length <= 6 && !listIntro && seqLabels.every(x => !/\s/.test(x.trim())) && !seqLabels.every(x => heardOf(x))) {
            const nw = (sv ? ['tre', 'fyra', 'fem', 'sex'] : ['three', 'four', 'five', 'six'])[seqLabels.length - 3], its = seqLabels.map(x => keep(x));
            said.push((sv ? 'Vi går igenom ' + nw + ' saker: ' : "We'll go through " + nw + ' things: ') + its.slice(0, -1).join(', ') + (sv ? ' och ' : ' and ') + its[its.length - 1] + '.');
            listIntro = true;
          }
          if (listIntro) counted = true;
          const defA = !sv && k.type === 'def' && /^It's (an?) /.exec(String(k.say || ''));          // "What's a simile?", not "What does simile mean?"
          const q = k.ask ? k.ask : last ? (counted ? L.labLast(kx) : L.labAnd(kx)) : defA && lastAsk !== 'label:def' ? "What's " + defA[1] + ' ' + kx + '?' : lastAsk === 'label:' + k.type ? (labForm === 'and' ? L.about(kx) : L.labAnd(kx)) : form(kx);
          labForm = last ? 'last' : lastAsk === 'label:' + k.type ? (labForm === 'and' ? 'about' : 'and') : 'form';
          // "What's neutralisation?" is answered with what it is (the explanation), then the text's "acid plus base gives salt
          // plus water" - not the formula first and "Wait, what does neutralisation actually mean?" after it
          const bareL = x => flat(x).trim().replace(/(?:es|s|na|er|ar|en|et)$/, '');
          const exL = (sc.explain || []).find(e => !e.topic && bareL(e.term) === bareL(k.lab));
          let exT = exL ? exL.text : ''; const tailC = /,\s+([^,]{6,})[.!]$/.exec(exT);
          if (tailC && coveredBy(tailC[1], k.say, 0.6)) exT = exT.slice(0, tailC.index) + '.';
          askAs(q, 'label:' + k.type); if (exL) { said.push(exT); sc.explain = sc.explain.filter(e => e !== exL); } said.push(k.say); since++; return;
        }
        if (k && k.k === 'plain') { said.push(k.say); since++; return; }
        if (k && k.k === 'example' && may) {
          // "For example, dy/dx = 2x is a differential equation": "Sure. Take d y by d x equals 2 x. That's a differential equation"
          const fm = (sv ? /^(.{3,80}?\bär lika med\s+[^,]{1,30}?)\s+är\s+(.{6,})$/i : /^(.{3,80}?\bequals\s+[^,]{1,30}?)\s+is\s+(.{6,})$/i).exec(k.rest);
          const restS = String(k.rest).replace(/[.:]+\s*$/, '');
          const setup = /^(?:for|för|in|i|with|med|take|ta)\s+((?:the|a|an|den|det|en|ett)\s+[^,:;.]{3,70}?(?:,\s*[^,:;.]{1,24})?)\s*[,:]?\s*$/i.exec(restS);
          const noVerb = setup && !/\b(?:is|are|was|were|has|have|had|gives|makes|can|will|does|do|är|var|har|blir|ger|kan)\b/i.test(restS);
          const exI = nEx++ % L.examples.length, plainEx = exI > 0;          // "Like what?" gets the example itself, not "Sure, …"
          askAs(L.examples[exI], 'example'); said.push(fm ? (plainEx ? '' : sv ? 'Visst. ' : 'Sure. ') + (sv ? 'Ta ' + fm[1] + '. Det är ' + fm[2] : 'Take ' + fm[1] + ". That's " + fm[2]) : setup && (/:\s*$/.test(String(k.rest)) || noVerb) ? (plainEx ? '' : sv ? 'Visst. ' : 'Sure. ') + (sv ? 'Ta ' : 'Take ') + setup[1] + '.' : plainEx ? cap1(k.rest) : L.sure(k.rest)); since++; react = !(sc.screen && (sc.screen.formula || sc.screen.formulas)); return;
        }
        if (k && k.k === 'called' && may && j > 0) { askAs(k.ask, 'called'); said.push(k.say); since++; return; }
        if (k && k.k === 'result' && may) { askAs(k.ask, 'result'); said.push(k.say); since++; return; }
        if (k && k.k === 'name' && may && j > 0) { ask(L.name); said.push(L.yes + s); since++; return; }
        if (k && k.k === 'means' && may && j > 0) { ask(L.means); said.push(s); since++; return; }
        if (k && k.k === 'cond' && may) { askedKeys.push(k.cond); askAs(lastAsk === 'cond' ? L.andIf(k.cond) : L.whatIf(k.cond), 'cond'); said.push(endDot(L.thenSay(sv ? k.rest : keep(k.rest)))); if (k.ex) said.push(exSentence(k.ex, sv)); since++; react = true; return; }
        if (k && k.k === 'def' && may) { askAs(lastAsk === 'def' && k.x ? L.andDef(k.x) : k.ask, 'def'); said.push(s); since++; return; }
        if (k && k.k === 'diff' && may) { askAs(k.x ? L.sameAs(k.x, k.y) : L.same(k.y), 'diff'); said.push(k.say); since++; return; }
        if (k && k.k === 'then' && may && j > 0) { ask(L.then[nThen++ % L.then.length]); said.push(s); since++; return; }
        if (k && k.k === 'because') { askedKeys.push(k.a); said.push(cap1(k.a) + '.'); ask(L.why[nWhy++ % L.why.length]); said.push(L.because(keep(k.b))); since++; react = true; return; }
        // the start of a new section, when nothing in the sentence itself fits: ask about the section's heading
        // ("What are separable equations?", "What's exponential growth?")
        if (j === 0 && !opt.noAsk && opt.head) {
          const hs = opt.headSaid, pl = sv ? /(?:ar|er|or|na)$/i.test(hs) && !/^den /i.test(hs) : isAre(hs) === 'are';
          const sp = (SPECIAL_HEAD.find(([re]) => re.test(opt.head.replace(/[.:]+$/, '').trim())) || [])[1];
          const hw = words(opt.head).filter(w => w.length >= 3 && !/^(?:the|and|for|with|och|för|med|den|det|der|die|das|und)$/.test(w)).map(w => w.slice(0, 5)), early = words(s).slice(0, 7).map(w => w.slice(0, 5));
          const nameHead = !sv && hs.split(/\s+/).length >= 2 && hs.split(/\s+/).every(w => /^\p{Lu}/u.test(w));   // "Truman Doctrine": a name, so "What was the Truman Doctrine?"
          if (nameHead) { askAs((c.pastText ? 'What was ' : "What's ") + (EVENT.test(' ' + hs) && !/^the\s/i.test(hs) ? 'the ' : '') + hs + '?', 'head'); said.push(s); since++; return; }
          const defines = !hw.length || hw.some(w => early.includes(w));
          askAs(/\?$/.test(opt.head) ? cap1(opt.head) : sp ? sp(keep(term)) : lastAsk === 'head' || !defines ? (sv ? L.andSubj(hs) : L.about(hs)) : sv ? (pl ? 'Vad är ' : 'Vad är ') + hs + '?' : (pl ? 'What are ' : "What's ") + hs + '?', 'head');
          said.push(s); since++; return;
        }
        // a paragraph about something said before ("Djurceller och växtceller…", then "Växtceller har dessutom…"): "Och växtceller då?"
        if (j === 0 && !opt.noAsk && opt.subjNew) {
          askAs(opt.subjNew, 'subj');
          const ex = (sc.explain || []).find(e => !e.topic && flat(opt.subjNew).includes(flat(e.term).trim().replace(/(?:es|s|na|er|ar)$/, '')));
          if (ex) { said.push(ex.text); sc.explain = sc.explain.filter(e => e !== ex); }
          // "Indicators change colour depending on the pH." right after "An indicator is a substance that changes colour…"
          if (!(ex && coveredBy(s, ex.text, 0.7))) said.push(s); since++; return;
        }
        if (j === 0 && !opt.noAsk && opt.subj) { askAs(L.andSubj(opt.subjSaid || keep(opt.subj)), 'subj'); said.push(s); since++; return; }
        // "The law of demand says…" then "The law of supply says…": "And the law of supply?"
        if (j > 0 && may && !opt.noAsk) { const a = subjOf(ss[j - 1]), b = subjOf(s); if (a && b && a !== b && wc(a) === wc(b) && a.split(' ').filter((w, i) => w === b.split(' ')[i]).length === wc(a) - 1) { askAs(heardOf(b) ? L.andSubj(keep(b)) : sv ? 'Och den andra då?' : 'And the other one?', 'subj'); said.push(s); since++; return; } }
        // a date at the start of a scene: "What happened in 1961?"
        const dt = j === 0 && !opt.noAsk && dateIn(s);
        if (dt && dt.index < 60 && /\d{3,4}/.test(dt.text)) {
          const full = /\d{1,2}(?:st|nd|rd|th)?\s+\p{L}+\s+\d{3,4}|\p{L}+\s+\d{1,2},?\s+\d{3,4}/u.test(dt.text), d = dt.text.replace(/^(?:the|in|on)\s+/i, '');
          if (!heardOf(d)) { askAs(sv ? (c.pastText ? 'Och vad hände sen?' : 'Vad händer sen?') : (c.pastText ? 'And then what happened?' : 'What happens next?'), 'then'); said.push(s); since++; return; }
          askedKeys.push(d); askAs(lastAsk === 'dated' ? L.andDated(d, full) : L.dated(d, full), 'dated'); said.push(s); since++; return;
        }
        said.push(s); since++;
      });
      // a long explanation with no question in it gets a short "Okay." in the middle
      if (!asked && said.length >= 2 && said.join(' ').split(/\s+/).length > 36) {
        let best = 1, bestD = 1e9, acc = 0; const total = said.join(' ').length;
        for (let i = 1; i < said.length; i++) { acc += said[i - 1].length + 1; const d = Math.abs(acc - total / 2); if (d < bestD) { bestD = d; best = i; } }
        const a = said.slice(0, best), b = said.slice(best); said = a; flush(); out.push({ who: 's', text: L.between[(opt.i || 0) % L.between.length] }); said = b;
      }
      flush();
      const tl = topicLines(sc);
      if (tl.length) {
        // the text's own first sentences, when they only say again what the explanation just said ("The Cold War lasted
        // from 1945 to 1991, the USA versus the USSR, never fought directly"), are left out
        const bag = new Set(cwOf(tl.map(l => l.text).join(' '))), at = out.length && out[0].who === 's' ? 1 : 0;
        for (let k = at; k < out.length && out[k].who === 't'; k++) {
          const ss = saidSentences(out[k].text); let cut = 0;
          while (cut < ss.length) { const b = cwOf(ss[cut]); if ((b.length >= 4 && b.filter(w => bag.has(w)).length >= b.length * 0.7) || (cut > 0 && LEANS.test(ss[cut]) && b.filter(w => bag.has(w)).length >= 1)) cut++; else break; }
          // a notes line that half repeats it keeps only its new part: "The Cold War lasted from 1945 to 1991, the USA versus
          // the USSR, never fought directly" after the explanation is "They never fought directly."
          if (cut < ss.length) {
            const b = cwOf(ss[cut]), cl = ss[cut].replace(/[.!?]+$/, '').split(/,\s+/);
            if (cl.length >= 2 && b.length >= 4 && b.filter(w => bag.has(w)).length >= b.length * 0.5) {
              const keepCl = cl.filter(x => { const cb = cwOf(x); return cb.length && cb.filter(w => bag.has(w)).length < cb.length * 0.6; });
              const PREP0 = c.sv ? /^(?:i|på|under|vid|för|med|av|till|från|efter|innan)\s/i : /^(?:in|on|at|during|for|with|by|to|from|after|before|of)\s/i;
              if (keepCl.length && keepCl.length < cl.length && cwOf(keepCl.join(' ')).length >= 2 && !PREP0.test(keepCl[0])) {
                let t2 = keepCl.join(', ');
                if ((c.sv ? /^(?:aldrig|inte|alltid|ofta|också|båda|mest|bara)\b/i : /^(?:never|not|always|often|also|both|mostly|mainly|only)\b/i).test(t2)) t2 = (c.sv ? 'De ' : 'They ') + t2;
                ss[cut] = t2.charAt(0).toUpperCase() + t2.slice(1) + '.';
              }
            }
          }
          if (!cut && ss.join(' ') === out[k].text) break;
          out[k].text = ss.slice(cut).join(' ');
          if (cut < ss.length) break;
        }
        for (let k = out.length - 1; k >= at; k--) if (!out[k].text) out.splice(k, 1);
        out.splice(at, 0, ...tl);
      }
      out.push(...explainLines(sc));
      // now and then a short "That makes sense." after an explanation or an example (never a random "Clever.")
      if (react && sinceReact >= 3 && out.length && out[out.length - 1].who === 't' && !SAD.test(sc.narration)) { out.push({ who: 's', text: L.react[(opt.i || 0) % L.react.length] }); sinceReact = 0; } else sinceReact++;
      return out;
    };

    // the things the text names in a list ("Militarism: …", "Prophase: …"), and its definitions, for the recap and the check
    const labels = [], cards = [];
    scenes.forEach(sc => {
      if (sc.type !== 'concept' && sc.type !== 'example') return;
      saidSentences(sc.narration).forEach(s => { const lb = label(s); if (lb && !P.skip.test(lb.lab) && !P.causes.test(lb.lab) && !P.effects.test(lb.lab) && !labels.some(x => x.toLowerCase() === lb.lab.toLowerCase())) labels.push(lb.lab); });
      ((sc.screen && sc.screen.terms) || []).forEach(t => { if (t && t.term && t.def && !cards.some(x => x.term === t.term)) cards.push(t); });
    });
    // the check: why something is so, or what happens if; else a definition that isn't the video's own title
    const inTitle = t => String(term).toLowerCase().includes(String(t).toLowerCase().replace(/s$/, ''));
    const okCards = cards.filter(t => (sv ? /^(?:en|ett|den|det)\s/i : /^(?:an?|the)\s/i).test(t.def) && t.term.split(' ').length <= 4);
    const goodCard = okCards.find(t => !inTitle(t.term)) || null, titleCard = okCards[0] || null;
    let check = checkOf(scenes.filter(x => x.type === 'concept' || x.type === 'example').flatMap(x => saidSentences(x.narration)), sv);
    const RECAP_LEAD = /^(?:quick recap|recap|to sum (?:it )?up|in short|in summary|snabb sammanfattning|sammanfattning|kort sagt|sammanfattningsvis)\s*[.:,!]?\s*/i;

    let prevHead = '', noAsk = false;
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i], n = sc.narration, lines = [];
      if (sc.type === 'hook') {
        // an AI writer's own opening: a question is Momo's, a statement Yuki's answer to hers
        const own = c.aiHook && String(n || '').trim();
        if (own && /\?$/.test(own) && !c.homework) lines.push({ who: 's', text: own }, { who: 't', text: L.hookT });
        else {
          lines.push({ who: 's', text: c.homework ? L.hwHook : L.hook() });
          // a whole-text video answers the opening question with the text itself, straight away
          if (c.homework) lines.push({ who: 't', text: L.hwHookT }); else if (own) lines.push(...splitLine(own, 220).map(text => ({ who: 't', text }))); else if (!c.whole) lines.push({ who: 't', text: L.hookT });
        }
        noAsk = true;                                  // and then Yuki goes on: Momo doesn't ask what she just asked
        prevHead = (sc.screen && sc.screen.big) || '';
      }
      else if (sc.type === 'stakes') { lines.push({ who: 's', text: L.stakes() }, ...splitLine(n, 220).map(text => ({ who: 't', text }))); }
      else if (sc.type === 'loop') { lines.push(...splitLine(n, 220).map(text => ({ who: 't', text })), { who: 's', text: L.loop }); }
      else if (sc.type === 'concept' || sc.type === 'example') {
        const head = sc.screen && sc.screen.title && !/[=^]/.test(sc.screen.title) && sc.screen.title.split(/\s+/).length <= 5 ? sc.screen.title : '';
        const hl = head.toLowerCase(), tl = String(term).toLowerCase(), fresh = c.whole && head && head !== prevHead;
        const newHead = fresh && !sc.screen.ownTitle && ((!(sc.screen.terms && sc.screen.terms.length) && hl !== tl) || hl.indexOf(tl) < 0) ? head : '';
        const subj = (sc.screen.ownTitle === 'place' || (sc.screen.ownTitle === 'subject' && (heardOf(head) || (head.split(/\s+/).length >= 2 && head.split(/\s+/).every(w => /^\p{Lu}/u.test(w)))))) && head !== prevHead && !noAsk ? head : '';
        const first0 = String(saidSentences(sc.narration)[0] || ''), headL = String(head || '').toLowerCase();
        const subjNew = !subj && !noAsk && sc.screen.ownTitle === 'subject' && head && head !== prevHead && !heardOf(head) && first0.toLowerCase().replace(/^(?:the|a|an|den|det|de)\s+/, '').startsWith(headL)
          ? (sv ? 'Vad är ' + keep(head) + '?' : (isAre(head) === 'are' ? 'What are ' : "What's ") + (/^the\s/i.test(first0) ? 'the ' + lcFirst(head) : keep(head)) + '?') : '';
        const theHead = h => !sv && c.text && new RegExp('\\bthe\\s+' + h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(c.text);
        const asText = h => { if (sv || !c.text) return h; const m = new RegExp('(?:^|[^\\p{L}])(' + h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![\\p{L}])', 'iu').exec(c.text.replace(/(^|[.!?]\s+)\p{Lu}/gu, x => x.toLowerCase())); return m ? m[1] : h; };
        lines.push(...talk(sc, { noAsk, i, subj, subjNew, subjSaid: subj && !sv && !(c.named && c.named(subj.split(' ')[0])) && /^\p{Ll}/u.test(lcFirst(subj)) && theHead(subj) ? 'the ' + lcFirst(subj) : '', head: newHead, headSaid: newHead && (c.named && c.named(newHead.split(' ')[0]) ? newHead : theHead(newHead) || (!sv && /^\p{L}+\s+of\s/iu.test(newHead)) ? 'the ' + lcFirst(asText(newHead)) : lcFirst(asText(newHead))) }));
        if (head) prevHead = head;
        noAsk = false;
      }
      else if (sc.type === 'predict') {
        // a guess only about what the next scene answers; otherwise there is no guess
        const nx = scenes.slice(i + 1).find(x => x.type === 'concept' || x.type === 'example');
        const k = nx && guesses < 2 && i > 1 ? kindOf(saidSentences(nx.narration)[0] || '') : null;
        const q = k && k.k === 'cond' ? L.guessIf(k.cond) : null;
        if (q) askedKeys.push(k.cond);                       // a guess asked earlier is not the closing check
        if (q) { lines.push({ who: 't', text: L.guess(q) }, { who: 's', text: L.guessS }); noAsk = true; guesses++; }
      }
      else if (sc.type === 'recap') {
        // the text's own structure ("So: militarism, alliances, imperialism and nationalism.") or its definitions, said by
        // Yuki when Momo asks; never a list of loose words, never a sentence just read out word for word
        let sum = c.recapWords ? '' : String(n || '').replace(RECAP_LEAD, '').trim();
        // the writer's recap in sentences (or an AI writer's); a list of loose words is no recap
        if (sum && (wc(sum) < 8 || !/[.!?]$/.test(sum))) sum = '';
        if (sum) { lines.push(...splitLine(L.sumS(cap1(sum)), 220).map(text => ({ who: 's', text })), { who: 't', text: L.sumOk }); sc.lines = lines; sc.narration = lines.map(l => l.text).join(' '); heard += flat(sc.narration); continue; }
        const phases = labels.length >= 3 && labels.every(x => PHASE.test(x)), plural = !sv && /^\S+s\s+of\s/i.test(term);
        if (labels.length >= 3) sum = (phases ? (sv ? 'Faserna är ' : 'The phases are ') : plural ? cap1(c.withA(term)) + ': ' : (sv ? 'Så: ' : 'So: ')) + L.list(labels.slice(0, 6).map(x => keep(x))) + '.';
        else if (cards.length) sum = cards.slice(0, 2).map(t => cap1(sv ? t.term + ' är ' + t.def : c.withA(lcFirst(t.term)) === lcFirst(t.term) ? t.term + ' ' + isAre(t.term) + ' ' + t.def : cap1(c.withA(keep(t.term))) + ' ' + isAre(t.term) + ' ' + t.def) + '.').join(' ');
        if (sum) lines.push({ who: 's', text: L.sumQ }, ...splitLine(L.sumT(sum), 220).map(text => ({ who: 't', text })));
      }
      else if (sc.type === 'question') {
        // a question Momo answers, and Yuki says it's right; or simply the end and the quiz
        const defSaid = d => d.replace(/\s*\([^)]*\)/g, '').replace(/[.!?]+$/, '');
        const recapSaid = flat(scenes.filter(x => x.type === 'recap').map(x => x.narration).join(' '));
        const fresh = cd => cd && !recapSaid.includes(flat(defSaid(cd.def)).trim());
        const card2 = (c.cards || []).concat(okCards).find(t => !inTitle(t.term) && fresh(t) && /^(?:an?|the|en|ett|den|det|de)\s|^\p{Ll}/u.test(t.def));
        const phasesNow = labels.length >= 3 && PHASE.test(labels[0]);
        let card = null;
        const askedF = askedKeys.map(x => flat(x).trim()).filter(x => x.length > 3), was = x => !!x && askedF.includes(flat(x).trim());
        const aiWhy = !!(c.aiHook && /\b(?:why|varför)\b/i.test(String(n || '')));
        const inRecap = x => !!x && flat(x).trim().length > 12 && recapSaid.includes(flat(x).trim());
        if (check && !aiWhy) { if (check.ifq && (was(check.ifq.cond) || inRecap(check.ifq.rest))) delete check.ifq; if (check.why && inRecap(check.why.b)) delete check.why; if (check.why && was(check.why.a)) delete check.why; if (check.when && (was(check.when.d) || String(c.text || '').split(check.when.d).length > 2)) delete check.when; if (!Object.keys(check).length) check = null; }
        const listSaid = labels.length >= 3 && labels.every(l => recapSaid.includes(flat(l).trim()));
        const afterList = labSceneIdx.length ? scenes.slice(labSceneIdx[labSceneIdx.length - 1] + 1, i).filter(x => x.type === 'concept' || x.type === 'example').length : 0;
        let phaseQ = null;
        if (!sv && labels.length >= 3 && PHASE.test(labels[0])) {
          const descs = phaseDescs;
          for (const d of descs.slice(Math.floor(descs.length / 2)).concat(descs)) {
            const m = /^(?:the\s+)?([a-z][a-z\s]{2,40}?)\s+(are|is)\s+(\w+ed\b[^,;]*)$/i.exec(d.rest);
            if (m) { phaseQ = { q: 'Quick check, ' + N.s + ': in which phase ' + m[2] + ' the ' + m[1] + ' ' + m[3] + '?', a: cap1(String(d.lab).toLowerCase()) + '!' }; break; }
          }
        }
        // an AI writer that ends on a why-question gets that kind of check, when the text answers one
        const wantWhy = !!(c.aiHook && /\b(?:why|varför)\b/i.test(String(n || '')) && check && check.why);
        if (wantWhy) check = { why: check.why };
        else if (check && check.sup) { /* the most important… */ }
        else if (card2) { card = card2; check = null; }
        else if (phasesNow) check = null;
        else if (check && check.why && check.ifq && wc(check.why.a) <= 4) check = { ifq: check.ifq };
        if (!check && !card && !phasesNow) card = goodCard || (labels.length >= 3 ? null : titleCard);
        if (check && check.sup) check = { sup: check.sup };
        else if (check && check.ifq && (!check.why || wc(check.why.a) <= 4)) check = { ifq: check.ifq };
        if (sc.screen && check && (check.why || check.ifq || check.sup)) sc.screen.big = check.sup ? shortPhrase(cap1(check.sup.y), 38) + '?' : check.ifq ? shortPhrase((sv ? 'Om ' : 'What if ') + check.ifq.cond, 38) + '?' : shortPhrase(cap1(check.why.a), 30) + (sv ? '. Varför?' : '. Why?');
        if (check && check.sup) lines.push({ who: 't', text: L.checkSup(check.sup.v, check.sup.y) }, { who: 's', text: cap1(check.sup.x) + '!' }, { who: 't', text: L.checkT });
        else if (check && check.why) lines.push({ who: 't', text: L.checkWhy(keep(check.why.a)) }, { who: 's', text: L.checkWhyS(keep(check.why.b)) }, { who: 't', text: L.checkT });
        else if (check && check.sup) lines.push({ who: 't', text: L.checkSup(check.sup.v, check.sup.y) }, { who: 's', text: cap1(check.sup.x) + '!' }, { who: 't', text: L.checkT });
        else if (check && check.ifq) lines.push({ who: 't', text: L.checkIf(keep(check.ifq.cond)) }, { who: 's', text: L.checkIfS(sv ? check.ifq.rest : keep(check.ifq.rest)) }, { who: 't', text: L.checkT });
        else if (check && check.when) { if (sc.screen) sc.screen.big = shortPhrase(cap1(L.dated(check.when.d, check.when.full)), 38) + '?'; lines.push({ who: 't', text: L.checkWhen(check.when.d, check.when.full) }, { who: 's', text: cap1(check.when.a) + '!' }, { who: 't', text: L.checkT }); }
        else if (card) {
          if (sc.screen) { const bq = cap1(sv ? 'Vad kallas ' + defSaid(card.def) : 'What do we call ' + defSaid(card.def)) + '?'; sc.screen.big = bq.length <= 40 ? bq : sv ? 'Snabbkoll!' : 'Quick check!'; }
          const art = !sv && c.text && new RegExp('\\b(an?|the)\\s+' + card.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+(?:is|are|means)\\b', 'i').exec(c.text);
          lines.push({ who: 't', text: L.checkQ(defSaid(card.def)) }, { who: 's', text: cap1(art ? art[1].toLowerCase() + ' ' + keep(card.term) : sv ? card.term : c.withA(keep(card.term))) + '!' }, { who: 't', text: L.checkT });
        }
        else if (phaseQ) { if (sc.screen) sc.screen.big = 'Quick check!'; lines.push({ who: 't', text: phaseQ.q }, { who: 's', text: phaseQ.a }, { who: 't', text: L.checkT }); }
        else if (!listSaid && !PHASE.test(labels[0] || '') && afterList < 2 && labels.length >= 3 && term && !who(term) && (PHASE.test(labels[0]) || /^\S+s\s+of\s/i.test(term) || sv)) lines.push({ who: 't', text: L.checkList(sv ? (PHASE.test(labels[0]) ? 'faserna i ' + term : term) : PHASE.test(labels[0]) ? 'the phases of ' + term : c.withA(term)) }, { who: 's', text: cap1(L.list(labels.slice(0, 6).map(x => keep(x)))) + '!' }, { who: 't', text: L.checkT });
        else { if (sc.screen) sc.screen.big = sv ? 'Dags för quiz!' : 'Quiz time!'; lines.push({ who: 't', text: L.closeT }, { who: 's', text: L.closeS }); }
      }
      else lines.push(...splitLine(n, 220).map(text => ({ who: 't', text })));
      if (!sv) lines.forEach(l => { if (l.who === 't' && /“/.test(l.text)) l.text = l.text
        .replace(/(^|[.!?]\s+)(Sure,\s+)?“([^”]{3,90}?)[.,]?”\s+(suggests|makes|shows|creates|gives|means|sounds|feels)\b/g, (m, p0, sure, q, v) => p0 + (sure ? 'Sure. ' : '') + 'Take “' + cap1(q) + '.” That ' + v)
        .replace(/(^|[.!?]\s+)In\s+“([^”]{3,90}?)[.,]?”,\s+/g, (m, p0, q) => p0 + 'Take “' + cap1(q) + '.” There, '); });
      // two laws in one breath ("The law of demand says… The law of supply says…"): Momo asks for the second one
      const LAWQ = sv ? /^((?:Lagen|Principen|Regeln) om [^,.]{2,40}?) (?:säger|innebär|betyder)\b/ : /^The ((?:(?:first|second|third) )?(?:law|rule|principle) of [^,.]{2,40}?) (?:says|states|means)\b/;
      for (let li = 0; li < lines.length; li++) {
        if (lines[li].who !== 't' || !lines[li - 1] || lines[li - 1].who !== 's') continue;
        const ss = saidSentences(lines[li].text);
        const at = ss.findIndex((x, i) => i > 0 && LAWQ.test(x) && LAWQ.test(ss[i - 1]) && LAWQ.exec(x)[1].toLowerCase() !== LAWQ.exec(ss[i - 1])[1].toLowerCase());
        if (at > 0) { const nm = LAWQ.exec(ss[at])[1]; lines.splice(li, 1, { who: 't', text: ss.slice(0, at).join(' ') }, { who: 's', text: sv ? 'Och ' + nm.charAt(0).toLowerCase() + nm.slice(1) + '?' : 'And the ' + nm + '?' }, { who: 't', text: ss.slice(at).join(' ') }); li += 2; }
      }
      // advice for the exam, said out of the blue after a long run of Yuki ("A good answer does not just spot techniques…"):
      // Momo asks for it
      const TIP = sv ? /^(?:Ett bra svar|På provet|Kom ihåg|Glöm inte|Tänk på att|Tips:)/ : /^(?:A good answer|In the exam|In an exam|Remember|Don't forget|Make sure|Tip:)/;
      if ((sc.type === 'concept' || sc.type === 'example') && lines.length && lines[0].who === 't' && TIP.test(lines[0].text) && !askedTip) { lines.unshift({ who: 's', text: sv ? 'Något tips inför provet?' : 'Any tips for the exam?' }); askedTip = true; }
      sc.lines = lines.filter(l => l.text);
      sc.narration = sc.lines.map(l => l.text).join(' ');
      heard += flat(sc.narration);
    }
    // a guess or a recap that found nothing to say is left out
    for (let i = scenes.length - 1; i >= 0; i--) if (!scenes[i].lines.length) scenes.splice(i, 1);
  }

  /* ---------- notes ----------
     Notes ("PHOTOSYNTHESIS - notes", "- word eq: …", "conc.") are read as sentences: the title without "notes", every
     bullet a sentence of its own, the usual abbreviations in full, "=" between words as "means", "in/out" as "in and
     out", a bullet that starts with a verb about the topic ("happens in chloroplasts": "Photosynthesis happens…"), a
     bracket that starts with a verb as "which…" ("(contain chlorophyll = green pigment)"), "(light needed)" as "Light is
     needed.", and "(storage)" in a "used for" list as "for storage". Ordinary text is left exactly as it is. */
  const ABBR_EN = [[/\bWW\s?(?:2|II)\b/g, 'the Second World War'], [/\bWW\s?(?:1|I)\b/g, 'the First World War'], [/\bword eq\b\.?/gi, 'word equation'], [/\bsymbol eq\b\.?/gi, 'symbol equation'], [/\beqn?s?\b\.?(?=\s|:|$)/gi, 'equation'], [/\bconc\b\.?/gi, 'concentration'],
    [/\btemp\b\.?/gi, 'temperature'], [/\be\.g\.?(?=\s|,|$)/gi, 'for example'], [/\bi\.e\.?(?=\s|,|$)/gi, 'that is'], [/\bw\/o\b/gi, 'without'], [/\bw\/(?=\s)/gi, 'with'],
    [/\bapprox\b\.?/gi, 'about'], [/\besp\b\.?/gi, 'especially'], [/\bb\/c\b/gi, 'because'], [/\bvs\b\.?/gi, 'versus'], [/\s&\s/g, ' and ']];
  const ABBR_SV = [[/\bt\.\s?ex\.?(?=\s|,|$)/gi, 'till exempel'], [/\bbl\.\s?a\.?(?=\s|,|$)/gi, 'bland annat'], [/\bdvs\b\.?/gi, 'det vill säga'], [/\bca\b\.?(?=\s\d)/gi, 'cirka'],
    [/\bkonc\b\.?/gi, 'koncentration'], [/\btemp\b\.?/gi, 'temperatur'], [/\bekv\b\.?/gi, 'ekvation'], [/\bpga\b\.?/gi, 'på grund av'], [/\bmha\b\.?/gi, 'med hjälp av'],
    [/\bosv\b\.?/gi, 'och så vidare'], [/\bjmf\b\.?/gi, 'jämför'], [/\s&\s/g, ' och ']];
  const NOTE_VERB = /^(?:happens|occurs|takes place|is|are|has|have|needs|uses|produces|makes|requires|converts|releases|contains|involves|depends|ended|began|started|lasted|happened|took place|was|were|sker|äger rum|är|har|behöver|använder|producerar|bildar|kräver|omvandlar|frigör|innehåller|beror)\b/i;
  const PAREN_VERB = /^(?:contain|contains|is|are|has|have|make|makes|produce|produces|store|stores|carry|carries|let|lets|allow|allows|absorb|absorbs|innehåller|är|har|gör|bildar|lagrar|transporterar|släpper|tar upp)\b/i;
  const UNIT_WORD = /^(?:km|cm|mm|dm|nm|kg|mg|mol|kj|kw|kwh|hz|khz|ms|min|dm3|cm3)$/i;
  /* ---------- a web page pasted whole ----------
     A page copied from a browser (Wikipedia above all) brings its menus, contents list, reference numbers,
     pronunciation guides and picture captions with it, and its formulas can come apart one symbol per line. The app
     cleans a pasted page as it is pasted, from the page's own markup (cleanHtml), and every writer gets its text
     through cleanPaste, which also cleans a page that arrived as plain text. Ordinary homework is left as it is. */
  const WIKI_FROM = /^\s*(?:From Wikipedia, the free encyclopedia|Från Wikipedia, den fria encyklopedin|Aus Wikipedia, der freien Enzyklopädie)\s*$/i;
  const WIKI_UI = /^\s*(?:Article|Talk|Read|Edit|Edit source|View source|View history|Tools|Actions|General|Appearance(?: hide| show)?|hide|show|Text|Small|Standard|Large|Width|Wide|Colou?r(?: \(beta\))?|Automatic|Light|Dark|Beta|Move to sidebar|Add languages|Edit links|Contents(?: hide| show)?|\(Top\)|Toggle the table of contents|Artikel|Diskussion|Läs|Redigera|Redigera wikitext|Visa historik|Verktyg|Utseende(?: dölj| visa)?|Liten|Stor|Bredd|Bred|Färg|Automatisk|Ljus|Mörk|Innehåll(?: dölj| visa)?|\(Början\)|Lesen|Bearbeiten|Quelltext bearbeiten|Versionsgeschichte|Werkzeuge|Inhaltsverzeichnis|Aussehen|\d+ (?:languages?|språk|Sprachen))\s*$/i;
  const UI_WORDS = /^(?:View history|Edit source|View source|Add languages|Edit links|Move to sidebar|Create account|Log in|Jump to content|Search Wikipedia|Wikipedia The Free Encyclopedia|Visa historik|Redigera wikitext|Skapa konto|Logga in|Hoppa till innehållet|Sök på Wikipedia|Quelltext bearbeiten|Versionsgeschichte|Benutzerkonto erstellen|Anmelden|Zum Inhalt springen|Color \(beta\)|\(Top\)|\(Början\)|\d+ (?:languages?|språk|Sprachen)|Article|Talk|Read|Edit|Tools|Actions|General|Appearance|hide|show|Text|Small|Standard|Large|Width|Wide|Colou?r|Automatic|Light|Dark|Beta|Contents|Donate|Search|Artikel|Diskussion|Läs|Redigera|Verktyg|Utseende|dölj|visa|Liten|Stor|Bredd|Bred|Färg|Automatisk|Ljus|Mörk|Innehåll|Sök|Lesen|Bearbeiten|Werkzeuge|Aussehen|Inhaltsverzeichnis|Spenden|Suche)(?=\s|$)\s*/i;
  const uiLine = l => { let t = String(l).trim(), n = 0; if (!t || t.length > 90) return false; while (t) { const m = UI_WORDS.exec(t); if (!m) return false; t = t.slice(m[0].length); n++; } return n > 0; };
  const WIKI_END = /^\s*(?:See also|References|Notes|Notes and references|Footnotes|Citations|Sources|Bibliography|Works cited|Further reading|External links|Se även|Referenser|Noter|Källor|Externa länkar|Vidare läsning|Litteratur|Siehe auch|Einzelnachweise|Anmerkungen|Weblinks|Literatur|Quellen)\s*(?:\[[^\]]*\])?\s*$/i;
  const WIKI_TAIL = /^\s*(?:Retrieved from\b|Hämtad från\b|Abgerufen von\b|Categories?:|Kategori(?:er)?:|Kategorien?:|Hidden categories|This page was last edited|Sidan redigerades senast|Diese Seite wurde zuletzt)/i;
  const WIKI_DROP = /^\s*(?:Main articles?:|See also:|Further information:|For other uses|This article is about|Not to be confused with|"[^"]+" redirects here|Huvudartikel:|Huvudartiklar:|Se även:|Se också:|Hauptartikel:|Siehe auch:|Jump to (?:navigation|search|content)|Skip to content)/i;
  const IPA_PAREN = /\s*\((?=[^()]*\/[^/()]*[ˈˌəɛɪʊʌɔæŋθðʃʒːɑɒɜɐçχɹɾʔ][^/()]*\/)[^()]*\)/g;
  const CITE_WIKI = /\[(?:\d{1,3}|[a-z]|[ivx]{1,4}|(?:note|nb|n|lower-alpha|upper-alpha)\s?\d{1,3}|[^[\]\n]{0,40}?(?:needed|behövs|fehlen|discuss|verification|whom|when\?|who\?|why\?|vague|dubious|clarify|clarification|förtydliga|better source|original research)[^[\]\n]{0,12})\](?:\s?:\s?\d+(?:\s?[–-]\s?\d+)?)?/g;
  const CITE_TIGHT = /([\p{L}\p{N}.,;:)”"’%])\[\d{1,3}\](?:\s?:\s?\d+(?:[–-]\d+)?)?/gu;
  const COLON_FORMULA = /\b(?:is|are|formula|equation|är|blir|formel|formeln|ekvation|ist|lautet|Formel)\s*:\s*$/i;
  const MTOK = /^(?:[A-Za-zα-ωΑ-Ω]{1,3}|\d+(?:[.,]\d+)?|[=+\-−±×·÷*/()[\]√^<>≤≥≈→⇌,])$/;
  const SUP_CH = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '−': '⁻', 'n': 'ⁿ' };
  const SUB_CH = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
  const ELEM_OK = f => { const el = String(f).match(/[A-Z][a-z]?/g) || []; return el.length > 0 && el.every(e => /^(?:H|He|Li|Be|B|C|N|O|F|Ne|Na|Mg|Al|Si|P|S|Cl|Ar|K|Ca|Mn|Fe|Co|Ni|Cu|Zn|Br|I|Ag|Au|Hg|Pb|Sn|Ba|Sr|Cr|Xe)$/.test(e)); };
  const supOf = t => [...t].every(c => SUP_CH[c]) && t.length <= 3 ? [...t].map(c => SUP_CH[c]).join('') : '';
  const subOf = t => /^\d{1,3}$/.test(t) ? [...t].map(c => SUB_CH[c]).join('') : '';

  /** does pasted text (or the page markup that came with it) look like a whole web page rather than homework? */
  function looksLikeWebPage(html, plain) {
    if (html && /mw-parser-output|mw-heading|mw-headline|mwe-math|mw-editsection|class="?reference|vector-body|wikipedia\.org\/wiki/i.test(html)) return true;
    const t = String(plain || '');
    if (t.split('\n').some(l => WIKI_FROM.test(l))) return true;
    if (/^\s*Contents(?: hide| show)?\s*$/m.test(t) && /^\s*Appearance(?: hide| show)?\s*$/m.test(t)) return true;
    if (/\]\(https?:\/\/[a-z]{2,3}\.(?:m\.)?wikipedia\.org\//.test(t)) return true;
    return (t.match(/[\p{L}.,;:)]\[\d{1,3}\]/gu) || []).length >= 3;
  }

  /* a formula that came apart one symbol per line, put back together. Only what the symbols settle is kept: a
     sum over a number ("V + M − C + A" then "2") is a fraction, and "3" then "x" is 3x. Anything else that could be read
     two ways (a power, a fraction or a product) is left out rather than guessed. */
  function joinMath(toks) {
    const REL = /^[=<>≤≥≈→⇌]$/, OPS = /^[+\-−±×·÷*/]$/, num = t => /^\d+(?:[.,]\d+)?$/.test(t), word = t => /^[A-Za-zα-ωΑ-Ω]{1,3}$/.test(t);
    const segs = [[]]; toks.forEach(t => { if (REL.test(t)) segs.push(t, []); else segs[segs.length - 1].push(t); });
    let unsure = false;
    const part = seg => {
      if (!Array.isArray(seg)) return ' ' + seg + ' ';
      if (!seg.length) { unsure = true; return ''; }
      const sum = seg.some((t, k) => k > 0 && /^[+\-−]$/.test(t)), opd = t => num(t) || word(t);
      let s = '', frac = false;
      seg.forEach((t, k) => {
        const p = seg[k - 1];
        if (k === 0) { s = t === '-' ? '−' : t; return; }
        if (p === ')' && opd(t)) { unsure = true; return; }
        if (opd(p) && opd(t)) {
          if (num(p) && word(t)) { s += t; return; }                                           // 3x
          if (seg === segs[0] && /^[A-Z]$/.test(t) && /^[A-Z]+$/.test(s)) { s += t; return; }        // "S" "N" = … is SN
          if (num(t) && k === seg.length - 1 && sum && !frac) { s = '(' + s + ')/' + t; frac = true; return; }   // (V + M − C + A)/2
          unsure = true; return;
        }
        if (t === ',') { s += ','; return; }
        if (OPS.test(t)) { s += (/^[-−]$/.test(t) && (p === '(' || OPS.test(p)) ? ' −' : ' ' + (t === '-' ? '−' : t)); return; }
        s += (/^[(\[]$/.test(p) || /^[)\]]$/.test(t) ? '' : ' ') + t;
      });
      return s;
    };
    const out = segs.map(part).join('').replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/([−-]) (?=[\p{L}\p{N}(])/gu, (m, a, i, str) => /[=(]\s*$|^\s*$/.test(str.slice(0, i)) ? '−' : m).trim();
    return unsure || !/[=<>≤≥≈→⇌]/.test(out) || segs.length < 3 ? '' : out;
  }

  /** plain or pasted-as-Markdown text of a web page -> the article's own text; ordinary homework comes back as it was */
  function cleanPaste(text) {
    let t = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ').replace(/[\u00ad\u200b\u200c\u200d\u2060\ufeff]/g, '');
    const wiki = looksLikeWebPage('', t);
    // Markdown links and pictures (a page pasted into an editor that keeps links): just the words
    const URL_IN = '\\((?:https?:|\\/|#)[^()\\s]*(?:\\([^()\\s]*\\)[^()\\s]*)*\\)';
    t = t.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '').replace(new RegExp('\\[(\\[[^\\]\\n]{1,40}\\])\\]' + URL_IN, 'g'), '$1').replace(new RegExp('\\[\\]' + URL_IN, 'g'), '');
    for (let k = 0; k < 3; k++) t = t.replace(/\[([^[\]\n]*)\]\((?:https?:|\/|#)[^()\s]*(?:\([^()\s]*\)[^()\s]*)*\)/g, '$1');
    if (!wiki) {
      if ((t.match(CITE_TIGHT) || []).length >= 2) t = t.replace(CITE_TIGHT, '$1');
      return t;
    }
    let lines = t.split('\n');
    // the page's top: its menus and contents list. The title is the line above the page's tabs
    const from = lines.findIndex(l => WIKI_FROM.test(l));
    let title = '';
    if (from >= 0) {
      for (let k = from - 1; k >= 0; k--) {
        const l = lines[k].trim();
        if (!l || WIKI_UI.test(l) || uiLine(l)) continue;
        if (l.length <= 120) title = l;
        break;
      }
      lines = lines.slice(from + 1);
      const tail = lines.findIndex(l => WIKI_TAIL.test(l));
      if (tail >= 0) lines = lines.slice(0, tail);
      // pictures' captions, notes about other pages and an infobox come before the article's first paragraph
      const words = (title.match(/[\p{L}\p{N}]{4,}/gu) || []).map(w => w.toLowerCase());
      let lead = lines.slice(0, 60).findIndex(l => l.trim().length >= 60 && words.some(w => l.toLowerCase().includes(w)));
      if (lead < 0) lead = lines.slice(0, 60).findIndex(l => l.trim().length >= 300);
      if (lead > 0) lines = lines.slice(lead);
    } else {
      // only part of the page: a contents list at its top still goes
      const c = lines.findIndex(l => /^\s*Contents(?: hide| show)?\s*$/i.test(l));
      if (c >= 0 && c < 5) { let k = c + 1; while (k < lines.length && lines[k].trim().length < 60 && !/[.!?]$/.test(lines[k].trim())) k++; lines = lines.slice(0, c).concat(lines.slice(k)); }
    }
    // the page's end: see also, references, links, categories
    const end = lines.findIndex((l, k) => k > 0 && (WIKI_END.test(l) || WIKI_TAIL.test(l)));
    if (end > 0) lines = lines.slice(0, end);
    const ui = lines.map(l => !!l.trim() && (WIKI_UI.test(l.trim()) || uiLine(l)));
    const inMenu = k => { let a = k, b = k; while (a > 0 && (ui[a - 1] || !lines[a - 1].trim())) a--; while (b + 1 < lines.length && (ui[b + 1] || !lines[b + 1].trim())) b++; return ui.slice(a, b + 1).filter(Boolean).length >= 3; };
    lines = lines.filter((l, k) => { const tl = l.trim(), nx = lines[k + 1], pv = k > 0 ? lines[k - 1].trim() : ''; return !(tl && tl.length <= 100 && /[.!?]$/.test(tl) && nx && nx.trim().length >= 200 && (!pv || pv.length <= 60 && !/[.!?:]$/.test(pv))); });
    ui.length = 0; lines.forEach(l => ui.push(!!l.trim() && (WIKI_UI.test(l.trim()) || uiLine(l))));
    lines = lines.filter((l, k) => !l.trim() || !(WIKI_DROP.test(l) || /^\s*(?:where|där|wobei)\s*:\s*$/i.test(l) || ui[k] && inMenu(k)))
      .map(l => l.replace(/\s*\[(?:edit|redigera(?: \| redigera wikitext)?|Bearbeiten(?: \| Quelltext bearbeiten)?)\]\s*$/i, ''));
    lines = lines.filter(l => !/^\s*\[(?:edit|redigera|bearbeiten)[^\]]*\]\s*$/i.test(l) && !/\t/.test(l))
      .map(l => l.replace(/\{\\(?:displaystyle|textstyle)\b/g, '\u0000').replace(/\u0000((?:[^{}\u0000]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)\}/g, (m, x) => texToText('{\\displaystyle ' + x + '}')).replace(/\u0000/g, '{\\displaystyle'));
    // a formula that came apart one symbol per line
    const out = [];
    for (let k = 0; k < lines.length; k++) {
      const one = lines[k].trim();
      if (MTOK.test(one)) {
        let j = k; const toks = [];
        while (j < lines.length && MTOK.test(lines[j].trim())) toks.push(lines[j++].trim());
        const inl = out.length && /[(\[]\s*$/.test(out[out.length - 1]) && j < lines.length && /^\s*[)\]]/.test(lines[j]);   // "(" V = 8 ")."
        if (toks.length >= (inl ? 3 : 4) && toks.some(x => /^[=<>≤≥≈→⇌]$/.test(x))) {
          let f = joinMath(toks);
          if (f && j < lines.length && /^\s+\p{Ll}/u.test(lines[j]) && lines[j].trim().split(/\s+/).length <= 4) f += ' ' + lines[j++].trim();   // "= 6" then " electron pairs"
          else if (!f && j < lines.length && /^\s+\p{Ll}/u.test(lines[j]) && lines[j].trim().split(/\s+/).length <= 4) j++;
          const prevLine = out.length ? out[out.length - 1] : '';
          if (f && prevLine.trim() && !/[.!?:]\s*$/.test(prevLine) && j < lines.length && /^\s*[).,;:!?]/.test(lines[j])) {
            out[out.length - 1] = prevLine.replace(/\s+$/, '') + (/[(\[]$/.test(prevLine.trim()) ? '' : ' ') + f + lines[j].trim();
            k = j; continue;
          }
          if (f) {
            let b = out.length - 1; while (b >= 0 && !out[b].trim()) b--;
            if (b >= 0 && COLON_FORMULA.test(out[b])) { out.length = b + 1; out[b] = out[b].replace(/\s*:\s*$/, ' ') + f + '.'; } else out.push(f);
          } else if (out.length && (() => { let b = out.length - 1; while (b > 0 && !out[b].trim()) b--; out.length = b + 1; return /(?:^|[.!?]\s+)[^.!?]{0,60}\b(?:formula|equation|formel|ekvation|Formel|Gleichung)\b[^.!?]{0,20}:\s*$/i.test(out[b].trim()); })()) {
            const prev = out.pop(), cut = prev.replace(/(^|[.!?]\s+)[^.!?]*:\s*$/, '$1').trim();      // "… The formula is:" without its formula
            if (cut) out.push(cut);
          }
          k = j - 1; continue;
        }
      }
      // "CO²⁻" then "3, all three …": a chemical formula's subscript that fell onto the next line
      if (/[A-Z][a-z]?[²³⁺⁻]+$/.test(one) && k + 1 < lines.length && /^\d{1,2}(?=[,.;:\s])/.test(lines[k + 1].trim())) {
        const n = lines[k + 1].trim().match(/^\d{1,2}/)[0];
        out.push(lines[k].replace(/([²³⁺⁻]+)\s*$/, subOf(n) + '$1') + lines[k + 1].trim().slice(n.length)); k++; continue;
      }
      out.push(lines[k]);
    }
    // "The formula is:" and the formula under it are one sentence
    for (let k = 0; k < out.length; k++) {
      if (!COLON_FORMULA.test(out[k])) continue;
      let j = k + 1; while (j < out.length && !out[j].trim()) j++;
      const f = j < out.length ? out[j].trim() : '';
      if (f && /[=<>≤≥≈→]/.test(f) && f.length <= 160 && !/[.!?]$/.test(f) && !/:\s*$/.test(f)) { out[k] = out[k].replace(/\s*:\s*$/, ' ') + f + '.'; out.splice(k + 1, j - k); }
    }
    // a charge printed before its subscript ("CO2−3", a stacked CO₃²⁻): put back in order
    for (let k = 0; k < out.length; k++) out[k] = out[k].replace(/\b((?:[A-Z][a-z]?\d*)*[A-Z][a-z]?)(\d?)([+−])(\d)(?=[,.;:\s)]|$)/g, (m, f, n, sg, d) => ELEM_OK(f) ? f + subOf(d) + (supOf(n) || '') + (sg === '+' ? '⁺' : '⁻') : m);
    while (out.length && (!out[out.length - 1].trim() || out[out.length - 1].trim().length <= 40 && !/[.!?:]$/.test(out[out.length - 1].trim()) && !/[=]/.test(out[out.length - 1]))) out.pop();
    t = out.join('\n');
    t = t.replace(/\s*,?\s*as (?:shown|seen|illustrated|depicted) (?:in|on) the (?:diagrams?|figures?|images?|pictures?|tables?|illustrations?)(?: (?:of|in) the (?:next|previous|following) section)?[^.;\n]*/gi, '')
      .replace(/\s*\((?:see|cf\.?|se)\s+(?:below|above|figure|fig\.|diagram|table|nedan|ovan|figur)[^)]*\)/gi, '')
      .replace(CITE_WIKI, '').replace(IPA_PAREN, '').replace(/\s*\((?:listen|lyssna|anhören|help·info)\)|\s*ⓘ/gi, '')
      .replace(/\(\s*(?:[,;:–-]\s*)*(?::\s*\d{1,4}(?:[–-]\d{1,4})?\s*)?(?:[,;]\s*)*\)/g, '').replace(/[ \t]+([.,;:!?])/g, '$1').replace(/[^\S\n]{2,}/g, ' ').replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n').trim();
    return title && !t.toLowerCase().startsWith(title.toLowerCase()) ? title + '\n\n' + t : t;
  }

  /* a TeX formula (as a page keeps it for its pictures of formulas) -> the plain form the writers read and say,
     like "SN = (V + M − C + A)/2" */
  const TEX_SYM = { alpha: 'α', beta: 'β', gamma: 'γ', Gamma: 'Γ', delta: 'δ', Delta: 'Δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', Theta: 'Θ', kappa: 'κ', lambda: 'λ', Lambda: 'Λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', Pi: 'Π', rho: 'ρ', sigma: 'σ', Sigma: 'Σ', tau: 'τ', phi: 'φ', varphi: 'φ', Phi: 'Φ', chi: 'χ', psi: 'ψ', Psi: 'Ψ', omega: 'ω', Omega: 'Ω',
    cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', sim: '~', propto: '∝', to: '→', rightarrow: '→', longrightarrow: '→', leftrightarrow: '↔', rightleftharpoons: '⇌', infty: '∞', circ: '°', degree: '°', partial: '∂', nabla: '∇', ldots: '…', cdots: '…', dots: '…', prime: '′', angle: '∠', perp: '⊥', parallel: '∥', in: '∈', sum: 'Σ', prod: 'Π', int: 'int',
    lim: 'lim', ln: 'ln', log: 'log', lg: 'lg', exp: 'exp', sin: 'sin', cos: 'cos', tan: 'tan', arcsin: 'arcsin', arccos: 'arccos', arctan: 'arctan', min: 'min', max: 'max', '%': '%', '{': '{', '}': '}', '_': '_', '&': '&', '#': '#', $: '$', '\\': '; ' };
  function texToText(tex) {
    let src = String(tex || '').trim();
    const w = /^\{\\(?:displaystyle|textstyle|scriptstyle)\b([\s\S]*)\}$/.exec(src);
    if (w) src = w[1];
    // "2a" under a fraction line is (2a): only a number, a letter or two, or a bracket stands alone
    const wrap = x => { x = x.trim(); return /^(?:\d+(?:\.\d+)?|\p{L}{1,3})[²³′₀-₉]*$/u.test(x) || /^\((?:[^()]|\([^()]*\))*\)$/.test(x) ? x : '(' + x + ')'; };
    function conv(s) {
      let i = 0, out = '';
      const cmd = () => { const m = /^\\([A-Za-z]+|.)/.exec(s.slice(i)) || ['\\', '']; i += m[0].length; return m[1]; };
      const arg = () => {
        while (s[i] === ' ') i++;
        if (s[i] === '{') { let d = 0, j = i; for (; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}' && --d === 0) break; } const inner = s.slice(i + 1, j); i = j + 1; return conv(inner); }
        if (s[i] === '\\') return conv('\\' + cmd());
        return s[i] === undefined ? '' : s[i++] === '-' ? '−' : s[i - 1];
      };
      while (i < s.length) {
        const c = s[i];
        if (c === '\\') {
          const n = cmd();
          if (/^[dt]?frac$/.test(n)) { const a = arg(), b = arg(); out += ' ' + wrap(a) + '/' + wrap(b) + ' '; continue; }
          if (n === 'sqrt') { let k = ''; if (s[i] === '[') { const j = s.indexOf(']', i); k = conv(s.slice(i + 1, j)); i = j + 1; } const a = arg().trim(); out += (k ? k : '') + '√' + (/^[\p{L}\p{N}.]+$/u.test(a) ? a : '(' + a + ')'); continue; }
          if (/^(?:text|mathrm|mathit|mathbf|mathsf|mathtt|textrm|textbf|textit|operatorname|boldsymbol|mbox|hbox|mathbb|mathcal|overline|bar|vec|hat|dot|ddot|tilde|underline|ce)$/.test(n)) { out += arg(); continue; }
          if (/^(?:left|right|[bB]igg?[lr]?)$/.test(n)) { while (s[i] === ' ') i++; let d = s[i] === '\\' ? cmd() : s[i++]; d = { lbrace: '{', rbrace: '}', langle: '⟨', rangle: '⟩', lvert: '|', rvert: '|', vert: '|', '{': '{', '}': '}' }[d] || d; out += d === '.' ? '' : d; continue; }
          if (n === 'begin' || n === 'end') { arg(); continue; }
          if (/^(?:displaystyle|textstyle|scriptstyle|limits|nolimits|quad|qquad|[,;:! ])$/.test(n)) { out += ' '; continue; }
          const v = TEX_SYM[n];
          out += v === undefined ? '' : /^[a-z]{2,}$/.test(v) ? ' ' + v + ' ' : v;
          continue;
        }
        if (c === '^' || c === '_') {
          i++; const a = arg().replace(/\s+/g, '');
          if (c === '^') out += a === '°' ? '°' : a === '′' ? '′' : supOf(a) || '^' + (a.length > 1 ? '(' + a + ')' : a);
          else out += subOf(a) || '_' + (a.length > 1 ? '(' + a + ')' : a);
          continue;
        }
        if (c === '{') { out += arg(); continue; }
        i++;
        if (c === '}') continue;
        out += c === '&' || c === '~' ? ' ' : c === '-' ? '−' : c;
      }
      return out;
    }
    return conv(src).replace(/\s+/g, ' ').replace(/\s+([₀-₉⁰-⁹⁺⁻ⁿ°′])/g, '$1')
      .replace(/\s*([=<>≤≥≈≠→⇌±∓])\s*/g, ' $1 ')
      .replace(/([\p{L}\p{N}²³⁰-⁹ⁿ)\]′°])\s*([+−])\s*(?=[\p{L}\p{N}(√√])/gu, '$1 $2 ')
      .replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s+([,.;])/g, '$1').trim();
  }

  /** the markup a browser puts on the clipboard with a copied page -> the article's text, formulas included (or null) */
  const HTML_SKIP_CLASS = /(?:^|\s)(?:mw-editsection|reference|noprint|mw-jump-link|navbox|vertical-navbox|sidebar|infobox|metadata|ambox|hatnote|toc|vector-(?:header|toc|page-toolbar|appearance|column-start|column-end|dropdown|menu|pinnable-header|main-menu|sticky-header|page-titlebar-toc|user-links|search-box|settings|limited-width-toggle|body-before-content|pinned-container|sitenotice-container|header-container|toc-landmark)[\w-]*|mw-portlet[\w-]*|catlinks|printfooter|mw-indicators|reflist|references|mw-references-wrap|thumb|tmulti|gallery|mw-empty-elt|IPA|rt-commentedText|ext-phonos|mw-cite-backlink|shortdescription|mw-authority-control|sistersitebox|portalbox|navigation-not-searchable|wikitable|mw-halign-right|mw-halign-left|mw-default-size|citation|mw-ui-icon|cdx-button)(?:\s|$)/;
  const HTML_SKIP_ID = /^(?:siteSub|contentSub2?|jump-to-nav|mw-navigation|mw-head|mw-panel|footer|toc|vector-toc|p-lang-btn|catlinks|mw-hidden-catlinks|siteNotice|mw-page-base|mw-head-base|coordinates|vector-page-titlebar-toc|p-search|mw-indicators)$/;
  const HTML_BLOCK = /^(?:P|DIV|H[1-6]|LI|UL|OL|DL|DT|DD|TR|TABLE|TBODY|BLOCKQUOTE|PRE|SECTION|ARTICLE|MAIN|BR|HR|CAPTION|CENTER)$/;
  function cleanHtml(html) {
    if (typeof DOMParser === 'undefined' || !html) return null;
    let doc;
    try { doc = new DOMParser().parseFromString(String(html), 'text/html'); } catch (e) { return null; }
    if (!doc || !doc.body) return null;
    const h1 = doc.querySelector('#firstHeading, h1.firstHeading, .mw-page-title-main');
    const title = h1 ? h1.textContent.replace(/\s+/g, ' ').trim() : '';
    const lines = []; let cur = '', stop = false;
    const flush = () => { const l = cur.replace(/[ \t]+/g, ' ').trim(); if (l) lines.push(l); cur = ''; };
    const latexOf = el => {
      const m = el.matches && el.matches('math') ? el : el.querySelector && el.querySelector('math');
      const a = m && (m.getAttribute('alttext') || ''), ann = el.querySelector && el.querySelector('annotation[encoding="application/x-tex"]'), img = el.matches && el.matches('img') ? el : el.querySelector && el.querySelector('img[alt]');
      return a || (ann && ann.textContent) || (img && img.getAttribute('alt')) || '';
    };
    const walk = node => {
      if (stop) return;
      if (node.nodeType === 3) { cur += node.nodeValue.replace(/\s+/g, ' '); return; }
      if (node.nodeType !== 1) return;
      const el = node, tag = el.tagName.toUpperCase(), cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '');
      if (/^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BUTTON|INPUT|SELECT|TEXTAREA|NAV|FOOTER|AUDIO|VIDEO|FIGURE|FIGCAPTION|LINK|META|TITLE|HEAD|SVG|IFRAME|OBJECT|FORM|LABEL)$/.test(tag)) return;
      if (HTML_SKIP_CLASS.test(cls) || (el.id && HTML_SKIP_ID.test(el.id)) || /pronunciation|respelling|International Phonetic|uttal/i.test(el.getAttribute('title') || '') || el.getAttribute('aria-hidden') === 'true' && !/mwe-math/.test(cls)) return;
      if (/(?:^|\s)mwe-math-element(?:\s|$)/.test(cls) || tag === 'MATH' || (tag === 'IMG' && /mwe-math-fallback/.test(cls))) {
        const tex = latexOf(el), block = /mwe-math-element-block/.test(cls) || el.getAttribute('display') === 'block' || !!(el.querySelector && el.querySelector('math[display="block"], img.mwe-math-fallback-image-display'));
        const f = tex ? texToText(tex) : el.textContent.replace(/\s+/g, ' ').trim();
        if (block) { flush(); cur = f; flush(); } else cur += f;
        return;
      }
      if (tag === 'IMG') return;
      if (/^H[1-6]$/.test(tag)) {
        const h = el.textContent.replace(/\s*\[[^\]]*\]\s*$/, '').replace(/\s+/g, ' ').trim();
        if (WIKI_END.test(h)) { stop = true; return; }
        if (tag === 'H1') { if (!title || h !== title) { flush(); cur = h; flush(); } return; }
      }
      if (tag === 'SUP' || tag === 'SUB' || /template-chem2-(?:sup|sub)/.test(cls)) {
        const x = el.textContent.replace(/\s+/g, '').replace(/-/g, '−'), sup = tag === 'SUP' || /chem2-sup/.test(cls);
        cur += sup ? supOf(x) || '^' + (x.length > 1 ? '(' + x + ')' : x) : subOf(x) || '_' + x;
        return;
      }
      if (/template-chem2-su(?:\s|$)/.test(cls) && el.children.length === 2) {
        const up = el.children[0].textContent.replace(/\s+/g, '').replace(/-/g, '−'), down = el.children[1].textContent.replace(/\s+/g, '');
        cur += (subOf(down) || '_' + down) + (supOf(up) || '^(' + up + ')');
        return;
      }
      const block = HTML_BLOCK.test(tag);
      if (block) flush();
      if (tag === 'LI') cur = '- ';
      for (const ch of el.childNodes) walk(ch);
      if (block) flush();
    };
    walk(doc.body);
    flush();
    const parts = [];
    lines.filter(l => !/^-\s*$/.test(l) && !/^(?:where|där|wobei)\s*:?$/i.test(l)).forEach(l => {
      const k = parts.length - 1;
      if (k >= 0 && COLON_FORMULA.test(parts[k]) && /[=<>≤≥≈→]/.test(l) && l.length <= 160 && !/[.!?]$/.test(l)) parts[k] = parts[k].replace(/\s*:\s*$/, ' ') + l + '.';
      else parts.push(l);
    });
    let t = parts.map((l, k) => (k === 0 ? '' : /^- /.test(l) && /^- /.test(parts[k - 1]) ? '\n' : '\n\n') + l).join('');
    t = cleanPaste((title ? title + '\n\n' : '') + t.replace(CITE_WIKI, '').replace(IPA_PAREN, '').replace(/\(\s*(?:[,;:–-]\s*)*(?::\s*\d{1,4}(?:[–-]\d{1,4})?\s*)?(?:[,;]\s*)*\)/g, '').replace(/[ \t]+([.,;:!?])/g, '$1'));
    return t.trim().length >= 40 ? t : null;
  }

  function tidyNotes(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n'), full = lines.filter(l => l.trim());
    if (!full.length) return text;
    const BUL = /^\s*(?:[-•*·▪–]|\d+[.)])\s+/;
    const bullets = full.filter(l => BUL.test(l)).length;
    const mark = (/^\s*(#{1,6})\s+/.exec(full[0]) || [])[1] || '';      // a heading marked "## " (the whole-text path) keeps its mark
    const t0 = full[0].trim().replace(/^#{1,6}\s+/, '');
    const nt = /^(.{2,60}?)\s*[-–—:(]?\s*(?:(?:revision|study|lecture|class|exam|summary)\s+)?(?:notes?|anteckningar|sammanfattning)\)?\s*$/i.exec(t0) || /^(?:notes?|anteckningar)\s*[-–—:]\s*(.{2,60})$/i.exec(t0);
    if (!nt && !(bullets >= 3 && bullets >= (full.length - 1) * 0.6)) return text;
    const sv = detect(text) === 'sv', AND = sv ? ' och ' : ' and ';
    let title = nt ? nt[1].trim() : (!BUL.test(full[0]) && t0.length <= 60 ? t0 : '');
    if (title && title === title.toUpperCase() && /\p{Lu}{3}/u.test(title)) title = wc(title) === 1 ? title.charAt(0) + title.slice(1).toLowerCase()   // PHOTOSYNTHESIS
      : title.split(/\s+/).map(w => w.length <= 3 && wc(title) > 1 && /\d/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()).join(' ');                // COLD WAR: Cold War
    const topic = title.replace(/[.:]+$/, '');
    const out = title ? [(mark ? mark + ' ' : '') + title, ''] : [];
    full.slice(title ? 1 : 0).forEach(raw => {
      let t = raw.replace(BUL, '').trim(); if (!t) return;
      (sv ? ABBR_SV : ABBR_EN).forEach(([re, w]) => { t = t.replace(re, w); });
      t = t.replace(/\b(\p{L}{2,6})\/(\p{L}{2,6})\b/gu, (m, a, b) => UNIT_WORD.test(a) || UNIT_WORD.test(b) ? m : a + ' ' + AND.trim() + ' ' + b);          // in/out
      t = t.replace(/\s*\((\p{L}[^()]{1,40}?)\s+(needed|required|behövs|krävs)\)\s*$/u, (m, x, v) => /^(?:needed|required)$/.test(v) ? ', and it needs ' + lcFirst(x) : ', och ' + lcFirst(x) + ' ' + v);   // (light needed)
      t = t.replace(/\s\(([^()]{2,60}\s(?:vs\.?|versus|mot)\s[^()]{2,40})\)/g, (m, x) => (sv ? ', alltså ' : ', meaning ') + x + ',');
      t = t.replace(/(\b\d{3,4})\s*\(([^()]{2,40}\b\w+ed\b[^()]{0,20})\)/g, (m, y, x) => y + (sv ? ', när ' : ', when ') + x);           // "ended 1991 (USSR collapsed)"
      t = t.replace(/\s\(([^()]{2,80})\)/g, (m, x) => PAREN_VERB.test(x) ? (sv ? ', som ' : ', which ') + x.replace(/\s*=\s*(?=\p{L})/u, sv ? ', ' : ', the ') + ',' : m);
      t = t.replace(/^(.{2,40}?)\s+(used (?:for|in|to)|används (?:till|för|i))\s*:?\s+(.+)$/i, (m, x, u, list) => {             // glucose used for: …
        const items = list.split(/,\s*/).map(it => it.replace(/^(.+?)\s*\(([^()]{2,30})\)$/, (mm, a, b) => (sv ? 'att bilda ' : 'to make ') + a + (sv ? ' för ' : ' for ') + b));
        return x + (sv ? ' ' : ' ' + IS_ARE(x) + ' ') + u + ' ' + (items.length > 1 ? items.slice(0, -1).join(', ') + AND + items[items.length - 1] : items[0]);
      });
      t = t.replace(/^(\p{L}[\p{L}\p{N} ]{1,40}?)\s*=\s*(\p{L}[\p{L} ]{1,80})$/u, (m, a, b) => wc(b) >= 4 && !/^\p{L}{1,2}$/u.test(a.trim()) ? a.trim() + ': ' + b : m);   // Truman Doctrine 1947 = USA will help …
      const ADJ = /^(?:broad|thin|thick|wide|narrow|long|short|big|small|large|high|low|many|few|moist|wet|dry|flat|hot|cold|warm|tall|deep|\w+(?:al|ous|ic|ive|able|ible|ful|less))$/i;
      t = t.replace(/(\p{L}[\p{L} ]{1,40}?)\s*=\s*(?=(\p{L}[\p{L} ]{1,40})(?:,|$))/gu, (m, a, b) => /^\p{L}{1,2}$/u.test(a.trim()) ? m : !sv && ADJ.test(a.trim()) ? a.trim() + ' for ' + (/s$/.test(b.trim().split(' ').pop()) || /^(?:a|an|the)\s/i.test(b) ? '' : /^[aeiou]/i.test(b) ? 'an ' : 'a ') : a.trim() + (sv ? ' innebär ' : ' means '));   // broad = big surface area
      if (!/\+/.test(t)) t = t.replace(/\s*(?:->|→)\s*(\p{L}+)/gu, (m, w) => (/^(?:stop|prevent|make|keep|help|get|allow|give|protect|avoid|reduce|increase|show|end|win|take|build|control|force|stoppa|hindra|göra|hålla|hjälpa|få|skydda|undvika|minska|öka|visa|vinna|ta|bygga|tvinga)$/i.test(w) ? (sv ? ' för att ' : ' to ') : (sv ? ' ledde till ' : ' led to ')) + w);
      t = t.replace(/\b(ended|began|started|built|founded|signed|died|born|slutade|började|byggdes|grundades|dog|föddes)\s+(\d{3,4})\b/gi, (m, v, y) => v + (sv ? ' år ' : ' in ') + y);
      if (topic && NOTE_VERB.test(t)) t = withAFor(sv)(topic).replace(/^the /, 'The ') + ' ' + t;
      // "Berlin Wall built in 1961 …": "The Berlin Wall was built in 1961 …"
      if (!sv) t = t.replace(/^((?:[A-Z][\w-]*\s+){0,3}[A-Z][\w-]*)\s+(built|founded|signed|created|formed|introduced|launched|invented|discovered|assassinated|elected|opened|closed|destroyed|torn down)\b/, (m, x, v) => (/^the\s/i.test(x) || !EVENT.test(' ' + x) ? '' : 'The ') + x + ' was ' + v);
      // "1945-1991, USA vs USSR, …" (a bullet that starts with years): the topic lasted from … to …
      if (topic) t = t.replace(/^(\d{3,4})\s*[-–]\s*(\d{3,4}),?\s+/, (m, a, b) => withAFor(sv)(topic).replace(/^the /, 'The ') + (sv ? ' pågick ' + a + '–' + b + ': ' : ' lasted from ' + a + ' to ' + b + ': '));                                                                  // happens in chloroplasts
      // "USSR put missiles in Cuba, 13 days, closest to nuclear war": how long it lasted and what made it stand out, as a sentence
      { const lb = /^([^:]{2,40}):\s+(.+)$/.exec(t), body = lb ? lb[2] : t, items = body.replace(/\.$/, '').split(/,\s*/);
        const DUR = sv ? /^(?:ca |cirka |ungefär |nästan )?\d+(?:[.,]\d+)?\s+(?:dagar|dag|veckor|vecka|månader|månad|år|timmar|timme)$/i : /^(?:about |around |almost |nearly )?\d+(?:[.,]\d+)?\s+(?:days?|weeks?|months?|years?|hours?)$/i;
        const SUP = sv ? /^(?:det |den )?(?:närmast|störst|först|sist|värst|bäst|längst|kortast|dödligast|största|första|sista|värsta|bästa|längsta)\b/i : /^(?:the )?(?:closest|nearest|biggest|largest|first|last|worst|best|longest|shortest|deadliest|most \w+)\b/i;
        if (items.length >= 2 && wc(items[0]) >= 3 && items.slice(1).every(x => DUR.test(x.trim()) || SUP.test(x.trim()))) {
          const tail = items.slice(1).map(x => x.trim()).map(x => DUR.test(x) ? (sv ? 'varade ' : 'lasted ') + x
            : sv ? 'var ' + x : 'was ' + x.replace(/^(?:the )?(closest|nearest) to\b/i, 'the $1 the world came to').replace(/^(?!the )/i, 'the '));
          t = (lb ? lb[1] + ': ' : '') + items[0] + '. ' + (sv ? 'Den ' : 'It ') + tail.join(AND) + '.';
        } }
      const lab = /^([^:]{2,40}):\s+(.+)$/.exec(t);                                                                         // a, b, c -> a, b and c
      if (lab && (lab[2].match(/,/g) || []).length >= 1 && !/^(?:and|och)\b/.test(lab[2].slice(lab[2].lastIndexOf(', ') + 2)) && !/[=+→>]/.test(lab[2]) && wc(lab[1]) <= 4 && lab[2].split(/,\s*/).every(it => wc(it.replace(/^(?:meaning|alltså)\s/, '')) <= 6)) { const i = lab[2].lastIndexOf(', '); t = lab[1] + ': ' + lab[2].slice(0, i) + AND + lab[2].slice(i + 2); }
      t = cap1(t.replace(/\s+([,.;:])/g, '$1').replace(/,\s*,/g, ',').replace(/,\s*\./g, '.').replace(/,\s*$/, '').trim());
      out.push(/[.!?]$/.test(t) ? t : t + '.', '');
    });
    const theState = l => sv ? l : l.replace(/(^|[^\p{L}])(USA|USSR|UK|EU|UN|US)\b/gu, (m, p0, x, off, str) => /\b(?:the|of the)\s*$/i.test(str.slice(Math.max(0, off - 7), off + p0.length)) ? m : p0 + 'the ' + x)
      .replace(/(^|[.!?]\s+|^-\s+)the (USA|USSR|UK|EU|UN|US)\b/g, (m, p0, x) => p0 + 'The ' + x);
    return out.map(theState).join('\n').trim();
  }

  /* ---------- the writer ---------- */
  function write(text, opts) {
    opts = opts || {};
    text = tidyNotes(cleanPaste(text));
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
    const DET = sv ? new Set('en ett den det de denna detta dessa sin sitt sina deras dess vår vårt våra din ditt dina min mitt mina hans hennes'.split(' ')) : new Set('the a an its their this these that his her our your each every'.split(' '));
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
        const nx0 = String(toks[i + 1] || '').toLowerCase();
        if (out.length && /^(?:of|av)$/.test(lw) && nx0 && !STOP.has(nx0) && !DET.has(nx0) && !verbForm(nx0) && !/\d/.test(nx0)) { out.push(w, toks[i + 1]); break; }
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
    const named = w => /^\p{Lu}/u.test(w || '') && new RegExp('[\\p{Ll},;][ \\t]+' + String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'u').test(String(text));
    const phraseCount = new Map(), firstSeen = new Map(), variants = new Map();
    const display = { has: k => variants.has(k), set: (k, v) => { if (!variants.has(k)) variants.set(k, new Map([[v, 1]])); }, get: k => {
      const m = variants.get(k); if (!m) return undefined; let best = null, bv = -1; m.forEach((c, v) => { if (c > bv) { best = v; bv = c; } }); return best; } };
    sents.forEach((s, si) => String(s).split(/[:;,()=→]|->|\s[-–—]\s/).forEach((chunk, ci) => {
      const toks = (chunk.match(/[\p{L}\p{N}'’-]+/gu) || []);
      for (let i = 0; i < toks.length; i++) {
        for (let n = 1; n <= 3 && i + n <= toks.length; n++) {
          const span = toks.slice(i, i + n), low = span.map(w => w.toLowerCase());
          if (STOP.has(low[0]) || STOP.has(low[n - 1]) || low.some(w => /\d|[²³⁰-⁹]/.test(w) || w.length < 2)) continue;
          if (n === 3 && STOP.has(low[1]) && low[1] !== (sv ? 'av' : 'of')) continue;
          if (n === 2 && (STOP.has(low[1]) || STOP.has(low[0]))) continue;
          if (n === 1 && (low[0].length < 4 || STOP.has(low[0]))) continue;
          const key = low.map(stem).join(' ');
          phraseCount.set(key, (phraseCount.get(key) || 0) + 1);
          if (!firstSeen.has(key)) firstSeen.set(key, si);
          // a capital that only starts the sentence doesn't count as the term's spelling
          const spelled = i === 0 && /^\p{Lu}\p{Ll}/u.test(span[0]) && !named(span[0]) && !(n > 1 && /^\p{Lu}/u.test(span[1])) ? [span[0].toLowerCase(), ...span.slice(1)].join(' ') : span.join(' ');
          const vm = variants.get(key) || new Map(); vm.set(spelled, (vm.get(spelled) || 0) + (i === 0 ? 0.5 : 1)); variants.set(key, vm);
        }
      }
    }));
    const CALLED = sv ? /^(.{3,60}?)\s+kallas(?:\s+för)?\s+(?:en |ett |den |det )?([^,.;]{2,40}?)(?:[,.;]|$)/i : /^(.{3,60}?)\s+(?:is|are|was|were)\s+(?:called|known as)\s+(?:an? |the )?([^,.;]{2,40}?)(?:[,.;]|$)/i;
    const DEF = sv ? /^(?:en |ett |den |det )?(.{3,48}?)\s+(?:är|kallas|betyder|innebär|beskriver)\s+(.{6,})$/i
      : /^(?:an? |the )?(.{3,48}?)\s+(?:is|are|means|refers to|is called|are called|is known as|describes|is defined as)\s+(.{6,})$/i;
    const PREP = sv ? /^(?:i|på|under|efter|före|när|om|av|med|för|vid|sedan)\b/i : /^(?:in|on|at|during|after|before|when|if|by|for|with|from|since|while|as|so|then)\b/i;
    const defs = new Map();     // term key -> definition sentence index
    sents.forEach((s, si) => {
      if (/^["“‘']/.test(s)) return;
      const cm = s.match(CALLED);
      if (cm && !/^(?:this|that|it|these|those|det|detta|den|dessa)\b/i.test(cm[1])) { const key = words(cm[2]).filter(w => !STOP.has(w)).map(stem).join(' '); if (key && !defs.has(key)) { defs.set(key, si); phraseCount.set(key, (phraseCount.get(key) || 0) + 2); if (!display.has(key)) { display.set(key, cm[2].trim()); firstSeen.set(key, si); } } return; }
      const m = s.match(DEF); if (!m || /[:;,]/.test(m[1])) return;
      const subj = m[1].replace(/^[^\p{L}]+/u, '').trim(); if (wc(subj) > 4 || wc(subj) < 1 || PREP.test(subj) || /\d/.test(subj)) return;
      if (findFormula(m[2]) || /^(?:also|not|very|often|usually|mainly|the same|a lot|different|similar|like|unlike|important|used|made|found|able|part|inte|också|ofta|olik|annorlunda|viktig)\b/i.test(m[2])) return;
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
    const lowerFirst = t => FUNC1.test(String(t).split(/\s/)[0]) && words(t).length > 1 ? t.charAt(0).toLowerCase() + t.slice(1) : !sv && /^(?:The|A|An)\s+\p{Lu}/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) :   // "what is the French Revolution"
      /^\p{Lu}\p{Ll}+(?:\s|$)/u.test(t) && !/^(?:I|[A-ZÅÄÖ]{2,})\b/.test(t) && words(t).length > 1 && !String(t).split(/\s+/).every(w => /^\p{Lu}/u.test(w)) && !named(t.split(/\s/)[0]) && !(sv ? /^\p{Lu}\p{Ll}+s$/u.test(t.split(/\s/)[0]) && !/(?:ens|ets|nas|ernas|arnas|ornas)$/.test(t.split(/\s/)[0]) : /^\p{Lu}\p{Ll}+['’]s$/u.test(t.split(/\s/)[0])) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
    let subject = '';
    if (heading) { const hd = heading.replace(/[.:]+$/, ''), parts = /^([^:]{2,40}):\s+(.{2,60})$/.exec(hd); subject = lowerFirst(parts && parts[1].split(/\s+/).length <= 4 ? cap1(parts[2]) : hd); if (/^\p{Lu}\p{Ll}+$/u.test(subject) && !named(subject)) subject = subject.toLowerCase(); if (/^\p{Lu}\p{Ll}+$/u.test(subject) && new RegExp('(?:^|[^\\p{L}])' + subject.toLowerCase() + '(?![\\p{L}])', 'u').test(String(text).slice(subject.length))) subject = subject.toLowerCase(); }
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
    const nPast = (String(text).match(sv ? /(?:^|[^\p{L}])(?:var|blev|hade|kom|gick|började|ledde|växte|byggdes|slutade|dog|föddes)(?![\p{L}])/giu : /\b(?:was|were|had|became|began|led|grew|came|went|built|fought|won|lost|fell|rose|took|made|gave|held|kept|left|met|ran|sent|spent|stood|told|wrote|broke|chose|\w+ed)\b/gi) || []).length;
    const nPres = (String(text).match(sv ? /(?:^|[^\p{L}])(?:är|har|blir|kan|ger|sker|finns)(?![\p{L}])/giu : /\b(?:is|are|has|have|can|does|do|gives|makes)\b/gi) || []).length;
    const pastText = nPast > nPres * 1.3 && nPast >= 3;
    const isPerson = t => !!personName && String(t || '').replace(/^(?:the|den|det)\s+/i, '').trim() === personName;
    if (homework) { const mi = terms.findIndex(t => /\b(?:theorem|law|rule|formula|principle|equation|method|sats|satsen|lag|lagen|regel|regeln|formel|formeln)\b/i.test(t.disp)); if (mi > 0) { const [m] = terms.splice(mi, 1); m.strong = true; terms.unshift(m); } }
    const strong = terms.filter(t => t.strong);       // weaker terms only serve as wrong answers in the quiz
    /* the words the text uses without explaining them ("chromosome", "centromere", "surplus"), to look up on Wikipedia
       (engine/explain.js): common nouns the text doesn't define, other than its topic */
    if (opts.keyTermsOnly) {
      // the hard words: an adjective with its noun ("sister chromatids", "nuclear membrane", "resulterande kraft"), or a
      // long, rare noun ("centromere", "equilibrium"); never the topic, a name, a word the text defines or a listed item
      const titleW = new Set(words(heading || '').concat(words(subj0 || '')).filter(w => !STOP.has(w)).map(stem));
      const labs = new Set(sents.map(x => String(x).split(':')[0].trim().toLowerCase()).filter(x => x && wc(x) <= 4));
      const freq = new Map(); sents.forEach(x => words(x).forEach(w => freq.set(w, (freq.get(w) || 0) + 1)));
      const cand = new Map(), pairN = new Map(), verbCtx = new Set(), fLabs = new Set();
      const pk = (a, b) => sv ? a + ' ' + b.replace(/(?:erna|arna|orna|en|et|na)$/, '') : stem(a) + ' ' + stem(b);
      const add = (d, sc) => { const p2 = d.toLowerCase().split(' '), k = p2.length === 2 ? pk(p2[0], p2[1]) : d.toLowerCase(); if (!cand.has(k) || cand.get(k).sc < sc || (cand.get(k).sc === sc && d.length < cand.get(k).d.length)) cand.set(k, { d, sc }); };
      // a word used as a verb somewhere ("that dissolve", "to integrate") is no thing to explain
      sents.forEach(x => { const tk = words(x); tk.forEach((w, i) => { if (/^(?:that|which|who|to|can|will|must|may|we|you|they|i|som|att|kan|ska|måste|vi|du|man)$/.test(tk[i - 1] || '')) verbCtx.add(w); }); });
      sents.forEach(x => { const tk = words(x); tk.forEach((w, i) => { if (tk[i + 1]) pairN.set(pk(w, tk[i + 1]), (pairN.get(pk(w, tk[i + 1])) || 0) + 1); }); });
      String(text).split(/\n\s*\n/).slice(1).forEach(par => {
        const f0 = (sentences(par)[0] || '').replace(/^[^:\n]{1,40}:\s*(?=\S)/, m => /[=+→]/.test(par.slice(m.length, m.length + 60)) ? '' : m);
        const lab0 = /^([^:\n]{2,40}):\s*(.*)$/.exec(String(par).trim().split('\n')[0]);
        // a label whose line is a formula, not a definition ("Neutralisation: acid + base → salt + water") is a word to explain
        if (lab0 && /[=+→]|->/.test(lab0[2]) && wc(lab0[1]) <= 2) { add(lab0[1].trim().toLowerCase(), 2.4); fLabs.add(lab0[1].trim().toLowerCase()); return; }
        const sj = (lab0 && wc(lab0[1]) <= 3 && !/\d/.test(lab0[1]) ? lab0[1].trim() : subjectOf(f0)).replace(/^(?:the|a|an|den|det|de|en|ett)\s+/i, '');
        if (!sj || wc(sj) > 3 || /\d/.test(sj) || (wc(sj) >= 2 && sj.split(/\s+/).every(w => /^\p{Lu}/u.test(w)))) return;
        const sjL = sj.toLowerCase().split(/\s+/), sjLast = sjL[sjL.length - 1];
        if (sjL.length >= 2 && (verbForm(sjLast) || (verbish.get(sjLast) || 0) > (nounish.get(sjLast) || 0) || /^(?:spark|sparks|choose|chooses|make|makes|use|uses)$/.test(sjLast))) return;   // "poets choose", "the spark"
        if (sjL.length === 1 && /^(?:spark|sparks|reason|reasons|answer|idea|ideas|thing|things|way|ways|part|parts|start|end)$/.test(sjLast)) return;
        if (/^(?:Sverige|Storbritannien|Europa|Tyskland|England|Frankrike|Ryssland|Amerika|Kina|Japan)$/i.test(sj)) return;
        add(sj.toLowerCase(), 2.4);
      });
      const HARD = sv ? /^(?:jon|joner|jonerna|lackmus|indikator|indikatorer|vakuol|vakuolen|cellsaft|kromatid|kromatider|enzym|enzymer|katalysator|isotop|isotoper|osmos|diffusion|diskriminant|diskriminanten|derivata|derivatan|integral|asymptot|vektor|vektorer|tröghet|ideologi|ideologin|överskott|inflation|koloni|kolonier|monarki|feodalism|propaganda|reella|ligand|resonans|valens|elektronpar|kovalent|polär|molmassa|substansmängd|koncentration|neutralisation|kloroplast|kloroplaster|klorofyll|cytoplasma|cytoplasman|klyvöppningar|ribosomer|mitokondrier|pigment)$/
        : /^(?:ion|ions|litmus|indicator|indicators|vacuole|vacuoles|chromatid|chromatids|enzyme|enzymes|catalyst|isotope|isotopes|osmosis|diffusion|discriminant|derivative|integral|asymptote|vector|vectors|inertia|ideology|surplus|inflation|colony|colonies|monarchy|feudalism|propaganda|ligand|ligands|resonance|valence|covalent|polar|neutralisation|neutralization|alkali|alkalis|tariff|embargo|treaty|chloroplast|chloroplasts|chlorophyll|stomata|stoma|cytoplasm|ribosome|ribosomes|mitochondria|pigment|respiration|cytokinesis)$/;
      sents.forEach(x => (String(x).match(/[\p{L}'’-]+/gu) || []).forEach((w, i) => { const lw = w.toLowerCase(); if (HARD.test(lw)) add(lw, 1.6 + Math.min(freq.get(lw) || 0, 6) * 0.2); }));
      sents.forEach(x => String(x).split(/[:;,()=→]|->/).forEach(ch => {
        const tk = ch.match(/[\p{L}'’-]+/gu) || [];
        tk.forEach((w, i) => {
          const lw = w.toLowerCase(), nx = tk[i + 1], lnx = nx && nx.toLowerCase();
          if (/^\p{Lu}/u.test(w) && (i > 0 || !(freq.get(lw) > 0 && new RegExp('(?:^|[^\\p{L}])' + lw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'u').test(String(text))))) return;   // a name
          if (nx && !/^\p{Lu}/u.test(nx) && !STOP.has(lw) && !STOP.has(lnx) && !DET.has(lw) && lw.length >= 4 && lnx.length >= 4 && !/(?:ed|ing|ly)$/.test(lw) && (!verbForm(lw) || (sv && /(?:ande|ende)$/.test(lw))) && !verbForm(lnx) && !/^(?:want|wants|like|likes|need|needs|try|tries|feel|feels|seem|seems|vill|måste|behöver)$/.test(lnx) && ((nounish.get(lnx) || 0) >= 1 || (nounish.get(lw) || 0) >= 1) && !(verbish.get(lnx) > (nounish.get(lnx) || 0)) && (pairN.get(pk(lw, lnx)) || 0) >= 2 && !verbCtx.has(lnx))
            add(lw + ' ' + lnx, 2 + (lw.length + lnx.length) / 20 + Math.min(pairN.get(pk(lw, lnx)) || 0, 8) * 0.25);
          else if (nx && !/^\p{Lu}/u.test(nx) && !STOP.has(lw) && !STOP.has(lnx) && !DET.has(lw) && lw.length >= 4 && lnx.length >= 4 && (pairN.get(pk(lw, lnx)) || 0) >= 3 && !/(?:ed|ing|ly)$/.test(lw) && !verbForm(lw) && !verbCtx.has(lnx) && !/^(?:want|wants|like|likes|need|needs|vill|måste|behöver)$/.test(lnx))
            add(lw + ' ' + lnx, 2 + (lw.length + lnx.length) / 20 + Math.min(pairN.get(pk(lw, lnx)) || 0, 8) * 0.25);   // used again and again
          if (lw.length >= 8 && !STOP.has(lw) && !/(?:ed|ing|ly|ment|able|ible|ous|ful|ive|ise|ize|al|ial|ic|'s|’s|ig|isk|aktig|ivt|iskt|igt)$/.test(lw) && !verbForm(lw) && !verbCtx.has(lw) && (freq.get(lw) || 0) <= 12 && (nounish.get(lw) || 0) >= 1 && !/^(?:historians|substance|comparison|repetition|technique|techniques|example|examples|different|important|countries|people|problem|problems|question|questions|answer|answers|information|something|everything|together|sometimes|befolkningen|lösningarna|exempel|skillnader|correlation|coordination|arrangement|distinction|distinctions|determination|interaction|interactions|demonstration|development|developers|consequence|consequences|alternative|alternatives|positions|structure|structures|difference|differences|situation|beginning|direction|directions|condition|conditions|resultatet|förändringar|utvecklingen)$/.test(lw))
            add(lw, 1 + lw.length / 20 + Math.min(freq.get(lw) || 0, 8) * 0.2);
        });
      }));
      // a term is the topic's own words only when all its words are ("electron pairs" in "electron pair repulsion");
      // "lone pairs" shares just "pairs" with it and is a word to explain. "centromere" and "centromeres" are one term.
      const seen = new Set();
      return [...cand.values()].sort((a, b) => b.sc - a.sc).filter(c => { const k = words(c.d).map(w => stem(sv ? w.replace(/(?:erna|arna|orna|er|ar|or|na|en|et)$/, '') : w.replace(/(ss|x|ch|sh)es$/, '$1').replace(/s$/, ''))).join(' '); if (seen.has(k)) return false; seen.add(k); return true; })
        .filter(c => { const lw = words(c.d); return !/-/.test(c.d) && !lw.filter(w => !STOP.has(w)).every(w => titleW.has(stem(w))) && !(lw.length === 1 && /^(?:daughter|daughters|mother|parent|sister|brother)$/.test(lw[0])) && !/(?:ing|ande|ende)$/.test(lw[lw.length - 1]) && !(lw.length === 1 && /^(?:städerna|staden|städer|växtceller|växtcellen|djurceller|djurcellen|människorna|människor|landet|länderna|fabrikerna|fabriker|arbetarna|arbetare|maskinerna|maskiner|befolkningen|samhället|världen|eleverna|föremålet|föremål)$/.test(lw[0])) && !(labs.has(c.d.toLowerCase()) && !fLabs.has(c.d.toLowerCase())) && !defs.has(lw.filter(w => !STOP.has(w)).map(stem).join(' ')) && !GENERIC.has(lw[lw.length - 1]); })
        .sort((a, b) => b.sc - a.sc).slice(0, 6).map(c => c.d);
    }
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
    const ARTICLE_SV = /^(?:den|det|de)\s+\p{L}+a\s+\p{L}+/iu, LEANS_PREP_SV = /^(?:under|efter|före|genom|med|av|i|på)\s+(?:den|det|dem|denna|detta|dessa)\s+(?!\p{L}+a\s)/iu;
    const leans = s => { const t = String(s).trim(); if (sv && ARTICLE_SV.test(t)) return false; return LEANS.test(t) || LEANS.test(t.replace(/^[^,]{1,60},\s+/, '')) || (sv && LEANS_PREP_SV.test(t)); };
    /* narration from a source sentence: spoken, short, no symbols */
    const formulaOf = new Map();
    const speakable = (s, maxW, keepAsides) => {
      if (!sv) s = String(s).replace(/\s\(([A-Z]{2,6})\)\s(theory|model|method|principle|law|rule|equation|process|reaction|cycle|test|system|effect|syndrome|technique|analysis)\b/g, ' $2, or $1 $2,');
      let t = (keepAsides ? String(s).replace(/([\p{L}]+)\s\(([\p{L}]{1,3})\)/gu, (m, w, a) => a.charAt(0).toLowerCase() === w.charAt(0).toLowerCase() && a.length < w.length ? w : m).replace(/\s\(([^()]{1,160})\)(?![\p{L}\p{N}])/gu, (m, a) => /^(?:see |cf\.|fig)/i.test(a) ? ' ' : (/\p{L}{3,}/u.test(a) && !/[=^+*/]|\d\p{L}|\p{L}\d/u.test(a)) || /^(?:[A-Z][a-z]?\d*){2,}$/.test(a) ? ', ' + a + ',' : m) : dropAsides(s)).replace(/\[[^\]]{0,80}\]/g, ' ').replace(/"([^"]{1,200})"/g, '“$1”').replace(/"/g, '').replace(/\s+/g, ' ').replace(/,\s*([,.;:!?])/g, '$1').trim();
      const f = !(spokenNet() && spokenNet().spoken) && findFormula(t); if (f) t = t.replace(f, ' ' + speakFormula(f, sv) + ' ');
      t = t.replace(/%/g, sv ? ' procent' : ' percent').replace(/&/g, sv ? ' och ' : ' and ').replace(/\s*,\s*:/g, ':');
      t = t.replace(/\b([A-ZÅÄÖ]{3,6}):\s+((?:[\p{L}-]+(?:,\s+|\s+(?:and|och)\s+)){2,5}[\p{L}-]+)/gu, (m, ac, list) => {
        const items = list.split(/,\s+|\s+(?:and|och)\s+/);
        if (items.length !== ac.length || !items.every((it, i) => it.charAt(0).toUpperCase() === ac.charAt(i))) return m;
        const said = items.map((it, i) => ac.charAt(i) + (sv ? ' för ' : ' for ') + it);
        return ac + ': ' + said.slice(0, -1).join(', ') + (sv ? ' och ' : ' and ') + said[said.length - 1];
      });
      t = t.replace(/^(?:examples?|exempel)\s*:\s*(\S+)/i, (m, w) => (sv ? 'Till exempel, ' : 'For example, ') + (FUNC1.test(w) ? w.toLowerCase() : w));
      // a short label at the start ("Prophase: …", "Newtons första lag, tröghetslagen: …") keeps its colon, and so does a
      // colon before a list ("with the word MAIN: militarism, alliances, …"); other colons and semicolons are pauses
      const ci = t.search(/:\s/u), before = ci > 0 ? t.slice(0, ci) : '', after = ci > 0 ? t.slice(ci + 1) : '';
      const lab0 = before.split(',')[0].trim();          // "Newtons tredje lag, lagen om verkan och motverkan: Om …"
      const keepColon = ci > 0 && !/\d$/.test(before) && (/^\s*[^\s]{1,12}\s*=/.test(after) || (wc(lab0) <= 6 && wc(before) <= 12 && !notLabel(lab0) && !/[.!?]/.test(before)) || (after.match(/,/g) || []).length >= 2);
      const pause = x => x.replace(/\s*;\s*|\s*:(?!\p{L})\s*/gu, ', ');
      t = keepColon ? pause(t.slice(0, ci)) + '\u0002' + pause(t.slice(ci + 1)) : pause(t);
      t = t.replace(/\s*\u0002\s*/, ': ').replace(/\s+/g, ' ');
      const net = spokenNet(); if (net && net.spoken) t = net.spoken(t, sv ? 'sv' : 'en');
      return endDot(cutWords(t, maxW));
    };
    // the label a sentence starts with, as in a list or in notes ("Prophase: the chromosomes…", "Orsaker: Storbritannien…")
    const EXSTART = /^(?:for example|for instance|e\.g\.?|such as|imagine|consider|till exempel|t\.ex\.?|exempelvis|tänk dig)\b/i;
    const EXLAB = /^(?:examples?|for example|e\.g|exempel|till exempel|ex)$/i, SKIPLAB = /^(?:definition|note|notes|summary|answer|anteckningar|sammanfattning|svar)$/i;
    // a sentence as a point of the recap or a clue in the quiz: as said, without examples in passing, at most `max` words
    const pointOf = (x, max) => {
      let t = speakable(String(x).replace(/(\p{Lu}\p{L}+),\s(?:the|a|an)\s[^,]{3,60},\s/gu, '$1 ').replace(/(\p{Lu}\p{L}+),\s(?:a|an|the)\s[^,.]{3,50}([.!?]?)$/u, '$1$2').replace(/\b(?:also|också)\s+/gi, '').replace(/,\s*(?:called|known as|kallad|kallat|kallas)\s[^,]{1,40},/gi, ',').replace(/,\s*(?:for example|for instance|e\.g\.?|till exempel|t\.ex\.?)\s[^,]{1,60},/gi, ',').replace(/,\s*(?:for example|for instance|e\.g\.?|such as|till exempel|t\.ex\.?|som till exempel)\s[^,]{1,80}$/i, '').replace(SEQ, ''), 80).replace(/[.!?]+$/, '');
      if (wc(t) > max) { const m = t.match(/^(.{20,}?)(?:,\s*(?:which|where|who|while|so|but|because|vilket|där|som|men|eftersom)\b|;\s| – | — )/i); t = m && wc(m[1]) >= 6 && wc(m[1]) <= max ? m[1] : ''; }
      return t;
    };
    const soupy = x => { const tk = String(x).split(/\s+/); return tk.filter(w => /^(?:\p{L}|\d+)$/u.test(w)).length >= tk.length * 0.4; };
    const CAUSES = sv ? /^(?:orsaker|orsakerna|orsak|bakgrund)$/i : /^(?:causes?|reasons?|background)$/i, EFFECTS = sv ? /^(?:konsekvenser|följder|följderna|effekter)$/i : /^(?:consequences?|effects?|results?)$/i;
    const lcKeep = t => { const w = String(t).split(/\s/)[0]; return !FUNC1.test(w) && (named(w) || /^[A-ZÅÄÖ]{2,}/.test(w) || /^[B-ZÅÄÖ]$/.test(w)) ? t : lcFirst(t); };
    const labelOf = s => { const my = LABEL_YEAR.exec(String(s).trim()); if (my && !notLabel(my[1])) return my[1]; const m = /^([\p{L}][\p{L}\p{N}'’\-]*(?: [\p{L}\p{N}'’\-]+){0,4})(?:\s*\([^)]{1,40}\))?:\s+\S/u.exec(String(s).trim()); return m && !notLabel(m[1]) && !/\d/.test(m[1]) ? m[1] : ''; };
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
    const beT = t => pastText ? (isAre(t) === 'are' ? 'were' : 'was') : isAre(t);
    // the question on the board: whole, or the topic itself when the question is too long (never "…of the First World?")
    const bigQ = (q, t) => q.length <= 48 ? q : String(t).length <= 46 ? cap1(t) + '?' : shortPhrase(cap1(t), 44) + '?';
    const [minS, maxS, secs] = range;
    const wordBudget = Math.round(secs * 2.5);
    const fixed = 6;                                            // hook, stakes, promise, guess, recap, question
    let nConcepts = Math.max(1, Math.min(maxS - fixed - 1, Math.max(minS - fixed - 1, Math.round((wordBudget - 70) / 20))));
    const scenes = [];
    const T = sv ? {
      hookQ: t => (/^\p{L}+s\s+\p{L}+(?:ar|er|or|na|delar|lagar)$/iu.test(t) ? 'Vilka ' : 'Vad ') + (pastText ? 'var' : 'är') + ' egentligen ' + t + '?', hookBig: t => bigQ((/^\p{L}+s\s+\p{L}+(?:ar|er|or|na|delar|lagar)$/iu.test(t) ? 'Vilka ' : 'Vad ') + (pastText ? 'var ' : 'är ') + t + '?', t),
      hookSay: t => 'Vet du vad ' + t + ' egentligen är? Om en minut gör du det.',
      hookWhole: t => T.hookQ(t),
      stakes: t => 'Förstår du ' + t + ' blir resten av ämnet mycket lättare.',
      loop: (a, b) => 'När vi är klara kan du förklara ' + a + (b ? ' och ' + b : '') + ' med egna ord.',
      predict: t => t ? 'Pausa och gissa: vad tror du att ' + t + ' är?' : 'Pausa och gissa: vad tror du kommer härnäst?',
      predictLink: (t, topic) => 'Pausa och gissa: vad tror du att ' + t + ' har med ' + topic + ' att göra?',
      exampleLead: 'Så här ser det ut i praktiken: ',
      recapSay: (a, b, c) => 'Snabb sammanfattning: ' + [a, b, c].filter(Boolean).join(', ') + '.',
      recapFacts: f => 'Snabb sammanfattning. ' + f.join('. ') + '.',
      question: t => 'Kan du nu förklara vad ' + t + ' ' + (pastText ? 'var' : 'är') + '?',
      quizWhich: d => /^(?:en|ett)\s/i.test(d) || /^(?:den|det|de)\s+(?:\S+\s+){0,3}(?:som|där)\s/i.test(d) || /^\p{L}+s\s\p{L}+(?:\s\p{L}+)?$/u.test(d) ? 'Vad kallas ' + d + '?' : 'Vilket begrepp stämmer in på: "' + d + '"?', quizExample: x => 'Vad är “' + x + '” ett exempel på?', quizAfter: x => 'Vilken fas kommer direkt efter ' + x + '?', quizAfterWhy: (a, x) => cap1(a) + ' kommer direkt efter ' + x + '.',
      checkWhy: (a, b) => 'Snabbkoll: ' + a + '. Men varför? Tänk efter en sekund. Eftersom ' + b + '.', checkIf: (x, y) => 'Snabbkoll: vad händer om ' + x + '? Tänk efter en sekund. Då ' + y + '.',
      checkCard: (d, t) => 'Snabbkoll: vad kallas ' + d + '? Tänk efter en sekund. Det är ' + t + '.', recapLead: 'Snabb sammanfattning. ',
      checkSup: (x, v, y) => 'Snabbkoll: vad ' + v + ' ' + y + '? Tänk efter en sekund. ' + cap1(x) + '.', checkWhen: (d, full, a) => 'Snabbkoll: vad hände ' + (full ? 'den ' : '') + d + '? Tänk efter en sekund. ' + cap1(a) + '.', checkPhases: (x, l) => 'Snabbkoll: vilka är ' + x + '? Tänk efter en sekund. ' + cap1(l) + '.', outro: 'Det var allt! Testa dig själv med quizet nu.',
      quizBlank: s => 'Fyll i luckan: ' + s,
      recallQ: t => 'Förklara med egna ord vad ' + t + ' ' + (pastText ? 'var' : 'är') + '.',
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
      hookQ: t => 'What actually ' + beT(t) + ' ' + withA(t) + '?', hookBig: t => bigQ('What ' + beT(t) + ' ' + withA(t) + '?', t),
      hookSay: t => 'Do you actually know what ' + withA(t) + ' ' + isAre(t) + '? In a minute, you will.',
      hookWhole: t => cap1(T.hookQ(t)),
      stakes: t => 'Once you get ' + t + ', the rest of this topic gets much easier.',
      loop: (a, b) => "By the end, you'll be able to explain " + a + (b ? ' and ' + b : '') + ' in your own words.',
      predict: t => t ? 'Pause and guess: what do you think ' + t + ' ' + isAre(t) + '?' : 'Pause and guess: what do you think comes next?',
      predictLink: (t, topic) => 'Pause and guess: what do you think ' + t + ' ' + (isAre(t) === 'are' ? 'have' : 'has') + ' to do with ' + topic + '?',
      exampleLead: "Here's how it plays out: ",
      recapSay: (a, b, c) => 'Quick recap: ' + [a, b, c].filter(Boolean).join(', ') + '.',
      recapFacts: f => 'Quick recap. ' + f.join('. ') + '.',
      question: t => 'So, can you explain what ' + withA(t) + ' ' + isAre(t) + '?',
      quizWhich: d => /^an?\s/i.test(d) || /^the\s+(?:\S+\s+){0,3}(?:that|which|who|where|when)\s/i.test(d) ? 'What do we call ' + d + '?' : 'Which term matches this description: "' + d + '"?', quizExample: x => 'Which of these is “' + x + '” an example of?', quizAfter: x => 'Which phase comes right after ' + x + '?', quizAfterWhy: (a, x) => cap1(a) + ' comes right after ' + x + '.',
      checkWhy: (a, b) => 'Quick check: ' + a + '. But why? Think about it for a second. Because ' + b + '.', checkIf: (x, y) => 'Quick check: what ' + (/\b(?:went|was|were|had|did|came|became|\w+ed)\b/i.test(x) ? 'would happen' : 'happens') + ' if ' + x + '? Think about it for a second. ' + cap1(y) + '.',
      checkCard: (d, t) => 'Quick check: what do we call ' + d + "? Think about it for a second. It's " + t + '.', recapLead: 'Quick recap. ',
      checkSup: (x, v, y) => 'Quick check: what ' + (v === 'became' ? 'became' : 'was') + ' ' + y + '? Think about it for a second. ' + cap1(x) + '.', checkWhen: (d, full, a) => 'Quick check: what happened ' + (full ? 'on ' : 'in ') + d + '? Think about it for a second. ' + cap1(a) + '.', checkPhases: (x, l) => 'Quick check: what are ' + x + '? Think about it for a second. ' + cap1(l) + '.', outro: "That's it! Now test yourself with the quiz.",
      quizBlank: s => 'Fill in the blank: ' + s,
      recallQ: t => 'In your own words, explain what ' + withA(t) + ' ' + beT(t) + '.',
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
        hookWhole: t => isPerson(t) ? 'Vem ' + be + ' egentligen ' + t + '?' : O.hookWhole(t),
        stakes: t => isPerson(t) ? 'Vet du vem ' + t + ' ' + be + ' blir resten av ämnet mycket lättare.' : O.stakes(t),
        question: t => isPerson(t) ? 'Kan du nu förklara vem ' + t + ' ' + be + '?' : O.question(t),
        recallQ: t => isPerson(t) ? 'Förklara med egna ord vem ' + t + ' ' + be + '.' : O.recallQ(t)
      } : {
        hookQ: t => isPerson(t) ? 'Who ' + be + ' ' + t + ', really?' : O.hookQ(t), hookBig: t => isPerson(t) ? shortPhrase('Who ' + be + ' ' + t, 39) + '?' : O.hookBig(t),
        hookSay: t => isPerson(t) ? 'Do you actually know who ' + t + ' ' + be + '? In a minute, you will.' : O.hookSay(t),
        hookWhole: t => isPerson(t) ? 'Who ' + be + ' ' + t + ', really?' : O.hookWhole(t),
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
      let concepts = [], recapIdx = [], hookTerm = subject || lowName(terms[0]), recapNarr = '', recapNames = [];
      var allCards = [];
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
        if (/^["“‘']/.test(String(s))) return null;
        const cm = String(s).match(CALLED);
        if (cm && !NOT_TERM.test(cm[1]) && wc(cm[2]) <= 4) return { term: cap1(cm[2].trim()), def: lcFirst(mainClause(cm[1], 100)) };
        const m = String(s).match(DEF); if (!m || /\?\s*$/.test(s)) return null;
        const subj = m[1].replace(/^[^\p{L}]+/u, '').trim();
        if (NOT_TERM.test(subj) || VAGUE.test(subj.replace(/^(?:the|a|an)\s+/i, '')) || /[:,;]/.test(subj)) return null;
        if (!/^(?:an?|the|any|one|how|when|what|something|someone|en|ett|den|det|när|hur)\s/i.test(m[2]) && !/\b(?:means|refers to|is called|are called|is known as|is defined as|describes|betyder|innebär|kallas|beskriver)\s/i.test(s)) return null;
        if (wc(subj) > 4 || wc(subj) < 1 || PREP.test(subj) || /\d/.test(subj) || findFormula(m[2]) || /^(?:also|not|very|often|usually|mainly|the same|a lot|made|found|used|able)\b/i.test(m[2]) || /^(?:all|some|many|most|every|each|no|these|those|such|both|other|alla|vissa|många|de flesta|varje)\b/i.test(subj)) return null;
        return { term: cap1(shortPhrase(subj, 40)), def: lcFirst(mainClause(m[2], 100)) };
      };
      const keyItem = ss => { if (whole) return []; const t = ss.map(termOf).find(Boolean); if (t) used.add(t.key); return t ? ['*' + shortPhrase(tName(t), 30) + '*'] : []; };
      function boardFor(gp) {
        const ss = gp.idx.map(i => sents[i]);
        if (gp.kind === 'list' || gp.kind === 'steps') {
          const steps = gp.idx.filter(i => !gp.intro || i !== gp.intro).map(i => stepOf(sents[i])).filter(Boolean);
          if (gp.kind === 'list' && !gp.ordered && steps.length <= 4) return { text: gp.intro != null ? boardLine(sents[gp.intro]) : undefined, items: steps.map(x => shortPhrase(x, 60)) };
          return steps.length >= 2 ? { steps } : { text: boardLine(ss[0]) };
        }
        if (gp.kind === 'timeline') return { timeline: ss.map(x => { const d = dateIn(x); return { when: shortPhrase(d.text.replace(/^the\s+/i, ''), 24), what: eventOf(x, d, ctx) }; }) };
        if (gp.kind === 'parts') return { parts: { whole: gp.parts.whole, items: gp.parts.items.map(x => ({ name: x.name, role: x.role })) } };
        const fs = []; ss.forEach(x => allFormulas(x).forEach(f => { if (!fs.includes(f) && fs.length < 3) fs.push(f); }));
        const bt = boardText(gp.idx);
        if (fs.length) return Object.assign(fs.length > 1 ? { formulas: fs.map(toLatex) } : { formula: toLatex(fs[0]) }, { text: bt, items: keyItem(ss).slice(0, 1) });
        const ch = chartOf(ss); if (ch) return { chart: ch };
        const cp = ss.map(x => compareOf(x, ctx)).find(Boolean); if (cp) return { compare: cp };
        const qu = ss.map(quoteOf).find(Boolean); if (qu) return { quote: qu };
        const dc = defCard(ss[0]); if (dc) { const t = termOf(ss[0]); if (t) used.add(t.key); return { terms: [dc], text: ss[1] ? boardLine(ss[1]) : undefined }; }
        const dc2 = ss[1] && defCard(ss[1]); if (dc2) return { text: boardLine(ss[0]), terms: [dc2] };
        return { text: boardText(gp.idx), items: keyItem(ss) };
      }
      // the sentence of a scene worth having on the board: one with a list, a colon or numbers before a plain one, and the
      // sentence after it when both fit; never a sentence that is only its formula
      function boardText(idx) {
        const bare = i => { let t = String(sents[i]); allFormulas(t).forEach(f => { t = t.replace(f, ' '); }); return wc(t.replace(/[^\p{L}\s]/gu, ' ')) >= 3; };
        const ok = idx.filter(bare); if (!ok.length) return undefined;
        const rich = i => /:\s|\d/.test(sents[i]) || (String(sents[i]).match(/,/g) || []).length >= 2 ? 1 : 0;
        const pick = ok.slice().sort((a, b) => rich(b) - rich(a) || a - b)[0];
        const one = boardLine(sents[pick]) || '', nx = ok[ok.indexOf(pick) + 1];
        const two = nx != null && one.length < 70 && !/…$/.test(one) ? one + ' ' + (boardLine(sents[nx]) || '') : '';
        return two && two.length <= 130 && !/…$/.test(two) ? two : one || undefined;
      }
      if (whole) {
        /* The whole text, in order: every sentence is read. A scene reads one or two sentences (or a run of dated events, the
           steps of a list or a sequence, the parts of a whole), under its section's heading, with the visual that fits. */
        const MAXW = 48, ANNOUNCE = /\b(?:several|two|three|four|five|six|steps?|stages?|phases?|causes?|reasons?|ways?|parts?|following|process|method|procedure|cycle|steg|orsaker|sätt|delar|följande|processen|metoden)\b|:\s*$/i;
        const groupsOf = sec => {
          const it = []; sec.blocks.forEach((b, bi) => b.idx.forEach(i => it.push({ i, s: sents[i], list: b.list, ordered: b.ordered, b: bi })));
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
            const g = { kind: 'plain', idx: [x.i], b: x.b }; let q = p + 1, w = wc(x.s); const fx = !!findFormula(x.s);
            const lone = s => findFormula(s) || defCard(s) || CONSISTS.test(s) || pairsOf(s, it[q - 1].s) || /^(?:first(?:ly)?|to begin|först)\b/i.test(s) || (dateIn(s) && q + 1 < it.length && dateIn(it[q + 1].s)) || labelOf(s);
            while (q < it.length && q - p < 4 && it[q].b === x.b && !it[q].list && w + wc(it[q].s) <= 64 && !lone(it[q].s) && (!fx || (q === p + 1 && leans(it[q].s)))) { g.idx.push(it[q].i); w += wc(it[q].s); q++; }
            out.push(g); p = q;
          }
          return out;
        };
        title = heading && heading.length <= 48 ? heading.replace(/[.:]+$/, '') : shortPhrase(cap1(topic), 48);
        if (!sv && EVENT.test(' ' + title) && title.split(/\s+/).every(w => /^\p{Lu}/u.test(w)) && !/^the\s/i.test(title)) title = 'The ' + title;
        duoTerm = hookTerm;
        scenes.push({ type: 'hook', pose: 'surprised', narration: T.hookWhole(hookTerm), screen: { big: T.hookBig(hookTerm) } });
        let since = 0, k = 0, lastHead = shortPhrase(titleCase(tName(terms[0]) || topic), 40), labT = '', labB = -1;
        const topHead = shortPhrase(cap1(heading || topic), 40);
        prepped.secs.forEach((sec, si) => {
          const head = sec.head && !GENERIC_HEAD.test(sec.head.replace(/[.:]+$/, '')) ? shortPhrase(sec.head, 44) : '';
          if (head) lastHead = head; else if (sec.head && si > 0) lastHead = topHead;
          labT = ''; labB = -1; let prevB = -1; const d0 = x => /\d{3,4}/.test(x);
          groupsOf(sec).forEach((gp, gi) => {
            const dc = gp.kind === 'plain' && defCard(sents[gp.idx[0]]);
            // a guess now and then, before a new definition or section (one character: only "what do you think X is?";
            // the two characters guess about what the next scene says, or not at all)
            if (since >= 6 && ((gi === 0 && head && si > 0) || dc)) {
              scenes.push({ type: 'predict', pose: 'thinking', narration: dc ? T.predict(dc.term.charAt(0).toLowerCase() + dc.term.slice(1)) : '', screen: { big: sv ? 'Pausa och gissa' : 'Pause and guess' } });
              since = 0;
            }
            const screen = boardFor(gp);
            const lab = gp.kind === 'plain' ? labelOf(sents[gp.idx[0]]) : '';
            if (lab && !EXLAB.test(lab) && !SKIPLAB.test(lab)) { labT = shortPhrase(cap1(lab), 40); labB = gp.b; if (screen.text) screen.text = boardLine(cap1(sents[gp.idx[0]].replace(/^[^:]{1,60}:\s*/, ''))); }
            else if (!(lab && EXLAB.test(lab)) && gp.b !== labB) labT = '';
            let own = '', placed0 = false;
            if ((!head || head.replace(/[.:]+$/, '').toLowerCase() === String(title || heading || '').replace(/[.:]+$/, '').toLowerCase()) && !labT && gp.kind === 'plain' && !screen.terms && gp.b !== prevB && !(si === 0 && gi === 0)) {
              const s0 = sents[gp.idx[0]], d = dateIn(s0), sj0 = subjectOf(s0), sj = sj0.replace(/^(?:till|i|på|för|under|in|on|at|for|to|from|från)\s+/i, ''), placed = sj !== sj0 && /^\p{Lu}/u.test(sj);
              const cnt = w => String(text).toLowerCase().split(w.toLowerCase()).length - 1;
              const sjOk = sj && wc(sj) <= 3 && !STOP.has(sj.toLowerCase()) && !/^(?:many|some|each|every|all|most|both|several|this|these|those|it|they|there|we|you|historians|people|många|alla|varje|vissa|det|de|vi|du|människor|numbers?|sum|amount|ideas?|premise|insights?|differences?|rest|majority|minority|kinds?|types?|parts?|ways?|aim|results?|effects?|role|use|size|total|rate|level|degree|facts?|points?|reasons?|problems?|questions?|overall|same|other|first|second|last|antal(?:et)?|summan|idén|tanken|skillnaden|resten|delen|sättet|resultatet|effekten|rollen|storleken|graden)\b/i.test(sj)
                && (placed || (sj.split(/\s+/).length >= 2 && sj.split(/\s+/).every(w => /^\p{Lu}/u.test(w))) || sj.split(/\s+/).some(w => w.length >= 2 && cnt(w) >= 2) || (wc(sj) === 1 && sj.length >= 8 && (nounish.get(sj.toLowerCase()) || 0) >= 1));
              if (d && d.index < 40 && /\d{3,4}/.test(d.text)) own = shortPhrase(cap1(d.text.replace(/^(?:the|in|on)\s+/i, '')), 30);
              else if (sjOk && sj.toLowerCase() !== String(topic).toLowerCase()) { own = shortPhrase(/^\p{Ll}\p{Lu}/u.test(sj) ? sj : cap1(sj), 40); placed0 = placed; }
            }
            if (gp.kind === 'plain') prevB = gp.b;
            screen.title = labT || own || (gp.kind === 'plain' && !head && screen.terms ? shortPhrase(titleCase(screen.terms[0].term), 40) : lastHead);
            if (own && !d0(own)) screen.ownTitle = placed0 ? 'place' : 'subject'; else if (own) screen.ownTitle = 'date';
            const first = sents[gp.idx[0]];
            scenes.push({ type: EX.test(first) ? 'example' : 'concept', pose: screen.formula || screen.steps ? 'point' : POSES_CONCEPT[k % POSES_CONCEPT.length], narration: gp.idx.map(i => speakable(sents[i], 400, true)).join(' '), screen });
            k++; since++;
          });
        });
        /* the recap: every item the text names ("Prophase: the chromosomes condense…", "Militarism: …") with what it says,
           its definitions, the first point of each section with a heading, and the gist of the opening; then, if there is
           room, one point from each other paragraph. At most about 90 words, said in the text's order. */
        const pts = [];
        const labelPoint = (lab, g) => {
          const L0 = cap1(lab), lg = lcKeep(g), n = wc(g), listy = (g.match(/,/g) || []).length >= 1 && /\b(?:and|och)\b/.test(g) && g.split(/,|\b(?:and|och)\b/).every(x => wc(x) <= 4);
          if (PHASE.test(lab)) return (sv ? 'Under ' : 'In ') + lcFirst(lab) + ', ' + lg;
          const clause = sv ? /\b(?:hade|var|fanns|blev|kom|gick|växte|ledde|gjorde|har|är)\b/.test(g) : /\b(?:had|was|were|grew|led|made|came|went|has|have|is|are)\b/.test(g);
          if (CAUSES.test(lab)) return sv ? 'Orsakerna var ' + (clause ? 'att ' : '') + lg : 'The causes were ' + (clause ? 'that ' : '') + lg;
          if (EFFECTS.test(lab)) return sv ? 'Följden blev att ' + lg : 'As a result, ' + lg;
          if ((sv ? /^(?:en|ett)\s/i : /^(?:an?\s|\p{L}+ing\s|the\s+\p{L}+\s+of\s)/iu).test(g) && n <= (/^the\s/i.test(g) ? 22 : 16)) return L0 + (sv ? ' är ' : ' is ') + lg;
          if (sv && /^\p{L}+(?:ens|ets)\s/iu.test(g) && n <= 4) return L0 + ' är ' + lg;
          if (sv ? /^\p{Ll}+(?:er|ar)\s/u.test(g) && g.split(/\s/)[0].length >= 5 : false) return L0 + ' ' + lg;
          if (listy) return (sv ? L0 + ' är ' : 'The ' + lcKeep(lab) + ' are ') + lg;
          const yr = /^(.+),\s(\d{3,4})$/.exec(lab);
          if (yr && !sv) return 'In ' + yr[2] + ' came ' + (EVENT.test(' ' + yr[1]) && !/^the\s/i.test(yr[1]) ? 'the ' : '') + yr[1] + '. ' + cap1(lg.replace(/\bwill\b/g, 'would'));
          if (/\b(?:law|rule|principle|theorem|lag|lagen|regel|regeln|princip|principen|sats|satsen)\b/i.test(lab) && wc(g) >= 3) return L0 + (sv ? ' säger att ' : ' says that ') + lg;
          if (!sv && wc(lab) === 1 && !named(lab) && !/\d/.test(g) && /\b(?:was|were|is|are|had|has|have|did|\w+ed|felt|built|made|took|became|began|grew|led|fought|won|lost|ran|saw|went|spread)\b/i.test(g)) return cap1(lab) + (/\b(?:was|were|had|did|\w+ed|felt|built|made|took|became|began|grew|led|fought|won|lost|ran|saw|went|spread)\b/i.test(g) ? ' meant ' : ' means ') + lg;
          // a point that says it all with its own subject ("acid plus base gives salt plus water") needs no label
          if ((sv ? /^\p{L}+(?:\s+\p{L}+){0,4}\s+(?:ger|blir|bildar)\s/iu : /^\p{L}+(?:\s+\p{L}+){0,4}\s+(?:gives|give|makes|produces|forms|turns into)\s/iu).test(g)) return cap1(g);
          return L0 + ': ' + lg;
        };
        prepped.secs.forEach((sec, si) => {
          const head = sec.head && !GENERIC_HEAD.test(sec.head.replace(/[.:]+$/, '')) ? sec.head.replace(/[.:]+$/, '') : '';
          let got = false;
          sec.blocks.forEach((b, bi) => {
            // every item the paragraph names, each with what it says
            const labd = b.idx.filter(i => { const l = labelOf(sents[i]); return l && !EXLAB.test(l); });
            labd.forEach(i => {
              const my = LABEL_YEAR.exec(String(sents[i]).trim()), lab = my ? my[1] + ', ' + my[2] : labelOf(sents[i]), g = pointOf(sents[i].replace(/^[^:]{1,60}:\s*/, ''), 26);
              if (g && wc(g) >= 2) { pts.push({ i, name: SKIPLAB.test(lab) ? '' : cap1(lab), text: SKIPLAB.test(lab) ? cap1(g) : labelPoint(lab, g), pri: 3, soup: soupy(g), sec: si, blk: si + ':' + bi }); got = true; }
            });
            if (labd.length) return;
            const ds = b.idx.filter(i => defCard(sents[i]) && !EXSTART.test(sents[i])).slice(0, 2);
            ds.forEach(i => { const g = pointOf(sents[i], 34); if (g) { pts.push({ i, name: defCard(sents[i]).term, text: cap1(g), pri: 3, sec: si, blk: si + ':' + bi }); got = true; } });
            if (ds.length) return;
            // else the paragraph's point: its first sentence when it opens a section, else its most important one
            const ok = b.idx.filter(i => !EXSTART.test(sents[i]) && !/\?$/.test(sents[i]) && !leans(sents[i]) && !/\b(?:you|your|du|dig|din|ditt|dina)\b/i.test(sents[i]) && !/^(?:this|these|that|those|it|its|they|their|such|thus|therefore|however|hence|likewise|alternatively|in addition|as such|detta|dessa|därför|alltså|dock)\b/i.test(sents[i]) && !labelOf(sents[i]) && wc(sents[i]) >= 4 && !/^(?:then|so|thus|då|sedan|så)\b/i.test(sents[i]) && (bi === 0 || !findFormula(sents[i])));
            const best = bi === 0 || ok[0] === b.idx[0] ? ok[0] : ok.sort((a, c2) => score[c2] - score[a])[0];
            if (best == null) return;
            // a sentence too long for the recap with a formula after a colon: its words before the colon
            const g = pointOf(sents[best], si === 0 && bi === 0 ? 34 : 26) || (/:\s/.test(sents[best]) ? pointOf(sents[best].split(/:\s/)[0], 26) : '');
            if (g && wc(g) < 6) return;
            let g2 = g; const nxI = b.idx[b.idx.indexOf(best) + 1];
            if (g && wc(g) < 10 && nxI != null && /^(?:It|They|This|Det|De|Den)\s/.test(String(sents[nxI]))) { const gn = pointOf(sents[nxI], 22); if (gn && wc(g) + wc(gn) <= 32) g2 = g.replace(/[.!?]+$/, '') + (sv ? ', utan ' : ': ') + lcFirst(gn); }
            if (g2 !== g && /\b(?:not|inte)\b/.test(g)) g2 = g.replace(/[.!?]+$/, '') + (sv ? '. ' : '. ') + cap1(sents[nxI] ? pointOf(sents[nxI], 22) : '');
            if (g) pts.push({ i: best, name: si === 0 && bi === 0 ? '' : head, text: cap1(g2), pri: bi === 0 && (si === 0 || head) ? 2 : 1, sec: si, blk: si + ':' + bi, first: bi === 0 });
          });
          if (got) pts.forEach(x => { if (x.sec === si && x.pri === 2 && x.first && si > 0) x.pri = 1; });
        });
        const soup = x => x.soup || soupy(x.text);
        let budget = Math.max(55, Math.min(110, Math.round(wc(sents.join(' ')) * 0.45))); const keepPts = new Set();
        const phasePts = pts.filter(x => x.pri === 3 && PHASE.test(String(x.name || '')) && !soup(x));
        if (phasePts.length >= 3 && phasePts.length <= 7) phasePts.forEach(x => { keepPts.add(x); budget -= wc(x.text); });
        const secs0 = [...new Set(pts.map(x => x.sec).filter(x => x != null))];
        if (secs0.length >= 2) secs0.forEach(sc0 => { const rep = pts.filter(x => x.sec === sc0 && !soup(x)).sort((a, b) => b.pri - a.pri || a.i - b.i)[0]; if (rep && (wc(rep.text) <= budget || keepPts.size < 2)) { keepPts.add(rep); budget -= wc(rep.text); } });
        // then every paragraph once, the most important first ("Växtceller har dessutom …", "The spark came …")
        const blkN = new Set(pts.map(x => x.blk).filter(Boolean)).size;
        const blks = [...new Set(pts.map(x => x.blk).filter(Boolean))].map(k0 => pts.filter(x => x.blk === k0 && !soup(x)).sort((a, b) => b.pri - a.pri || a.i - b.i)[0]).filter(Boolean)
          .sort((a, b) => blkN <= 8 ? a.i - b.i : (score[b.i] || 0) - (score[a.i] || 0));
        // a short text (six paragraphs or fewer) gets every paragraph in its recap
        if (blkN <= 6) budget = Math.max(budget, blks.filter(x => !keepPts.has(x)).reduce((n, x) => n + wc(x.text), 0));
        if (phasePts.length >= 3) budget = Math.max(budget, 30);
        blks.forEach(x => { const n = wc(x.text); if (!keepPts.has(x) && n <= budget && keepPts.size < 11) { keepPts.add(x); budget -= n; } });
        pts.filter(x => x.pri === 3 && !soup(x) && !keepPts.has(x)).forEach(x => { const n = wc(x.text); if ((n <= budget || keepPts.size < 3) && keepPts.size < 8) { keepPts.add(x); budget -= n; } });
        [2, 1].forEach(pr => pts.filter(x => x.pri === pr && !soup(x) && !keepPts.has(x)).sort((a, b) => (score[b.i] || 0) - (score[a.i] || 0)).forEach(x => { const n = wc(x.text); if (n <= budget && keepPts.size < 8) { keepPts.add(x); budget -= n; } }));
        const recapPts = pts.filter(x => keepPts.has(x)).sort((a, b) => a.i - b.i);
        // the text's last sentence was said just before the recap: Momo doesn't read it straight back
        const lastPt = recapPts[recapPts.length - 1];
        const flatS = x => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        if (recapPts.length >= 3 && lastPt && !phasePts.includes(lastPt) && (lastPt.i === sents.length - 1 || (flatS(lastPt.text).endsWith(flatS(sents[sents.length - 1])) && flatS(sents[sents.length - 1]).length > 20))) recapPts.pop();
        if (recapPts.length >= 2) {
          recapNarr = T.recapLead + recapPts.map(x => x.text.replace(/^((?:\S+\s){1,4}?)(?:then|sedan|då)\s+/i, '$1')).join('. ') + '.';
          recapNames = [...new Set(recapPts.map(x => x.name).filter(x => { const lo = y => String(y || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return x && lo(x) !== lo(heading || topic) && lo(x) !== lo(topic); }))].slice(0, 4);
        }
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
            scenes.push({ type: 'predict', pose: 'thinking', narration: dt ? T.predict(lowName(dt)) : personName && past && isPerson(hookTerm) ? T.predictNext(personName) : '', screen: { big: sv ? 'Pausa och gissa' : 'Pause and guess' } });
          }
        });
        if (!scenes.some(s => s.type === 'predict')) scenes.push({ type: 'predict', pose: 'thinking', narration: '', screen: { big: sv ? 'Pausa och gissa' : 'Pause and guess' } });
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
      scenes.push({ type: 'recap', pose: 'point', narration: recapNarr || (facts.length >= 2 ? T.recapFacts(facts) : T.recapSay(...rec)), screen: { title: T.recapTitle, items: (recapNames.length >= 2 ? recapNames : rec).map(r => '*' + shortPhrase(r, 40) + '*') } });
      const bigQ = T.hookBig(hookTerm);
      /* the check at the end, answered: why something is so, or what happens if (from the text's own sentences), else
         what a definition names; the two characters build the same from their lines */
      const phaseLabs = []; sents.forEach(x => { const l = labelOf(x); if (l && PHASE.test(l) && !phaseLabs.some(y => y.toLowerCase() === l.toLowerCase())) phaseLabs.push(l); });
      const ck0 = checkOf(sents.filter(x => !/\?$/.test(x)).map(x => speakable(x, 400, true)), sv);
      const flatW = t => ' ' + String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ', recapFlat = flatW(recapNarr);
      allCards.length = 0; sents.forEach(x => { const dc = defCard(x); if (dc && !allCards.some(y => y.term === dc.term)) allCards.push(dc); });
      const inTitleW = t => String(hookTerm).toLowerCase().includes(String(t).toLowerCase().replace(/s$/, ''));
      const defOut = d => d.replace(/\s*\([^)]*\)/g, '').replace(/[.!?]+$/, '');
      const freshCard = allCards.find(dc => !inTitleW(dc.term) && !recapFlat.includes(flatW(defOut(dc.def)).trim()) && /^(?:an?|the|en|ett|den|det|de)\s|^\p{Ll}/u.test(dc.def));
      const anyCard = allCards.find(dc => /^(?:an?|the|en|ett|den|det)\s/i.test(dc.def));
      const ckKind = ck0 && ck0.sup ? 'sup' : freshCard ? 'card' : phaseLabs.length >= 3 ? 'phases' : ck0 && ck0.ifq && (!ck0.why || wc(ck0.why.a) <= 4) ? 'if' : ck0 && ck0.why ? 'why' : ck0 && ck0.ifq ? 'if' : ck0 && ck0.when ? 'when' : anyCard ? 'tcard' : '';
      const ck = ck0 || {}, ckCard = ckKind === 'card' ? freshCard : anyCard;
      const ckNarr = ckKind === 'when' ? T.checkWhen(ck.when.d, ck.when.full, ck.when.a) : ckKind === 'why' ? T.checkWhy(lcKeep(ck.why.a), lcKeep(ck.why.b)) : ckKind === 'if' ? T.checkIf(lcKeep(ck.ifq.cond), sv ? ck.ifq.rest : lcKeep(ck.ifq.rest)) : ckKind === 'sup' ? T.checkSup(ck.sup.x, ck.sup.v, ck.sup.y)
        : ckKind === 'phases' ? T.checkPhases(sv ? 'faserna i ' + hookTerm : 'the phases of ' + hookTerm, (phaseLabs.length > 1 ? phaseLabs.slice(0, -1).map(lcKeep).join(', ') + (sv ? ' och ' : ' and ') + lcKeep(phaseLabs[phaseLabs.length - 1]) : ''))
        : ckCard ? T.checkCard(defOut(ckCard.def), sv ? lcKeep(ckCard.term) : withA(lcKeep(ckCard.term))) : '';
      const ckBig = ckKind === 'why' ? shortPhrase(cap1(ck.why.a), 30) + (sv ? '. Varför?' : '. Why?') : ckKind === 'if' ? shortPhrase((sv ? 'Om ' : 'What if ') + ck.ifq.cond, 38) + '?' : ckKind === 'sup' ? shortPhrase(cap1(ck.sup.y), 38) + '?' : ckKind === 'phases' ? shortPhrase(sv ? 'Faserna i ' + hookTerm : 'The phases of ' + hookTerm, 38) + '?' : ckCard ? shortPhrase(cap1(sv ? 'Vad kallas ' + defOut(ckCard.def) : 'What do we call ' + defOut(ckCard.def)), 38) + '?' : '';
      scenes.push({ type: 'question', pose: 'confused', narration: ckNarr || T.outro, screen: { big: ckBig || bigQ } });

      /* quiz: which term matches a definition, fill in a blank, explain in your own words */
      const others = terms.slice(1, 6);
      const PLAIN_ADJ = /^(?:same|different|many|much|more|most|large|small|big|new|old|other|equal|high|low|long|short|lika|samma|olika|många|mycket|mer|mest|stor|stora|liten|små|ny|nya|gammal|andra|hög|låg|lång|kort)$/i;
      const okOpt = (x, qa) => { const t = String(x).trim(), lt = t.toLowerCase(); return t.length >= 3 && /\p{L}{3}/u.test(t) && !/[=:^\/+()]|\d/.test(t) && !/^\p{L}{1,2}(?:\s+\p{L}{1,3})*$/u.test(t)
        && !qa.includes(lt) && !(qa.match(/\p{L}{4,}/gu) || []).some(w => lt.startsWith(w) || (w.startsWith(lt) && lt.length >= 4))
        && !(wc(t) === 1 && !((nounish.get(lt) || 0) >= 1 && (nounish.get(lt) || 0) > (verbish.get(lt) || 0)))
        && !(wc(t) > 1 && !defs.has(words(t).filter(w => !STOP.has(w)).map(stem).join(' ')) && (phraseCount.get(words(t).filter(w => !STOP.has(w)).map(stem).join(' ')) || 0) < 2)
        && !(wc(t) > 1 && words(t).some(w => verbForm(w) || (sv && /(?:aste|este|iga|liga|iska)$/.test(w) && w === words(t).pop()))) && !(wc(t) === 1 && (modifier(lt) || STOP.has(lt) || verbForm(lt) || PLAIN_ADJ.test(lt) || (sv && /s$/.test(lt) && new RegExp('(?:^|[^\\p{L}])' + lt.slice(0, -1) + '(?![\\p{L}])', 'iu').test(text)))); };
      // a blank in a list's name ("_____ andra lag") or the topic itself tests nothing
      const blankOk = (s0, t) => !labelOf(s0) && !String(title).toLowerCase().includes(tName(t).toLowerCase()) && (defs.has(t.key) || (phraseCount.get(t.key) || 0) >= 2);
      const mcq = (q, right, wrong, why, salt, raw) => {
        const qa = String(q).toLowerCase(), r = shortPhrase(right, 60);
        const okX = raw ? (x => String(x).trim().length >= 1 && !qa.includes(String(x).toLowerCase())) : okOpt;
        if (!okX(r, qa) || quiz.some(x => x.options && x.options[x.answer] && x.options[x.answer].toLowerCase() === r.toLowerCase())) return null;
        const stems = new Set([words(r).map(stem).join(' ')]);
        const w = [...new Set(wrong.map(x => shortPhrase(x, 60)))].filter(x => { const k = words(x).map(stem).join(' '); if (!okX(x, qa) || stems.has(k) || (!raw && words(x).some(y => words(r).some(z => y === z || (y.length >= 4 && z.length >= 4 && (y.startsWith(z) || z.startsWith(y))))))) return false; stems.add(k); return true; }).slice(0, 3);
        const opts = [r, ...w];
        if (opts.length < 3) return null;
        const ord = opts.map((_, i) => i).sort((a, b) => hash(b + salt + title) - hash(a + salt + title));
        return { kind: 'mcq', q, options: ord.map(i => opts[i]), answer: ord.indexOf(0), why };
      };
      const defTerm = terms.find(t => defs.has(t.key)); let usedDef = false;
      if (defTerm && others.length) {
        const ds = sents[defs.get(defTerm.key)], cm = ds.match(CALLED), m = cm ? null : ds.match(DEF);
        const desc = (cm ? lcFirst(cm[1]) : m ? m[2] : ds).replace(/[.!?]+$/, '').replace(/,\s*(?:while|whereas|medan|men)\s.*$/i, ''); const clause = clauseOf(desc, 140);
        const q1 = wc(clause) < 4 ? null : mcq(T.quizWhich(clause), tName(defTerm), terms.filter(t => t !== defTerm).slice(0, 8).map(tName), endDot(cutWords(sents[defs.get(defTerm.key)], 30)), 'a');
        if (q1) { quiz.push(q1); usedDef = true; }
      }
      // the text lists things ("Simile: a comparison using…", "Mitokondrierna: cellens kraftverk", "Metaphase: …"): which
      // one is described; and which one a quoted example is ("Which of these is “time is a thief” an example of?")
      const allLabs = []; sents.forEach((x, i) => { const l = labelOf(x); if (l && !EXLAB.test(l) && !SKIPLAB.test(l) && !CAUSES.test(l) && !EFFECTS.test(l) && !allLabs.some(y => y.lab.toLowerCase() === l.toLowerCase())) allLabs.push({ lab: l, i }); });
      if (allLabs.length >= 3 && quiz.length < 2) {
        const cands = allLabs.map(o => ({ o, d: pointOf(sents[o.i].replace(/^[^:]{1,60}:\s*/, ''), 16) })).filter(x => x.d && wc(x.d) >= 3 && !soupy(x.d));
        const pick = cands[hash(title + 'lab') % Math.max(1, cands.length)];
        if (pick) { const q4 = mcq(T.quizWhich(lcKeep(pick.d)), cap1(pick.o.lab), allLabs.filter(x => x !== pick.o).map(x => cap1(x.lab)), endDot(cap1(pick.o.lab) + ': ' + lcKeep(pick.d)), 'l', true); if (q4) quiz.push(q4); }
      }
      if (allLabs.length >= 3 && quiz.length < 2) {
        const withQ = allLabs.map(o => { const blk = sents.slice(o.i, o.i + 3).join(' '), m = /[“"]([^”"]{3,60})[”"]/.exec(blk); return m ? { o, q: m[1] } : null; }).filter(Boolean);
        const pick = withQ[hash(title + 'ex') % Math.max(1, withQ.length)];
        if (pick) { const q5 = mcq(T.quizExample(pick.q), cap1(pick.o.lab), allLabs.filter(x => x !== pick.o).map(x => cap1(x.lab)), endDot('“' + pick.q + '” ' + (sv ? 'är ett exempel på ' : 'is an example of ') + lcKeep(pick.o.lab)), 'e', true); if (q5) quiz.push(q5); }
      }
      // phases in order ("Prophase: …", "Metaphase: …"): which comes after which
      if (phaseLabs.length >= 3 && quiz.length < 2) {
        const a = 1 + (hash(title) % (phaseLabs.length - 2)), x = lcKeep(phaseLabs[a]);
        const q3 = mcq(T.quizAfter(x), cap1(phaseLabs[a + 1]), phaseLabs.filter((_, i) => i !== a + 1 && i !== a).map(cap1), T.quizAfterWhy(phaseLabs[a + 1], x), 'p');
        if (q3) quiz.push(q3);
      }
      const years = [...new Set(sents.map(x => (String(x).match(/\b1[0-9]\d{2}\b|\b20[0-2]\d\b/g) || [])).flat())];
      if (years.length >= 3 && quiz.length < 2) {
        const yi = sents.map((x, i) => i).filter(i => { const y = String(sents[i]).match(/\b1[0-9]\d{2}\b|\b20[0-2]\d\b/g) || []; return y.length === 1 && wc(sents[i]) >= 6 && wc(sents[i]) <= 30 && !/^\d/.test(sents[i]) && !labelOf(sents[i]); });
        const si = yi[hash(title + 'y') % Math.max(1, yi.length)];
        if (si != null) { const y = String(sents[si]).match(/\b1[0-9]\d{2}\b|\b20[0-2]\d\b/)[0]; const q6 = mcq(T.quizBlank(endDot(String(sents[si]).replace(y, '_____'))), y, years.filter(x => x !== y).sort((a, b) => Math.abs(a - y) - Math.abs(b - y)), endDot(sents[si]), 'y', true); if (q6) quiz.push(q6); }
      }
      for (const si of concepts) {
        if (quiz.length >= 2) break;
        const s = sents[si], t = termOf(s); if (!t) continue;
        const re = new RegExp('\\b' + tName(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
        if (!re.test(s) || wc(s) > 34 || !blankOk(s, t) || (sv && new RegExp('\\b(?:en|ett)\\s+' + tName(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(s))) continue;
        const blank = endDot(s.replace(re, '_____')).replace(sv ? /\b(en|ett)\s+_____/i : /\b(an?)\s+_____/i, (m, a) => (sv ? (/^E/.test(a) ? 'En/ett' : 'en/ett') : (/^A/.test(a) ? 'A(n)' : 'a(n)')) + ' _____');
        const q2 = mcq(T.quizBlank(blank), tName(t), terms.filter(u => u !== t).slice(0, 8).map(tName), endDot(cutWords(s, 30)), 'b' + si);
        if (q2 && !quiz.some(q => q.q === q2.q)) quiz.push(q2);
      }
      // the own-words question is about the topic when the first question already asked about the defined term
      const rt = usedDef && terms[0] && terms[0] !== defTerm ? terms[0] : defTerm || terms[0];
      if (rt) quiz.push({ kind: 'recall', q: T.recallQ(rt === terms[0] && subject ? topic : lowName(rt)), answer: endDot(cutWords(sents[defs.has(rt.key) ? defs.get(rt.key) : concepts[0] || 0], 40)) });
      // the question scene asks the same as quiz item 1, as in the AI writer's template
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
      // an explanation's sentence that the text already says (nearly word for word) is left out
      const cwds = x => words(x).filter(w => !STOP.has(w) && w.length > 1).map(stem);
      const textBags = sents.map(x => new Set(cwds(x)));
      const said = x => { const b = cwds(x); return textBags.some(t => b.filter(w => t.has(w)).length >= Math.max(3, b.length * 0.6)); };
      // "Litmus is a dye that changes colour: it turns red in acids and blue in alkalis." after the text's "Litmus turns red
      // in acids and blue in alkalis": only the new part ("Litmus is a dye that changes colour.") is said
      const allBag = new Set(sents.flatMap(cwds).map(w => w.slice(0, 5)));
      // …and only when that part says something new: "Litmus is a dye that changes colour" after "Indicators change colour"
      // only adds "dye", which is no answer to "what's litmus?"
      // A sentence that says what the word itself is ("Den resulterande kraften är summan av alla krafter…") is the point of
      // the explanation: it goes only when the text says nearly all of it already; its tail that the text says is cut.
      const coverOf = x => { const b = cwds(x); if (!b.length) return 1; return Math.max(...textBags.map(t => b.filter(w => t.has(w)).length / b.length)); };
      const definesIt = (x, term) => { const f = String(term || '').toLowerCase().split(/\s+/)[0].slice(0, 5); return !!f && new RegExp('^(?:the |an? |den |det |de |en |ett )?' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(x) && /^(?:\S+\s+){0,4}?(?:is|are|was|were|means|är|var|betyder|kallas)\s/i.test(x); };
      const newPart = (x, term) => {
        const hd = /^(.{12,}?)\s*(?:[:;–—]|,\s+(?:which|that|it|so|and it)\s)/.exec(x);
        if (definesIt(x, term)) {
          if (coverOf(x) >= 0.85) return '';
          return hd && cwds(hd[1]).length >= 2 && coverOf(x.slice(hd[0].length)) >= 0.6 ? hd[1].replace(/[,;:\s]+$/, '') + '.' : x;
        }
        if (!said(x)) return x; if (!hd || cwds(hd[1]).length < 3 || said(hd[1])) return '';
        const fresh = cwds(hd[1]).slice(1).filter(w => !allBag.has(w.slice(0, 5))); return fresh.length >= 2 ? hd[1].replace(/[,;:\s]+$/, '') + '.' : ''; };
      const firstAt = it => { const m = re(it.term).exec(text); return m ? m.index : 1e9; };
      exp.sort((a, b) => (b.kind === 'topic') - (a.kind === 'topic') || firstAt(a) - firstAt(b));
      const usedTexts = new Set(), usedPages = new Set();
      for (const it of exp) {
        if (wiki.length >= (opts.len === 'whole' && scenes.length >= 20 ? 6 : 4)) break;
        // the same article twice ("centromere", "centromeres") is explained once
        if (usedPages.has(String(it.page).toLowerCase()) || usedTexts.has(flat(it.text).slice(0, 80))) continue;
        if (X && X.defines && (X.defines(text, it.term, lg) || X.defines(text, bare(it.page), lg))) continue;
        if (all.includes(flat(it.text).slice(0, 80))) continue;
        // the topic's own explanation answers "What actually is mitosis?" whole (the text's own sentences that only say it
        // again are left out later); another explanation keeps only what is new, and a sentence that leans on one that was
        // left out ("Living things use it to grow…", "It carries the cell's genes.") goes with it
        const parts0 = X && X.sentencesOf ? X.sentencesOf(it.text) : [it.text], kept0 = [];
        parts0.forEach((x, i) => { const k = it.kind === 'topic' ? x : newPart(x, it.term); kept0.push(k && i > 0 && !kept0[i - 1] && LEANS.test(k) ? '' : k); });
        const own = kept0.filter(Boolean).join(' ').trim();
        if (!own) continue;
        const ns = [it.term, it.page].filter(w => bare(w));
        let sc = null, word = '';
        // the topic's own explanation answers the opening question, at the start of the first scene
        if (it.kind === 'topic') { sc = scenes.find(room) || null; word = it.page; }
        else for (const s of scenes) { if (!room(s)) continue; const w = ns.find(n => re(n).test(s.narration)); if (w) { sc = s; word = w; break; } }
        if (!sc) continue;
        (sc.explain = sc.explain || []).push({ term: bare(word), text: own.replace(/\s+/g, ' ').trim(), topic: it.kind === 'topic' });
        usedPages.add(String(it.page).toLowerCase()); usedTexts.add(flat(it.text).slice(0, 80));
        // a word another explanation leans on comes first ("chromosome" before "a centromere is the part of a chromosome")
        if (sc.explain.length === 2 && !sc.explain[0].topic && re(sc.explain[1].term).test(sc.explain[0].text)) sc.explain.reverse();
        wiki.push({ page: it.page, site: it.site });
      }
    }
    const net = spokenNet();                                       // nothing the voice can't read, in any line
    if (net && net.spoken) scenes.forEach(s => { s.narration = net.spoken(s.narration, sv ? 'sv' : 'en'); (s.explain || []).forEach(e => { e.text = net.spoken(e.text, sv ? 'sv' : 'en'); }); });
    // one voice: "Put simply, friction is…" after the scene's own words
    if (!opts.duo) scenes.forEach(s => { (s.explain || []).forEach(e => { if (e.topic) s.narration = e.text + ' ' + s.narration; else s.narration += ' ' + (sv ? 'Enkelt uttryckt: ' : 'Put simply, ') + (named(e.text.split(/\s/)[0]) ? e.text : lcFirst(e.text)); }); });
    if (opts.duo) talkItThrough(scenes, { sv, homework, whole, term: duoTerm, isAre, withA, names: opts.duo, named, person: personName, past, text, pastText, cards: typeof allCards !== 'undefined' ? allCards : [] });
    // Momo's questions name things too ("What actually is VSEPR theory?"): every line is read the way it is said ("vesper")
    if (opts.duo && net && net.spoken) scenes.forEach(s => { (s.lines || []).forEach(l => { l.text = net.spoken(l.text, sv ? 'sv' : 'en'); }); s.narration = net.spoken(s.narration, sv ? 'sv' : 'en'); });
    if (opts.duo) {}
    else for (let i = scenes.length - 1; i >= 0; i--) if (!String(scenes[i].narration || '').trim()) scenes.splice(i, 1);
    // the page shows at most 120 characters of board text: a longer one ends at a comma or a word, with "…", never mid-word
    const fitBoard = t => { if (t.length <= 118) return t; const m = /^(.{40,114}?)[,;:–—](?=\s)/.exec(t); return (m ? m[1].trim() : shortPhrase(t.replace(/…$/, ''), 112)) + '…'; };
    scenes.forEach(s => { delete s.explain; if (s.screen) { delete s.screen.ownTitle; if (typeof s.screen.text === 'string') s.screen.text = fitBoard(s.screen.text); } });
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
    const tt = topicOf(lec.title, sv);
    if (lec.title && wc(tt) <= 5 && !/\d/.test(tt) && tt !== (sv ? 'det här' : 'this')) term = tt;
    else for (const s of lec.scenes) {
      const m = ((s.screen && s.screen.items) || []).map(x => String(x).match(/\*([^*]{2,60})\*/)).find(Boolean);
      if (m) { term = m[1].trim(); break; }
    }
    if (!term) term = tt;
    const before = lec.scenes.map(s => s.narration);
    talkItThrough(lec.scenes, { sv, homework: opts.mode === 'homework', term, isAre: IS_ARE, withA: withAFor(sv), names: opts.duo, text: before.join(' '), aiHook: true });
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

  /** the words a text uses without explaining them, to look up (at most five) */
  const keyTerms = text => { try { const r = write(String(text || '').slice(0, 20000), { len: 'standard', keyTermsOnly: true }); return Array.isArray(r) ? r : []; } catch (e) { return []; } };
  const api = Object.freeze({ write, detect, sentences, findFormula, toLatex, duoize, splitLine, tidyNotes, keyTerms, cleanPaste, cleanHtml, looksLikeWebPage, texToText });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLWriter = api;
})(typeof self !== 'undefined' ? self : this);
