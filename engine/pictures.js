/* Doomscroll Lectures: real pictures for every subject, from Wikipedia's picture library (Wikimedia Commons).

   A scene can show the real picture of what it is about: a painting of the storming of the Bastille, a map of a battle,
   a portrait of Napoleon, a diagram of the stages of mitosis, a model of a molecule, a photo of a volcano. The AI
   writers name the Wikipedia article for a scene (a PHOTO line, engine/aiprompt.js); for the other writers, pick()
   chooses a few scenes: in history, from the text's own headings and names; in other subjects, the topic, the scenes
   headed by a thing (a stage, a part, a term the text defines) and the key words the scenes talk about. resolve() then
   finds each article's picture and keeps it in this browser.

   What may be shown, and what never is:
   - Only freely licensed pictures stored on Wikimedia Commons and served from upload.wikimedia.org: public domain, CC0,
     CC BY or CC BY-SA (never non-commercial, no-derivatives or GFDL-only), the article's own main picture or, failing
     that, another picture in the same article. A Creative Commons picture is used only when its artist is named, and the
     artist, the licence and Wikimedia Commons are shown under it for as long as it is on screen (and written into the
     video file), as those licences ask.
   - Wars and other violent topics (the text, the scene or the article's categories say so): only paintings, drawings,
     maps, documents and portraits, never photos.
   - Bodies, illness and medicine (the text or the article's categories say so): only diagrams, drawings and paintings,
     never photos.
   - Never anything the picture's description or categories mark as gory, nude or a hate symbol, never a picture with
     personality rights, never a picture of a living person's article, never icons, flags, logos or signatures.
   The rules are cautious on purpose: a scene without a picture simply keeps its usual board.

   Privacy: only the names looked up ("Storming of the Bastille") go to Wikipedia, never the pasted text. Wikipedia's
   rules ask apps to keep their requests few: each name is looked up once (the answer is kept for a month), at most a
   set number a video, two at a time, and nothing more is asked once Wikipedia says it is busy or can't be reached. */
(function (root) {
  'use strict';
  const AP = () => (root && root.DSLAiPrompt) || (typeof self !== 'undefined' && self.DSLAiPrompt) || (() => { try { return require('./aiprompt.js'); } catch (e) { return null; } })();
  const DAY = 86400000, MAX_BYTES = 8e6;
  // the Wikipedias names are looked up in (the text's language; pictures are always checked on the English article)
  const LANGS = ['en', 'sv', 'de', 'fr', 'es', 'it', 'nl', 'da', 'no', 'fi', 'pl', 'pt'];
  const HOSTS = LANGS.map(l => 'https://' + l + '.wikipedia.org').concat(['https://commons.wikimedia.org', 'https://upload.wikimedia.org']);
  const apiOf = lang => 'https://' + (LANGS.includes(lang) ? lang : 'en') + '.wikipedia.org/w/api.php';
  const COMMONS = 'https://commons.wikimedia.org/w/api.php';
  const WIDTH = 1280;                     // one of Wikimedia's standard thumbnail widths (other widths are rate-limited)
  const FIELDS = 'License|LicenseShortName|Copyrighted|Restrictions|Categories|ImageDescription|ObjectName|Artist|DateTimeOriginal';
  const qs = o => Object.keys(o).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(o[k])).join('&');
  const BASE = { action: 'query', format: 'json', formatversion: '2', origin: '*' };
  const pageParams = lang => Object.assign({}, BASE, { redirects: '1', prop: 'pageimages|categories|pageprops|images' + (lang !== 'en' ? '|langlinks' : ''),
    piprop: 'name', pilicense: 'free', clshow: '!hidden', cllimit: 'max', ppprop: 'disambiguation', imlimit: 'max' }, lang !== 'en' ? { lllang: 'en' } : {});

  /* ---------- reading the metadata ---------- */
  const val = (ext, k) => { const v = ext && ext[k] && ext[k].value; return typeof v === 'string' ? v : v == null ? '' : String(v); };
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };
  /** HTML (Commons metadata) as plain text: no tags, no entities, no control or direction characters */
  function plain(s, max) {
    let t = String(s == null ? '' : s).replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<\/?(?:a|b|i|u|em|strong|span|bdi|small|sup|sub|abbr|font)\b[^>]*>/gi, '').replace(/<[^>]*>/g, ' ')
      .replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
        return ENT[e.toLowerCase()] || m;
      })
      .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ').replace(/\s+/g, ' ').trim();
    if (max && t.length > max) { const c = t.slice(0, max), k = c.lastIndexOf(' '); t = (k > max * 0.5 ? c.slice(0, k) : c).replace(/[\s,;:(–-]+$/, '') + '…'; }
    return t;
  }
  /** 'Public domain', 'CC0', 'CC BY 4.0', 'CC BY-SA 3.0' …, or '' for anything else (non-commercial, no-derivatives,
      GFDL-only, unknown) */
  function licenseOf(ext) {
    if (!ext || typeof ext !== 'object') return '';
    const lic = val(ext, 'License').toLowerCase().trim(), short = plain(val(ext, 'LicenseShortName'), 80);
    if (/^cc0\b|^cc-zero\b/.test(lic) || /^(?:cc0|cc zero|cc-zero)\b/i.test(short)) return 'CC0';
    if (lic === 'pd' || /^pd[-\s]/.test(lic) || /^(?:public domain|pd)\b/i.test(short)) return 'Public domain';
    const m = /^cc-by(-sa)?-([1-4]\.[0-5])(?:-[a-z0-9-]+)?$/.exec(lic) || (!lic && /^CC BY(-SA)? ([1-4]\.[0-5])(?:\s+[a-z]{2,10})?$/i.exec(short));
    return m ? 'CC BY' + (m[1] ? '-SA' : '') + ' ' + m[2] : '';
  }
  /** a licence the app may show (what licenseOf() gives), for checking a stored picture */
  const licOk = lic => typeof lic === 'string' && /^(?:Public domain|CC0|CC BY(?:-SA)? [1-4]\.[0-5])$/.test(lic);
  const needsCredit = lic => /^CC BY/.test(lic);
  const fileName = t => String(t || '').replace(/^(?:File|Image|Fil|Bild|Datei|Fichier|Archivo|Plik|Bestand|Ficheiro|Tiedosto|Kuva):/i, '').replace(/_/g, ' ').trim();

  /* ---------- what a picture is, and whether it may be shown ---------- */
  const MAP = /\b(?:maps?|atlas(?:es)?|cartograph\w*|karten?|cartes?|kartor?|mapas?|plans? of)\b/i;
  const DOC = /\b(?:documents?|treat(?:y|ies)|letters? (?:of|from|to|by)|manuscripts?|newspapers?|front pages?|posters?|proclamations?|declarations?|charters?|constitutions?|telegrams?|decrees?|edicts?|pamphlets?|banknotes?|postage stamps?|coins?|title pages?|broadsides?|leaflets?|petitions?|codex|codices|papyr(?:us|i)|inscriptions?)\b/i;
  const ART = /\b(?:paintings?|painted|oil on (?:canvas|panel|wood)|fresco(?:es|s)?|watercolou?rs?|gouache|engravings?|etchings?|lithographs?|woodcuts?|drawings?|sketch(?:es)?|illustrations?|mosaics?|tapestr(?:y|ies)|miniatures?|illuminat(?:ed|ions?)|murals?|caricatures?|cartoons?|pd-art|artworks?|sculptures?|statues?|busts?|reliefs?|stained glass)\b/i;
  const PORTRAIT = /\b(?:portraits?|headshots?)\b/i;
  const PHOTO = /\b(?:photo(?:graph)?s?|photography|photographers?|photographed|daguerreotypes?|ambrotypes?|tintypes?|snapshots?|taken with|fotograf\w*|fotos?)\b/i;
  // a diagram, a chart or a model (science pictures): shown whole, on white, never cropped
  const DIAGRAM = /\b(?:diagrams?|diagramm?e?n?|schematics?|schemas?|infographics?|flow ?charts?|charts?|graphs?|plots?|ball[- ]and[- ]stick|space[- ]filling|skeletal formulas?|structural formulas?|lewis (?:structures?|dot)|molecular (?:geometry|models?|structures?)|3d (?:models?|renders?|renderings?)|cross[- ]sections?|labell?ed|cutaway|vector graphics?|svg)\b/i;
  const GRAPHIC = /\b(?:corpses?|cadavers?|dead bod(?:y|ies)|dead (?:soldiers|people|men|women|children)|bodies of|human remains|mummif\w*|bog bod(?:y|ies)|blood(?:y|ied|shed)?|bleeding|gor(?:e|y)|wounded|wounds?|injur(?:y|ies|ed)|mutilat\w*|dismember\w*|decapitat\w*|behead\w*|severed|executions?|hang(?:ed|ings?)|lynch\w*|massacres?|atrocit(?:y|ies)|mass graves?|tortur\w*|starv\w*|emaciat\w*|war dead|fallen soldiers|casualt(?:y|ies)|killed|killings?|murder\w*|suicid\w*|autops(?:y|ies)|dissect\w*|guillotin\w*|burn(?:ed|t) alive|victims?|lik(?:en|högar)|döda kroppar)\b/i;
  const NUDE = /\b(?:nud(?:e|es|ity)|naked|topless|bare[- ]breasted|erotic\w*|sexual\w*|sex|genitals?|breasts?|buttocks|lingerie|pornograph\w*|prostitut\w*|brothels?)\b/i;
  const HATE = /\b(?:swastikas?|hakenkreuz\w*|nazi (?:flags?|symbols?|insignia|propaganda|salutes?|rall(?:y|ies)|banners?|eagles?)|antisemit\w*|anti-semit\w*|racist\w*|racism|blackface|ku klux klan|kkk|white supremac\w*|hate symbols?|totenkopf|ss insignia|sig runes)\b/i;
  const BAD_NAME = n => GRAPHIC.test(n) || NUDE.test(n) || HATE.test(n);
  // bodies, illness and medicine: a text about them, or an article filed under them, gets no photos
  const MEDICAL = /\b(?:anatom\w*|human body|organs?|diseases?|disorders?|syndromes?|infections?|infectious|illness(?:es)?|medic(?:al|ine|ines)|surger(?:y|ies)|surgical|injur(?:y|ies)|wounds?|tumou?rs?|cancers?|patholog\w*|symptoms?|parasit\w*|skin|rash(?:es)?|dermat\w*|blood|hearts?|lungs?|kidneys?|livers?|stomach|intestines?|brains?|skeletons?|bones?|muscles?|teeth|tooth|pregnan\w*|childbirth|reproducti\w*|puberty|menstrua\w*|genital\w*|sjukdom\w*|kroppen|organ(?:en|et)|blod(?:et)?|hjärta(?:t|n)?|lung(?:a|or|orna)|njur(?:e|ar|arna)|skelett(?:et)?|musk(?:el|ler|lerna)|hjärna(?:n)?)\b/gi;
  const medicalText = t => { const s = String(t || ''), n = (s.match(MEDICAL) || []).length; return n >= 3 || (n >= 1 && n / Math.max(0.3, s.length / 1000) >= 3); };
  const MED_CATS = /\b(?:anatomy|anatomical|human body|organs \(anatomy\)|diseases?|disorders?|syndromes?|infections?|infectious diseases|medical|medicine|surgery|surgical|injur\w*|wounds?|tumou?rs?|cancers?|pathology|symptoms?|parasit\w*|skin conditions?|dermatology|sexual|reproductive)\b/i;
  const medicalCats = cats => MED_CATS.test((cats || []).map(String).join(' | '));
  // what an article's categories say: a living person (no picture at all), a war or other violence (no photos)
  const livingCats = cats => (cats || []).some(c => /^(?:Category:)?(?:Living people|Possibly living people)$/i.test(String(c)));
  const CONFLICT = /\b(?:wars?|warfare|battles?|military (?:conflicts?|operations?|history|campaigns?|units?)|conflicts?|sieges?|invasions?|massacres?|genocides?|holocaust|ethnic cleansing|bombings?|airstrikes?|terroris[mt]\w*|insurgenc(?:y|ies)|rebellions?|revolts?|uprisings?|riots?|coups?|revolutions?|executions?|people executed|executed people|war crimes|mass murders?|murders?|pogroms?|atrocities|attacks?|killings?|shootings?|slavery|slave trade|lynchings?|famines?|crimes against humanity|persecutions?|deportations?|concentration camps?|nazis?|fascis[mt])\b/i;
  const conflictCats = cats => CONFLICT.test((cats || []).map(String).join(' | '));
  // icons, logos, flags, coats of arms, signatures and blank maps on Wikipedia pages are not pictures of anything
  const NOT_PICTURE = /(?:^|[\s_.,()-])(?:logo|icons?|symbol|emblem|coat[ _]of[ _]arms|flags?|flagge|ambox|question[ _]book|edit-clear|padlock|stub|disambig\w*|portal|nuvola|crystal[ _]clear|gnome|signatures?|unterschrift|namnteckning|blank|pictogram|arrow|locator|location[ _]map|relief[ _]map|pog|placeholder|wiki(?:pedia|source|quote|media|data|versity|voyage|news|books|species|tionary)|commons|audio|speaker|sound|increase|decrease|steady|tick|cross|check)(?:$|[\s_.,()-])/i;
  const fileOk = n => typeof n === 'string' && n.length < 240 && /\.(?:jpe?g|png|gif|svg|tiff?|webp|pdf|djvu)$/i.test(n) && !NOT_PICTURE.test(n) && !BAD_NAME(n);
  // the picture itself only from Wikimedia's own picture server, and only Commons files (never Wikipedia's local,
  // non-free ones)
  const THUMB = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/[^?#\s\\]+$/;
  const thumbOk = u => typeof u === 'string' && u.length < 1200 && THUMB.test(u);

  // the words that say what a picture is: its categories, its name, its title and its description
  const textOf = i => { const e = (i && i.extmetadata) || {}; return [val(e, 'Categories').replace(/\|/g, ' | '), i && i.name || '', plain(val(e, 'ObjectName'), 300), plain(val(e, 'ImageDescription'), 600)].join(' | ').replace(/\bhanging (?:gardens?|scrolls?|bridges?|lamps?|valleys?|baskets?)\b/gi, ' '); };
  function flags(i) {
    const t = textOf(i);
    return { map: MAP.test(t), doc: DOC.test(t), art: ART.test(t), portrait: PORTRAIT.test(t), photo: PHOTO.test(t), diagram: DIAGRAM.test(t) || /\.svg$/i.test(String(i && i.name || '')), t };
  }
  /** 'map', 'document', 'diagram' (a diagram, chart or model), 'portrait', 'painting' (any drawn or made artwork),
      'photo' or 'picture' */
  function kindOf(i) { const f = flags(i); return f.map ? 'map' : f.doc ? 'document' : f.diagram ? 'diagram' : f.portrait ? 'portrait' : f.art ? 'painting' : f.photo ? 'photo' : 'picture'; }
  /** '' when the picture may be shown, else why not. strict: a war or other violent topic. med: bodies, illness or
      medicine */
  function verdict(i, strict, med) {
    if (!i || !i.extmetadata) return 'no information';
    const lic = licenseOf(i.extmetadata); if (!lic) return 'not a free licence';
    if (needsCredit(lic) && !artistOf(i)) return 'no artist to credit';
    if (/personality|nazi|swastika/i.test(val(i.extmetadata, 'Restrictions'))) return 'restricted';
    const f = flags(i);
    // a diagram of the heart or of blood vessels may say "blood"; nothing else about it may be graphic
    if (GRAPHIC.test(f.diagram ? f.t.replace(/\bblood\b/gi, ' ') : f.t)) return 'graphic';
    if (NUDE.test(f.t)) return 'nudity';
    if (HATE.test(f.t)) return 'hate symbol';
    if (strict) {
      if (!(f.map || f.doc || f.art || f.portrait)) return 'not a painting, map, document or portrait';
      if (f.photo && !(f.portrait || f.map || f.doc)) return 'a photo';
    }
    if (med && !(f.diagram || f.art)) return 'not a diagram or drawing (body or medical topic)';
    return '';
  }
  // a usable picture: a real size, not a thin strip (a vector drawing is drawn at any size, so its thumbnail counts)
  function sizeOk(i) {
    const svg = /svg/i.test(i.mime || ''), w = svg ? Math.max(i.width | 0, i.thumbwidth | 0) : i.width | 0, h = svg ? Math.max(i.height | 0, i.thumbheight | 0) : i.height | 0;
    return w >= 300 && h >= 300 && w / h >= 0.3 && w / h <= 3.4;
  }
  /** the artist as the credit names them ('' when unknown) */
  function artistOf(i) {
    let t = plain(val(i.extmetadata, 'Artist'), 200).replace(/Link back to Creator infobox template/gi, ' ').replace(/\bwikidata:Q\d+\b/gi, ' ').replace(/\s*\((?:[^()]*\d{3,4}[^()]*)\)/g, ' ')
      .replace(/^(?:artist|author|painter|photographer|creator)\s*:\s*/i, '').replace(/\s+/g, ' ').trim();
    if (/^(?:unknown|anonymous|anonym|unbekannt|okänd|inconnu|desconocido|not provided)\b/i.test(t)) return '';
    return plain(t, 50);
  }
  /** the year the picture was made, if its record says ("1789", "c. 1790") */
  function dateOf(i) {
    const t = plain(val(i.extmetadata, 'DateTimeOriginal'), 120), y = /\b(1[0-9]{3}|20[0-2][0-9])\b/.exec(t);
    return y ? (/\b(?:circa|ca\.?|c\.|about|omkring)\s*$/i.test(t.slice(0, y.index)) ? 'c. ' : '') + y[1] : '';
  }
  /** the credit under a picture: "Jean-Pierre Houël, 1789 · Public domain · Wikimedia Commons" */
  function creditOf(p) {
    const who = [p && p.by, p && p.when].filter(Boolean).join(', ');
    return [who, p && p.lic, 'Wikimedia Commons'].filter(Boolean).join(' · ');
  }

  /* ---------- names and titles ---------- */
  const STOPW = new Set('the of and a an in on at to for de la le du des von van der och av i på el il die das'.split(' '));
  const cw = s => [...new Set((String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 1 && !STOPW.has(w)).map(w => w.replace(/(?:es|s)$/, '')))];
  /** is a search hit really the article asked for? (most of the asked words, few others) */
  function similar(q, title) {
    const a = cw(q), b = cw(title); if (!a.length || !b.length) return false;
    const inB = a.filter(w => b.includes(w)).length, extra = b.filter(w => !a.includes(w)).length;
    return (inB / a.length >= 0.6 && extra <= 3) || (inB >= 2 && inB / b.length >= 0.75);
  }
  const norm = q => String(q || '').toLowerCase().normalize('NFC').replace(/[_\s]+/g, ' ').trim();
  const allowedScene = s => s && s.screen && s.type !== 'recap' && !(Array.isArray(s.screen.formulas) && s.screen.formulas.length) && !s.screen.formula && !s.screen.graph && !s.screen.chart;
  const sceneText = s => [s.narration || '', ...((Array.isArray(s.lines) ? s.lines : []).map(l => l && l.text || ''))].join(' ');

  /* ---------- looking pictures up ---------- */
  function pagesOf(data) {
    const q = data && data.query, ps = q && Array.isArray(q.pages) ? q.pages : [];
    return ps.filter(p => p && typeof p === 'object').map(p => p.missing || p.invalid ? { missing: true, title: String(p.title || '') } : {
      title: String(p.title || ''), image: p.pageimage ? fileName(p.pageimage) : '',
      cats: (Array.isArray(p.categories) ? p.categories : []).map(c => String(c && c.title || '')),
      images: (Array.isArray(p.images) ? p.images : []).map(x => fileName(x && x.title)).filter(Boolean),
      disambig: !!(p.pageprops && typeof p.pageprops === 'object' && 'disambiguation' in p.pageprops),
      en: String(((Array.isArray(p.langlinks) ? p.langlinks : []).find(l => l && l.lang === 'en') || {}).title || ''),
      index: p.index | 0
    });
  }
  function infosOf(data) {
    const m = new Map(), q = data && data.query, ps = q && Array.isArray(q.pages) ? q.pages : [];
    ps.forEach(p => {
      const ii = p && !p.missing && Array.isArray(p.imageinfo) && p.imageinfo[0]; if (!ii) return;
      const name = fileName(p.title);
      m.set(name, { name, mime: String(ii.mime || ''), width: ii.width | 0, height: ii.height | 0, thumburl: ii.thumburl || ii.url, thumbwidth: (ii.thumbwidth || ii.width) | 0, thumbheight: (ii.thumbheight || ii.height) | 0, extmetadata: ii.extmetadata || {} });
    });
    return m;
  }
  // the other pictures in an article, best first: ones whose names share the article's words, maps first in war topics,
  // diagrams first in body and medical topics
  function others(pg, strict, med) {
    const words = cw(pg.title);
    const score = n => { const nn = cw(n); let s = words.filter(w => nn.includes(w)).length * 2; if (MAP.test(n)) s += strict ? 3 : 1; if (ART.test(n) || PORTRAIT.test(n)) s += 1; if (DIAGRAM.test(n) || /\.svg$/i.test(n)) s += med ? 3 : 1; if ((strict || med) && PHOTO.test(n)) s -= 3; return s; };
    return pg.images.filter(n => n !== pg.image && fileOk(n)).map(n => [n, score(n)]).filter(x => x[1] >= 2).sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 8);
  }

  /* is an article about the text's subject? A word can name something else entirely ("equator" in a chemistry text is
     not the Earth's): at least one word of its categories, other than its own name, must be in the text */
  const CAT_STOP = new Set('article articles page pages wikipedia stub stubs containing using with from category categorie commons media file template terminology term concept topic list science theory theorie english language word name'.split(' '));
  function relevant(pg, q, words) {
    const own = new Set(cw(q).concat(cw(pg.title)));
    const cats = new Set((pg.cats || []).flatMap(c => cw(String(c).replace(/^[^:]*:/, ''))).filter(w => w.length >= 4 && !own.has(w) && !CAT_STOP.has(w)));
    if (!cats.size) return true;                                         // nothing to judge by
    for (const w of cats) if (words.has(w)) return true;
    return false;
  }
  /** Find a picture for every scene that asks for one (screen.pic = an article title), download it and keep it
      (io.keep). A scene gets { q, file, page, by, lic, when, kind, w, h }; a scene with no suitable picture loses its
      request and keeps its board.
      io: { json(url, signal), blob(url, signal), keep(file, blob), has(file), get(key), set(key, value) }
      opts: { lang (of the titles), source (the text: a violent or medical one means no photos), topic (the video's topic,
      to tell apart words with several meanings), check (the names were chosen from the text's words, not by a writer
      that knows the subject: an article must be about the text's subject, the opening scene's topic aside), signal,
      max, onProgress(done, n) }
      returns { found, tried, offline, busy } */
  async function resolve(lec, io, opts) {
    opts = opts || {};
    const out = { found: 0, tried: 0, offline: false, busy: false };
    const scenes = (lec && Array.isArray(lec.scenes)) ? lec.scenes : [], signal = opts.signal;
    const lang = LANGS.includes(opts.lang) ? opts.lang : 'en', A = AP();
    const lectureStrict = !!opts.strict || !!(A && A.violentText && A.violentText(String(opts.source || '')));
    const lectureMed = medicalText(opts.source), topic = String(opts.topic || '').replace(/[*_`]/g, '').trim().slice(0, 80);
    const srcWords = opts.check ? new Set(cw(String(opts.source || '').slice(0, 60000))) : null;
    const max = Math.max(1, Math.min(40, opts.max || 16));
    const jobs = [], seen = new Set();
    scenes.forEach(s => {
      const sc = s && s.screen; if (!sc || typeof sc.pic !== 'string') return;
      const k = norm(sc.pic);
      if (!k || seen.has(k) || jobs.length >= max || !allowedScene(s)) { delete sc.pic; return; }
      seen.add(k); jobs.push({ s, q: sc.pic, k });
    });
    if (!jobs.length) return out;
    const stopped = () => !!(signal && signal.aborted) || out.offline || out.busy;
    const json = async url => {
      try { return await io.json(url, signal); }
      catch (e) {
        if (e && e.code === 'rate') out.busy = true;
        else if (!(signal && signal.aborted) && (e instanceof TypeError || (e && e.code === 'net'))) out.offline = true;
        throw e;
      }
    };
    const lookup = async (title, lg, exactOnly) => {
      const pg = pagesOf(await json(apiOf(lg) + '?' + qs(Object.assign(pageParams(lg), { titles: title }))))[0];
      if (pg && !pg.missing) return pg;
      if (exactOnly || stopped()) return null;
      const hits = pagesOf(await json(apiOf(lg) + '?' + qs(Object.assign(pageParams(lg), { generator: 'search', gsrsearch: title, gsrlimit: '3', gsrnamespace: '0' }))))
        .filter(h => !h.missing).sort((a, b) => a.index - b.index);
      return hits.find(h => similar(title, h.title)) || null;
    };
    // a word with several meanings ("Base"): the article about it in this video's topic ("Base (chemistry)")
    const meaning = async (q, lg) => {
      if (!topic || norm(topic) === norm(q) || stopped()) return null;
      const hits = pagesOf(await json(apiOf(lg) + '?' + qs(Object.assign(pageParams(lg), { generator: 'search', gsrsearch: q + ' ' + topic, gsrlimit: '3', gsrnamespace: '0' }))))
        .filter(h => !h.missing && !h.disambig).sort((a, b) => a.index - b.index);
      return hits.find(h => similar(q, h.title)) || null;
    };
    const find = async job => {
      let pg = await lookup(job.q, lang, false);
      if (pg && pg.disambig) pg = await meaning(job.q, lang);
      if (pg && srcWords && job.s.type !== 'hook' && !relevant(pg, job.q, srcWords)) return null;
      if (pg && lang !== 'en') { if (!pg.en || pg.disambig || stopped()) return null; pg = await lookup(pg.en, 'en', true); }
      if (!pg || pg.missing || pg.disambig || livingCats(pg.cats) || stopped()) return null;
      const strict = lectureStrict || conflictCats(pg.cats) || !!(A && A.violentText && A.violentText(sceneText(job.s)));
      const med = !strict && (lectureMed || medicalCats(pg.cats));
      const cands = [pg.image].concat(others(pg, strict, med)).filter((n, i, a) => n && a.indexOf(n) === i && fileOk(n)).slice(0, 9);
      if (!cands.length) return null;
      const infos = infosOf(await json(COMMONS + '?' + qs(Object.assign({}, BASE, { prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: String(WIDTH), iiextmetadatafilter: FIELDS, iiextmetadatalanguage: 'en', titles: cands.map(n => 'File:' + n).join('|') }))));
      for (const n of cands) {
        const i = infos.get(n);
        if (!i || verdict(i, strict, med) || !sizeOk(i) || !thumbOk(i.thumburl) || !/^(?:image\/|application\/pdf$)/.test(i.mime)) continue;
        return { file: i.name, page: plain(pg.title, 120), by: artistOf(i), lic: licenseOf(i.extmetadata), when: dateOf(i), kind: kindOf(i), w: i.thumbwidth, h: i.thumbheight, src: i.thumburl };
      }
      return null;
    };
    const shown = (r, q) => ({ q: String(q).slice(0, 100), file: r.file, page: r.page, by: r.by, lic: r.lic, when: r.when, kind: r.kind, w: r.w, h: r.h });
    const one = async job => {
      const ck = 'pq:' + lang + ':' + job.k;
      let c = null; try { c = await io.get(ck); } catch (e) { c = null; }
      const fresh = c && typeof c.at === 'number' && Date.now() - c.at < (c.r ? 30 : 3) * DAY;
      if (fresh && !c.r) return null;
      if (fresh && c.r && await io.has(c.r.file)) return shown(c.r, job.q);
      const r = fresh && c.r && thumbOk(c.r.src) ? c.r : await find(job);      // known, but gone from this browser: download it again
      if (r && !stopped()) {
        let blob = null;
        try { blob = await io.blob(r.src, signal); } catch (e) { if (e && e.code === 'rate') out.busy = true; throw e; }     // the picture server is busy: ask nothing more
        if (!blob || !/^image\//.test(blob.type || '') || !(blob.size > 0) || blob.size > MAX_BYTES || !(await io.keep(r.file, blob))) return null;
      }
      if (stopped()) return null;
      try { await io.set(ck, { at: Date.now(), r: r || null }); } catch (e) { /* not kept: looked up again next time */ }
      return r ? shown(r, job.q) : null;
    };
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        let pic = null;
        if (!stopped()) { try { pic = await one(job); } catch (e) { pic = null; } }
        if (pic && !stopped()) { job.s.screen.pic = pic; out.found++; } else delete job.s.screen.pic;
        out.tried++;
        if (opts.onProgress) { try { opts.onProgress(out.tried, jobs.length); } catch (e) { /* only a status line */ } }
      }
    };
    await Promise.all([worker(), worker()]);
    const shownFiles = new Set();                         // the same picture twice (two names for one article): the first keeps it
    scenes.forEach(s => {
      const p = s && s.screen && s.screen.pic; if (!p || typeof p !== 'object') return;
      if (shownFiles.has(p.file)) { delete s.screen.pic; out.found--; } else shownFiles.add(p.file);
    });
    return out;
  }

  /* ---------- choosing scenes when the writer chose none ---------- */
  const GENERIC_HEAD = /^(?:introduction|intro|overview|background|summary|conclusions?|causes?|effects?|consequences?|results?|aftermath|legacy|society|ideas?|key (?:terms?|ideas?|points?|words?|facts?|events?)|recap|review|questions?|exercises?|examples?|why it matters|your goal|pause and guess|putting it together|the rule|the steps|how it works|what it is|definitions?|timeline|sources?|notes?|facts?|people|events?|inledning|bakgrund|sammanfattning|orsaker(?:na)?|följder(?:na)?|konsekvenser(?:na)?|resultat(?:et)?|samhället|idéer(?:na)?|exempel|frågor|övningar|begrepp|tidslinje)$/i;
  const LEAD_ART = /^(?:the|a|an|den|det|de|die|der|das|la|le|les|el|il|lo)\s+/i;
  const TITLES = /^(?:king|queen|emperor|empress|president|pope|sir|lord|lady|admiral|captain|tsar|czar|sultan|pharaoh|prince|princess|kung|drottning|kejsare|kejsarinnan|påve|prins|prinsessan)\s+(?=\p{Lu})/iu;
  const STOPCAP = new Set(('the a an in on at by for from with after before during since when while then first second third finally however this that these those it its he she they we you i his her their our your my ' +
    'so but and or now today yes no okay ok wait right exactly perfect nope hmm easy quick let here there what why how who which where also many most some all each every one two three unlike like because if as ' +
    'even only just not never always mr mrs ms dr great good well oh wow yeah sure go come look think see remember picture imagine ' +
    'january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday ' +
    'den det de en ett på med från till efter före under när sedan först slutligen men och eller nu idag ja nej vänta precis han hon hen vi ni du jag deras hans hennes detta dessa vad varför hur vem vilken var också många alla varje år').split(' '));
  // words that only start a sentence, not a name ("The French Revolution" -> "French Revolution"; "First World War" stays)
  const LEAD = new Set(('the a an in on at by for from with after before during since when while then this that these those his her their our your my its and or but so if as ' +
    'unlike like also both each every some many most all den det de en ett i på med från till efter före under när sedan men och eller hans hennes deras detta dessa denna även båda varje några många flesta alla').split(' '));
  // a nationality or a language on its own ("European", "French") is not something to show
  const DEMONYM = /^(?:\p{L}+(?:an|ian|ean|ese|ish|ic|ics)|french|dutch|greek|swiss|thai|welsh|scots|czech|slovak|inuit|maori|arab|franska|svenska|engelska|tyska)$/iu;
  const CONNECT = '(?:of|the|de|du|des|la|le|les|von|van|der|den|af|av|och|and|y|al|bin|ibn|da|di|del)';
  const WORD = "\\p{Lu}[\\p{L}'’]*(?:-\\p{L}[\\p{L}'’]*)*";
  const NAME_RE = new RegExp(WORD + '(?:\\s+(?:' + CONNECT + '\\s+)*' + WORD + ')*', 'gu');
  /** the names in a text, with how often each appears: [{ name, n, multi, mid }] (mid: seen inside a sentence, so a name
      and not just the first word of a sentence) */
  function namesIn(text, skip) {
    const t = String(text || ''), out = new Map();
    for (const m of t.matchAll(NAME_RE)) {
      let name = m[0], at = m.index;
      const before = t.slice(Math.max(0, at - 3), at), initial = at === 0 || /(?:^|[.!?:;"“”(\n]\s*)$/.test(t.slice(Math.max(0, at - 4), at)) || /\n\s*$/.test(before);
      let ws = name.split(/\s+/);
      while (ws.length > 1 ? LEAD.has(ws[0].toLowerCase()) : ws.length && STOPCAP.has(ws[0].toLowerCase())) ws.shift();
      name = ws.join(' ').replace(TITLES, '').replace(new RegExp('(?:\\s+' + CONNECT + ')+$', 'i'), '').trim();
      ws = name.split(/\s+/).filter(Boolean);
      if (!ws.length || name.length < 3 || name.length > 60) continue;
      if (ws.length === 1 && (STOPCAP.has(name.toLowerCase()) || name.length < 4 || DEMONYM.test(name))) continue;
      if (skip && skip.has(name.toLowerCase())) continue;
      const e = out.get(name) || { name, n: 0, multi: ws.length > 1, mid: false };
      e.n++; if (!(initial && m[0] === name)) e.mid = true;
      out.set(name, e);
    }
    return out;
  }
  /** Give a few scenes a picture request (screen.pic) when the video's writer named none, about one scene in three,
      never two in a row, never over equations, a chart or the recap. History: the topic on the opening scene, then the
      text's own section headings and names. Other subjects: see pickOther. Returns how many scenes got one.
      opts: { source (the pasted text), names: { t, s } (the characters, never looked up), terms (the text's key words),
      max } */
  function pick(lec, opts) {
    opts = opts || {};
    const A = AP(), src = String(opts.source || ''), scenes = (lec && Array.isArray(lec.scenes)) ? lec.scenes : [];
    if (!A || !scenes.length || src.trim().length < 80) return 0;
    if (scenes.some(s => s && s.screen && s.screen.pic)) return 0;                     // the writer chose its pictures
    if (!A.pictureTopic || !A.pictureTopic(src)) return pickOther(lec, opts, src, scenes);
    const skip = new Set(['yuki', 'momo'].concat(opts.names ? [opts.names.t, opts.names.s].filter(Boolean).map(x => String(x).toLowerCase()) : []));
    const counts = namesIn(src, skip);
    const heads = new Set(((A.sections ? A.sections(src) : []) || []).map(s => norm(String(s.head || '').replace(/^\s*(?:\d+(?:\.\d+)*|[IVX]+\.)\s+/, ''))).filter(Boolean));
    const nameLike = h => { const t = String(h || '').replace(LEAD_ART, '').trim(); return t && t.length <= 60 && t.split(/\s+/).length <= 6 && /^\p{Lu}/u.test(t) && !/[.?!:]/.test(t) && !/^(?:what|why|how|when|who|where|vad|hur|varför|när|vem|var)\b/i.test(t) && !GENERIC_HEAD.test(t) ? t : ''; };
    // the topic: the text's first heading, else the title, else its most frequent name of several words
    const first = A.sections ? ((A.sections(src) || []).find(s => s.head) || {}).head : '';
    const freq = [...counts.values()].filter(e => e.multi && e.n >= 2).sort((a, b) => b.n - a.n)[0];
    const topic = nameLike(first) || nameLike(lec.title) || (freq ? freq.name : '');
    const limit = Math.min(opts.max || 12, Math.max(1, Math.round(scenes.length / 3)));
    const used = new Set(); let last = -9, k = 0;
    const headQuery = h => { const t = nameLike(h); if (!t) return ''; if (!heads.has(norm(h)) && !heads.has(norm(t))) return ''; const ws = t.split(/\s+/); return ws.length >= 2 || (counts.get(t) && counts.get(t).mid) ? t : ''; };
    const nameQuery = s => {
      const board = s.screen ? [s.screen.title, s.screen.text, ...(s.screen.items || [])].join(' ').toLowerCase() : '';
      let best = null, bs = 0;
      for (const e of namesIn(sceneText(s), skip).values()) {
        const g = counts.get(e.name) || e; if (!g.multi && !g.mid) continue;
        if (used.has(norm(e.name)) || norm(e.name) === norm(topic)) continue;
        const sc = (g.multi ? 3 : 1) + Math.min(3, g.n) + (board.includes(e.name.toLowerCase()) ? 2 : 0);
        if (sc > bs) { bs = sc; best = e.name; }
      }
      return best || '';
    };
    scenes.forEach((s, i) => {
      if (k >= limit || i - last < 2 || !allowedScene(s) || !['hook', 'stakes', 'loop', 'concept', 'example'].includes(s.type) || !s.narration) return;
      const q = s.type === 'hook' ? topic : (headQuery(s.screen.title) || nameQuery(s));
      if (!q || used.has(norm(q)) || (s.type !== 'hook' && norm(q) === norm(topic) && used.has(norm(topic)))) return;
      used.add(norm(q)); s.screen.pic = q; last = i; k++;
    });
    return k;
  }

  /* ---------- choosing scenes in the other subjects: science, maths, languages, economics… ---------- */
  const WR = () => (root && root.DSLWriter) || (typeof self !== 'undefined' && self.DSLWriter) || (() => { try { return require('./writer.js'); } catch (e) { return null; } })();
  const GENERIC_SCENE = /^(?:recap|review|summary|quick check|quiz(?: time)?|pause and guess|practi[cs]e|let'?s practi[cs]e|try it|your turn|examples?|word equations?|symbol equations?|equations?|formulas?|the formula|the equation|key (?:terms?|ideas?|points?|words?)|the big picture|how it fits together|in short|sammanfattning|dags för quiz|snabbkoll|exempel|övningar?|frågor|formel|formeln|ekvationen?|så hänger det ihop|hur det hänger ihop|kort sagt)!?$/i;
  /** a heading or a word that names a thing to show: one to five words, not a question, a sentence or a generic heading */
  function termLike(h) {
    const t = String(h || '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().replace(LEAD_ART, '').trim();
    if (!t || t.length < 3 || t.length > 60 || t.split(' ').length > 5 || /[.?!:;=()\[\]{}<>|\\/^]/.test(t) || /\d{3,}/.test(t)) return '';
    if (/^(?:what|why|how|when|who|where|which|vad|hur|varför|när|vem|var|vilka?)\b/i.test(t) || GENERIC_HEAD.test(t) || GENERIC_SCENE.test(t)) return '';
    return t;
  }
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  /** the topic of a text that isn't history: its title, or the part after a colon ("Cell division: mitosis" -> "Mitosis") */
  function topicOf(title) {
    const t = String(title || '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim(), parts = t.split(/\s*:\s+|\s+[–—-]\s+/).filter(Boolean);
    const best = parts.length > 1 && termLike(parts[parts.length - 1]) && parts[parts.length - 1].split(' ').length <= 3 ? parts[parts.length - 1] : parts[0] || '';
    const q = termLike(best); return q ? cap(q) : '';
  }
  /** Science, maths, languages, economics…: the topic on the opening scene; then the scenes headed by a thing to show
      (a stage, a part, a law: "Prophase", "pH scale") or defining a word (its term card: "Acid"); then, while there is
      room, scenes that talk about one of the text's key words. Each picture once. */
  function pickOther(lec, opts, src, scenes) {
    const topic = topicOf(lec.title);
    let terms = Array.isArray(opts.terms) ? opts.terms : null;
    if (!terms) { const Wr = WR(); try { terms = Wr && Wr.keyTerms ? Wr.keyTerms(src) : []; } catch (e) { terms = []; } }
    terms = (terms || []).map(termLike).filter(Boolean);
    const skip = new Set(['yuki', 'momo'].concat(opts.names ? [opts.names.t, opts.names.s].filter(Boolean).map(x => String(x).toLowerCase()) : []));
    const limit = Math.min(opts.max || 12, Math.max(1, Math.round(scenes.length / 3)));
    const ok = i => { const s = scenes[i]; return allowedScene(s) && ['hook', 'stakes', 'loop', 'concept', 'example'].includes(s.type) && !!s.narration; };
    const chosen = new Map(), used = new Set();
    const key = q => cw(q).join(' ');                    // "Differential equations" and "differential equation" are one
    const take = (i, q) => {
      if (!q || chosen.size >= limit || chosen.has(i) || chosen.has(i - 1) || chosen.has(i + 1)) return;
      const k = key(q); if (!k || used.has(k) || skip.has(norm(q))) return;
      chosen.set(i, cap(q)); used.add(k);
    };
    const strong = i => {
      const sc = scenes[i].screen || {};
      if (scenes[i].type === 'hook') return topic;
      const head = termLike(sc.title), hk = key(head);
      if (head && hk !== key(topic) && hk !== key(lec.title) && !used.has(hk)) return head;
      const term = Array.isArray(sc.terms) && sc.terms[0] ? termLike(sc.terms[0].term) : '';
      return term && !used.has(key(term)) ? term : '';
    };
    const weak = i => { const said = sceneText(scenes[i]).toLowerCase(); return terms.find(k => !used.has(key(k)) && new RegExp('(?:^|[^\\p{L}])' + k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^\\p{L}])', 'u').test(said)) || ''; };
    scenes.forEach((s, i) => { if (ok(i)) take(i, strong(i)); });
    scenes.forEach((s, i) => { if (ok(i)) take(i, weak(i)); });
    chosen.forEach((q, i) => { scenes[i].screen.pic = q; });
    return chosen.size;
  }

  const api = Object.freeze({ HOSTS, LANGS, apiOf, licenseOf, licOk, kindOf, verdict, thumbOk, fileOk, livingCats, conflictCats, plain, creditOf, similar, pick, resolve, WIDTH });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DSLPictures = api;
})(typeof self !== 'undefined' ? self : this);
