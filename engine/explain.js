/* Doomscroll Lectures: explanations from Wikipedia, next to the homework.

   The pasted text stays what a video teaches. Before a script is written, the text's topic and its section headings
   ("Friction", "What is a force?") are looked up on Wikipedia: Simple English Wikipedia first for an English text (it is
   written for learners), then English Wikipedia; Swedish Wikipedia for a Swedish text. The first one or two sentences of
   each article that is really about the same thing as the text become a short explanation:
   - the AI writers get them as a reference, to explain the text's words and ideas more clearly and correctly
     (engine/aiprompt.js);
   - the built-in writer, which can only reuse the text's own sentences, has the student ask what a word means when the
     text uses it without explaining it, and the teacher answers with the plain explanation (engine/writer.js).

   What is never used: a list of meanings, an article about another meaning of the word (it has to share words with the
   text), a redirect to a part of an article, or a first sentence too long to follow when spoken.
   Privacy: only the names looked up go to Wikipedia, never the pasted text. Wikipedia's rules ask apps to keep their
   requests few: all the names go in one request a site, at most six names a video, each looked up once (the answer is
   kept for a month), and nothing more is asked once Wikipedia says it is busy or can't be reached.
   Licence: Wikipedia's text is CC BY-SA 4.0. A video that uses it names the articles, the licence and where to find them
   on its end card and in the video file. */
(function (root) {
  'use strict';
  const DAY = 86400000, MAX_NAMES = 6, MAX_TERMS = 10, MAX_FIRST = 300;
  // the Wikipedias names are looked up in (as in engine/pictures.js), and Simple English Wikipedia for English texts
  const LANGS = ['en', 'sv', 'de', 'fr', 'es', 'it', 'nl', 'da', 'no', 'fi', 'pl', 'pt'];
  const SITES = ['simple'].concat(LANGS);
  const sitesFor = lang => lang === 'en' ? ['simple', 'en'] : LANGS.includes(lang) ? [lang] : [];
  const apiOf = site => 'https://' + site + '.wikipedia.org/w/api.php';
  const qs = o => Object.keys(o).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(o[k])).join('&');
  const BASE = { action: 'query', format: 'json', formatversion: '2', origin: '*' };
  const EXTRACT = { prop: 'extracts|pageprops', exintro: '1', explaintext: '1', exlimit: '20', ppprop: 'disambiguation', redirects: '1' };
  const langOf = o => String((o && o.lang) || 'en').slice(0, 2).toLowerCase();

  /* ---------- words ---------- */
  const words = s => String(s || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const STOP = {
    en: new Set(('the a an and or but of to in on at by for with from as is are was were be been being it its this that these those which who whom whose what when where why how ' +
      'than then so such not no can could may might must shall should will would do does did has have had there their they them he she his her we our you your me my ' +
      'one two also into onto over under about between after before more most other some any each all very just only many much both either neither same own well ' +
      'called known used often usually sometimes made make makes thing things way ways part kind type form example something someone').split(' ')),
    sv: new Set(('och eller men av till i på vid för med från som är var vara varit blir blev bli det den de dem detta denna dessa vilken vilket vilka vad när var varför hur ' +
      'än sedan så inte ingen inget kan kunde får fick ska skulle vill ville gör gjorde har hade där deras han hon hans hennes vi vår ni er jag mig min en ett också ' +
      'in över under om mellan efter innan mer mest andra annan annat någon något några varje alla mycket bara många samma egen kallas används ofta sak saker sätt del typ').split(' '))
  };
  const stemOf = (w, lang) => {
    if (lang === 'sv') w = w.replace(/(?:ernas|arnas|ornas|erna|arna|orna|ens|ets|en|et|na|ar|er|or)$/, '');
    else w = w.replace(/(?:'s|ies|ing|ed|es|s)$/, '').replace(/e$/, '');
    return w.slice(0, 6);
  };
  const bag = (s, lang) => { const st = STOP[lang] || STOP.en; return new Set(words(s).filter(w => w.length > 2 && !st.has(w) && !/^\d+$/.test(w)).map(w => stemOf(w, lang))); };
  const key = (s, lang) => [...bag(s, lang)].sort().join(' ');

  /* ---------- sentences ---------- */
  const ABBR = /^(?:[A-Za-z]|e\.g|i\.e|etc|vs|approx|ca|c|no|nos|vol|fig|figs|st|mt|dr|mr|mrs|ms|jr|sr|prof|inc|ltd|co|corp|bl\.a|t\.ex|d\.v\.s|osv|kl|nr|s\.k|jfr|resp|ung)$/i;
  /** a paragraph's sentences; "U.S.", "e.g." and initials don't end one */
  function sentencesOf(t) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    const out = [], re = /[.!?]+["”’)\]]*\s+(?=["“‘(]?[\p{Lu}\p{N}])/gu;
    let start = 0, m;
    while ((m = re.exec(t))) {
      const end = m.index + m[0].trimEnd().length, piece = t.slice(start, end);
      const last = (/(\S+?)[.!?]+["”’)\]]*$/.exec(piece) || [])[1] || '';
      if (/\./.test(last) || ABBR.test(last)) continue;
      out.push(piece.trim()); start = m.index + m[0].length;
    }
    const rest = t.slice(start).trim(); if (rest) out.push(rest);
    return out;
  }

  /* ---------- what is looked up ---------- */
  const GENERIC = {
    en: /^(?:introduction|intro|summary|recap|review|revision|overview|background|conclusions?|exercises?|questions?|answers?|examples?|example \d+|solutions?|key (?:terms|words|points|ideas|facts|concepts)|glossary|vocabulary|words|notes?|homework|tasks?|task \d+|practice|test yourself|quiz|definitions?|contents|references|sources|bibliography|further reading|learning (?:goals|objectives|outcomes)|objectives|aims?|goals?|worksheet|appendix|activities|activity|discussion|reflection|facts?|important|remember|tips?|methods?|results?|theory|part \d+|section \d+)$/i,
    sv: /^(?:inledning|introduktion|sammanfattning|repetition|översikt|bakgrund|slutsats(?:er)?|övningar|övning|frågor|fråga|svar|exempel|lösningar?|begrepp|nyckelord|ordlista|ord|anteckningar|läxa|läxor|uppgifter|uppgift(?: \d+)?|testa dig själv|instuderingsfrågor|definitioner|innehåll|källor|referenser|mål|lärandemål|kunskapsmål|arbetsblad|bilaga|diskussion|reflektion|fakta|viktigt|kom ihåg|tips|metod|resultat|teori|del \d+|avsnitt \d+)$/i
  };
  const NUMBERED = /^(?:chapter|unit|lesson|part|section|topic|module|week|kapitel|avsnitt|del|lektion|tema|vecka|område)\s+[\dIVXivx]+[a-z]?\s*[:.\-–—]?\s*/i;
  const WHAT = { en: /^what\s+(?:is|are|was|were|does|do)\s+(?:a\s+|an\s+|the\s+)?(.+?)(?:\s+mean)?\s*\??$/i, sv: /^vad\s+(?:är|var|betyder|menas med)\s+(?:en\s+|ett\s+)?(.+?)\s*\??$/i };
  /** a heading or a title as a name to look up ("Chapter 3: Forces and motion" → "Forces and motion", "What is a
      force?" → "force"), or '' for one that names nothing ("Summary", "How does it work?", "Task 3") */
  function nameOf(h, lang) {
    let t = String(h || '').replace(/[*_`#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(NUMBERED, '').replace(/^\d+(?:\.\d+)*[.)]?\s+/, '').replace(/^[-–—:•·]+\s*/, '').trim();
    const m = (WHAT[lang] || WHAT.en).exec(t);
    if (m) t = m[1]; else if (/\?\s*$/.test(t)) return '';
    t = t.replace(/[.:;,!?]+$/, '').trim();
    if (t.length < 2 || t.length > 60 || !/\p{L}/u.test(t) || t.split(' ').length > 5) return '';
    if ((GENERIC[lang] || GENERIC.en).test(t) || /[=<>{}[\]\\^$%]/.test(t)) return '';
    return t;
  }
  /** what to look up: the topic (the title given, else the first heading) and the section headings, at most six */
  function names(text, opts) {
    opts = opts || {};
    const lang = langOf(opts);
    if (!sitesFor(lang).length) return [];
    const heads = [];
    for (const line of String(text || '').slice(0, 300000).split('\n')) { const m = /^\s{0,3}#{1,4}\s+(.+?)\s*#*\s*$/.exec(line); if (m) heads.push(m[1]); }
    const out = [], seen = new Set();
    const add = (raw, kind) => { const q = nameOf(raw, lang), k = q.toLowerCase(); if (!q || seen.has(k) || out.length >= MAX_NAMES) return; seen.add(k); out.push({ q, kind }); };
    if (nameOf(opts.title, lang)) add(opts.title, 'topic');
    for (const h of heads) add(h, out.length ? 'head' : 'topic');
    // the hard words the text uses without explaining them ("centromere", "nuclear membrane"), from the built-in writer,
    // with the forms a Swedish article is called by ("kloroplaster": "kloroplast", "cellkärnan": "cellkärna")
    let terms = [];
    try { terms = Array.isArray(opts.terms) ? opts.terms : root.DSLWriter && root.DSLWriter.keyTerms ? root.DSLWriter.keyTerms(text) : []; } catch (e) { terms = []; }
    const addT = q => { const k = String(q).toLowerCase(); if (!q || seen.has(k) || out.length >= MAX_NAMES + MAX_TERMS) return; seen.add(k); out.push({ q, kind: 'term' }); };
    terms.slice(0, 6).forEach(t => { t = String(t || '').trim(); if (!t || t.split(' ').length > 3 || (GENERIC[lang] || GENERIC.en).test(t)) return;
      addT(t);
      if (lang === 'sv') [t.replace(/(?:erna|arna|orna)$/, ''), t.replace(/an$/, 'a'), t.replace(/(?:en|et)$/, ''), t.replace(/(?:er|ar|or)$/, '')].filter(v => v !== t && v.length >= 4).slice(0, 2).forEach(addT);
      else if (/ies$/.test(t)) addT(t.replace(/ies$/, 'y'));                          // "colonies": "colony"
      else if (/[^su]s$/.test(t) && !/(?:is|us|ss)$/.test(t)) addT(t.replace(/s$/, ''));
    });
    return out;
  }

  /* ---------- an article's first sentences, ready to say ---------- */
  /** the first sentence of the article's first paragraph (and the second, when both are short), with no brackets,
      pronunciations or footnotes; '' when it is a list of meanings or too long to follow when spoken */
  function extractText(s, o) {
    const max = (o && o.max) || 260;
    let t = String(s || '').split(/\n+/).map(x => x.trim()).filter(Boolean)[0] || '';
    for (let k = 0; k < 4; k++) t = t.replace(/\s*\([^()]*\)/g, '').replace(/\s*\[[^[\]]*\]/g, '');
    t = t.replace(/[()[\]]/g, '').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ')
      .replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
    if (!t || /:$/.test(t) || /\b(?:may|can|might) (?:also )?refer to\b|\bkan (?:syfta|avse) på\b|\bkan betyda\b/i.test(t)) return '';
    const ss = sentencesOf(t);
    if (!ss.length || ss[0].length > MAX_FIRST || !/[.!?]["”’]?$/.test(ss[0])) return '';
    return ss[1] && ss[0].length + 1 + ss[1].length <= max ? ss[0] + ' ' + ss[1] : ss[0];
  }
  /** is an explanation about the same things as the text? It shares words with it, other than the name itself (two
      words, or one in a short text) */
  /* a science word's article that shares no other word with the text ("An ion is an atom or a molecule that has an
     electric charge…" for a text about acids) is still the right meaning when both are about science; a tool called
     "spindle" in a text about cells is not */
  const SCIENCE = /(?:^|[^\p{L}])(?:atoms?|molecules?|electrons?|protons?|neutrons?|charge|chemicals?|particles?|energy|cells?|organisms?|plants?|reactions?|substances?|elements?|compounds?|proteins?|tissues?|force|forces|mass|solution|liquid|gas|atomer|atom|molekyl(?:er)?|elektron(?:er)?|laddning|kemisk[at]?|partik(?:el|lar)|energi|cell(?:er|en)?|organism(?:er)?|växt(?:er)?|reaktion(?:er)?|ämne[nt]?|grundämne[nt]?|kraft(?:er)?|massa|lösning|vätska)(?![\p{L}])/iu;
  const sameField = (expl, source) => SCIENCE.test(String(expl)) && SCIENCE.test(String(source));
  function relevant(expl, source, name, lang, min) {
    lang = lang || 'en';
    const own = bag(name, lang), a = bag(expl, lang), b = bag(source, lang);
    let n = 0; a.forEach(w => { if (!own.has(w) && b.has(w)) n++; });
    return n >= (min || (b.size < 80 ? 1 : 2));
  }
  const DEF = {
    en: /^(?:an? |the )?(.{2,48}?)\s+(?:is|are|means|refers to|is called|are called|is known as|describes|is defined as)\s+(.{6,})$/i,
    sv: /^(?:en |ett |den |det )?(.{2,48}?)\s+(?:är|kallas|betyder|innebär|beskriver)\s+(.{6,})$/i
  };
  /** does the text explain a word itself ("Friction is a force that…")? */
  function defines(text, term, lang) {
    lang = lang === 'sv' ? 'sv' : 'en';
    const k = key(term, lang); if (!k) return false;
    // "Glucose is used for respiration" says what it is for, not what it is
    const NOTDEF = lang === 'sv' ? /^(?:också|inte|ofta|mycket|viktig|viktigt|används|behövs|gjord|gjort|del av)\b/i : /^(?:used|made|found|able|also|not|very|often|usually|mainly|important|needed|part of|different|similar|like|unlike)\b/i;
    return String(text || '').split(/\n+/).some(p => sentencesOf(p).some(s => { const m = DEF[lang].exec(s.trim()); return !!m && key(m[1], lang) === k && !NOTDEF.test(m[2]); }));
  }

  /* ---------- the look-up ---------- */
  const pagesOf = d => (d && d.query && Array.isArray(d.query.pages)) ? d.query.pages : [];
  const titleOk = t => typeof t === 'string' && t.trim().length > 0 && t.length <= 120 && !/[<>[\]{}|#\u0000-\u001f\u007f]/.test(t);
  // a stored explanation, checked again before it is used
  const itemOk = it => !!it && typeof it === 'object' && typeof it.term === 'string' && it.term.length <= 60 && typeof it.text === 'string' && it.text.length > 0 && it.text.length <= 400 &&
    titleOk(it.page) && SITES.includes(it.site) && (it.kind === 'topic' || it.kind === 'head');
  // the article a name leads to: through MediaWiki's spelling of the title and its redirects; none when a redirect
  // leads to a part of an article (its first sentences are about something else)
  function pageFor(data, q) {
    const qy = (data && data.query) || {}, pages = new Map(pagesOf(data).map(p => [p.title, p]));
    let t = q;
    for (const n of Array.isArray(qy.normalized) ? qy.normalized : []) if (n && n.from === t) { t = n.to; break; }
    if (!pages.has(t)) t = t.charAt(0).toUpperCase() + t.slice(1);
    for (const r of Array.isArray(qy.redirects) ? qy.redirects : []) if (r && r.from === t) { if (r.tofragment) return null; t = r.to; break; }
    return pages.get(t) || null;
  }
  // a search hit is the topic's article when every word of its title is in the topic ("Force" for "Forces and motion")
  const within = (title, q, lang) => { const a = bag(String(title).replace(/\s*\([^)]*\)/g, ''), lang), b = bag(q, lang); return a.size > 0 && [...a].every(w => b.has(w)); };
  function itemOf(pg, site, w, source, lang) {
    if (!pg || pg.missing || pg.invalid || (pg.pageprops && Object.prototype.hasOwnProperty.call(pg.pageprops, 'disambiguation')) || !titleOk(pg.title)) return null;
    const text = extractText(pg.extract);
    if (!text || !(relevant(text, source, w.q + ' ' + pg.title, lang, w.kind === 'topic' ? 1 : 0) || (w.kind === 'term' && sameField(text, source)))) return null;
    return { term: w.q, text, page: pg.title, site, kind: w.kind };
  }
  /** the explanations for a text.
      io: { json(url, signal), get(key), set(key, value) } (the page's, as for the pictures)
      opts: { lang ('en', 'sv', …), title (the topic, when the text has no heading), signal }
      returns { items: [{ term, text, page, site, kind }], tried, offline, busy } */
  async function find(source, io, opts) {
    opts = opts || {};
    const lang = langOf(opts), sites = sitesFor(lang), signal = opts.signal;
    const out = { items: [], tried: 0, offline: false, busy: false };
    const want = names(source, opts); if (!want.length || !sites.length || !io) return out;
    let failed = false;
    const stopped = () => !!(signal && signal.aborted) || out.offline || out.busy || failed;
    const json = async url => {
      out.tried++;
      try { return await io.json(url, signal); }
      catch (e) {
        if (e && e.code === 'rate') out.busy = true;
        else if (!(signal && signal.aborted) && (e instanceof TypeError || (e && e.code === 'net'))) out.offline = true;
        else failed = true;
        throw e;
      }
    };
    const ck = q => 'wx:' + lang + ':' + q.toLowerCase();
    const found = new Map(), known = new Set(), keep = new Map();
    for (const w of want) {
      let c = null; try { c = io.get ? await io.get(ck(w.q)) : null; } catch (e) { c = null; }
      if (c && typeof c.at === 'number' && Date.now() - c.at < (c.r ? 30 : 3) * DAY && (c.r === null || itemOk(c.r))) { known.add(w.q); if (c.r) found.set(w.q, c.r); }
    }
    // every name as an article's title, all in one request a site (Simple English Wikipedia first)
    for (const site of sites) {
      const left = want.filter(w => !known.has(w.q) && !found.has(w.q)); if (!left.length || stopped()) break;
      let data; try { data = await json(apiOf(site) + '?' + qs(Object.assign({}, BASE, EXTRACT, { titles: left.map(w => w.q).join('|') }))); } catch (e) { break; }
      for (const w of left) { const it = itemOf(pageFor(data, w.q), site, w, source, lang); if (it) { found.set(w.q, it); keep.set(w.q, it); } }
    }
    // the topic by a search, when its name is no article's title
    const topic = want.find(w => w.kind === 'topic');
    if (topic && !known.has(topic.q) && !found.has(topic.q)) {
      for (const site of sites) {
        if (stopped()) break;
        let data; try { data = await json(apiOf(site) + '?' + qs(Object.assign({}, BASE, EXTRACT, { generator: 'search', gsrsearch: topic.q, gsrlimit: '3', gsrnamespace: '0' }))); } catch (e) { break; }
        const hits = pagesOf(data).filter(p => p && !p.missing).sort((a, b) => (a.index || 0) - (b.index || 0));
        const it = itemOf(hits.find(h => within(h.title, topic.q, lang)), site, topic, source, lang);
        if (it) { found.set(topic.q, it); keep.set(topic.q, it); break; }
      }
    }
    // kept for next time: an explanation for a month, "nothing on Wikipedia" for three days (not when it couldn't ask)
    if (!stopped()) for (const w of want) if (!known.has(w.q) && !keep.has(w.q)) keep.set(w.q, null);
    if (io.set) for (const [q, r] of keep) { try { await io.set(ck(q), { at: Date.now(), r }); } catch (e) { /* asked again next time */ } }
    const seen = new Set();
    out.items = want.map(w => found.get(w.q)).filter(it => { if (!it) return false; const k = it.site + ':' + it.page; if (seen.has(k)) return false; seen.add(k); return true; });
    return out;
  }

  /* ---------- credits ---------- */
  /** the articles a video used, checked: only Wikipedia articles of the sites above, each once, at most eight */
  function cleanWiki(list) {
    const out = [], seen = new Set();
    for (const x of Array.isArray(list) ? list : []) {
      if (!x || typeof x !== 'object' || !SITES.includes(x.site) || !titleOk(x.page)) continue;
      const page = x.page.replace(/\s+/g, ' ').trim(), k = x.site + ':' + page;
      if (seen.has(k)) continue; seen.add(k);
      out.push({ page, site: x.site }); if (out.length >= 8) break;
    }
    return out;
  }
  const pageUrl = it => 'https://' + it.site + '.wikipedia.org/wiki/' + encodeURI(String(it.page).replace(/ /g, '_'));
  /** the end card's line */
  const credit = list => cleanWiki(list).length ? 'Explanations: Wikipedia (CC BY-SA 4.0)' : '';
  /** the video file's credit: each article with where to find it, and the licence, as CC BY-SA asks */
  function fileCredit(list) {
    const l = cleanWiki(list); if (!l.length) return '';
    return 'Explanations from Wikipedia, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/): ' + l.map(it => it.page + ' (' + pageUrl(it) + ')').join(', ');
  }

  const api = Object.freeze({ names, nameOf, extractText, sentencesOf, relevant, defines, find, cleanWiki, credit, fileCredit, pageUrl, sitesFor, SITES, LANGS });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLExplain = api;
})(typeof self !== 'undefined' ? self : this);
