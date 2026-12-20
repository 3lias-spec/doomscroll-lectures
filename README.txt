Doomscroll Lectures (stand-alone website)
=========================================

This folder is the whole app. It runs in the browser and needs no server code: voices, cloned voices, background
removal and video export all run on the visitor's own device. Scripts too, unless an online AI writes them (the app's
own online AI writer once its script server is set up, or OpenRouter or Groq with your own account), and voices too,
apart from real voices (see below). Pictures come from Wikipedia's picture library, and short explanations of the
text's topic and headings from Wikipedia (see below).

Put it online (free)
- GitHub Pages: create a public repository, upload everything in this folder (keep the folders), then
  Settings -> Pages -> Deploy from branch -> main / root. The site appears at https://<you>.github.io/<repository>/
- Any static web host works the same way (Netlify, Cloudflare Pages, your school's web space): upload the folder as it is.

How long a video is
- "Whole text · as long as it needs" (the default) explains everything you paste, in order: every definition, step,
  name, date, number and example. The video is as long as that takes. A very long text (a whole chapter) becomes a
  series of videos of about a quarter of an hour each, every one covering its part in full; the end screen makes the
  next one. "As a series of shorter videos" does the same in videos of about four minutes. Exercises, answer keys,
  word lists and references are left out.
- The summary lengths (about 40, 60 or 90 seconds) teach the most important idea of the text instead.
- The board shows what fits the subject: a card for each new word and its meaning, the steps of a process, a timeline
  of dates, two things side by side, a bar chart of the text's own numbers, the parts of a whole, a quotation, the
  equations of each step, and graphs only in maths and the sciences.

Real pictures
- In every subject, about one scene in three shows the real picture of what it is about: in history, a painting of the
  storming of the Bastille, a map of a battle, a treaty, a portrait of Napoleon; in science, a diagram of the stages of
  mitosis, a model of a molecule, a photo of a volcano. The picture fills the bubble with a slow documentary zoom, with
  the scene's heading as its caption and its credit under it; a diagram is shown whole and still on a light page.
- The pictures come from Wikimedia Commons, Wikipedia's picture library, and only freely licensed ones are used: public
  domain, CC0, CC BY or CC BY-SA (never non-commercial or no-derivatives). A Creative Commons picture is used only when
  its artist is named; the artist and the licence are shown under it while it is on screen and written into the video
  file, so videos can be shared with the credit the licences ask for. The AI writers name the Wikipedia article for a
  scene; with the built-in writer, the app picks a few scenes from the text's topic, headings, defined words and names,
  and keeps a picture only when its article is about the text's subject.
- Wars and other violent topics only get paintings, maps, documents and portraits, never photos; bodies, illness and
  medicine only get diagrams and drawings. Anything a picture's
  own description marks as gory, nude or a hate symbol is left out everywhere, and so are pictures of living people. A
  scene with no suitable picture keeps its usual board.
- To find a picture, the app sends Wikipedia only the names it looks up (like "Storming of the Bastille"), never your
  text. Pictures need the internet while a video is made; then they are kept with the video in this browser, and
  played and exported offline. Settings -> Pictures turns them off.

Explanations from your text and Wikipedia
- Your text stays what the video teaches. Before a script is written, the app looks up the text's topic and section
  headings on Wikipedia (Simple English Wikipedia first for an English text, Swedish Wikipedia for a Swedish one) and
  keeps the first sentences of the articles that are really about the same thing. The AI writers get them as a
  reference, to explain more clearly and correctly; the built-in writer uses them for words the text uses without
  explaining them (Momo asks what a word means, and Yuki answers in plain words).
- Wikipedia's text is under CC BY-SA 4.0: a video that uses it lists the articles under the player, ends with
  "Explanations: Wikipedia (CC BY-SA 4.0)", and its video file names each article with its address and the licence.
- Only the names looked up (like "Friction") go to Wikipedia, never your text, and each name is looked up once a month
  at most. Settings -> Explanations turns it off.

Two characters, like the anime explainer shorts
- By default two characters talk the topic through: Yuki, the teacher, explains, and Momo, the student, asks what you
  would ask, guesses the classic wrong answer and sums up. Each has her own voice, the captions show who is talking
  (the student's have a pink outline), and whoever talks is drawn in front. Every script writer writes the
  conversation; a script written for one character gets the student's questions added. Under "Your characters" you can
  switch to one character, rename both, upload your own pictures for each and pick the student's voice.

The built-in voices
- Yuki and Momo speak with two Japanese voices speaking English, from the Kokoro voice model (82M), which runs in your
  browser, on your own computer: Nezumi reads Yuki's lines and Alpha Momo's. Fourteen more voices by Phonon (Gradium),
  American and British, are in the Voice studio under Voices, and the other Kokoro voices under Classic voices; cloned
  voices start from those.
- The voice files Yuki and Momo use load once (about 125 MB) and are kept in your browser. Picking one of the Phonon
  voices loads its own files (about 90 MB) the first time. Nothing you write is sent anywhere to be voiced.

The online AI writer (built in): not switched on in this copy yet
- The app's online AI writer needs its script server (the script-server folder of the repository, a small Cloudflare
  Worker that keeps the owner's Groq key secret). How to set it up is in script-server/README.md. Once its address is
  in the app, OpenAI's open GPT-OSS models on Groq write everyone's scripts by default, with no account or key: about
  20 parts a day per person (a part is about a page of text). The text you paste then goes through that server, which
  keeps nothing, to Groq in the US. Settings -> Script writer -> "Only writers on this computer" keeps it here.

Real voices (built in): not set up in this copy
- Real voices need the app's voice server (the voice-server folder of the repository, a small Cloudflare Worker that
  keeps the owner's Speechify key). How to set it up is in voice-server/README.md. Until then the app uses its built-in
  AI voice.

Your own ElevenLabs account (optional)
- Instead, you can use ElevenLabs with your own account: Settings -> Your own ElevenLabs account -> paste your own
  ElevenLabs API key. ElevenLabs' Eleven v4 voices are among the most
  natural in blind listening tests (Artificial Analysis Speech Arena, late 2026). Each conversation scene is voiced as
  one conversation, so Yuki and Momo really answer each other, and the captions stay in time with every word.
- ElevenLabs' rules, not the app's: accounts are for people 18 and older. The free plan gives about 10,000 characters a
  month (roughly ten one-minute videos) for non-commercial use, with credit to ElevenLabs (the app puts "AI voices:
  ElevenLabs" on the end card and in the file). Paid plans start at $6 a month and allow commercial use. Never copy a
  real person's voice without their permission.
- Make the key at elevenlabs.io -> Developers -> API keys. Allow only "Text to Speech" and "Voices: Read" (add "User:
  Read" to see your characters left in the app), and set a monthly limit for the key if you like.
- Nothing is voiced until you press Play, "Voice this lecture" or Export, and the app shows how many characters a
  lecture will use. Every voiced scene is kept in your browser, so playing or exporting again, or changing one line,
  costs nothing more than the scenes that changed. When you voice a lecture, its words are sent to ElevenLabs. Your key
  stays in your browser and only ever goes to ElevenLabs. "Forget my key" removes it. As with Groq, when the app is
  opened from this folder other files you open in the browser may be able to see the key: use the website, or open only
  files you trust.
- Pick each character's voice in the Voice studio (voice type "ElevenLabs"). For anime-style voices, design them in
  ElevenLabs' Voice Design and name them after your characters (for example Yuki and Momo): the app picks voices with
  those names by itself.

Run it on your own computer
- Unzip the folder and double-click index.html. Chrome or Edge work best. Nothing needs to be installed and it
  works offline, apart from the one-time download of the voice-copy files for cloned voices.

Better scripts (optional): OpenRouter, Groq, or the AI writer on your own graphics card
- Easiest: OpenRouter. On the website, Settings -> Script writer -> "Sign in with OpenRouter" (or the button under "Make
  my video"). You sign in on OpenRouter's own page with your own free account and are sent back; there is no key to
  copy. OpenRouter's free AI models then write the scripts: about 50 videos a day, at no cost. OpenRouter accounts are for
  people 18 and older. When OpenRouter writes, the text you paste is sent to OpenRouter and to the company that runs the
  free model, which may keep it or use it to train its models. Signing in only works on a web address (not when the
  app is opened from this folder); here you can paste a key made at https://openrouter.ai/keys instead.
- Fast, with your own key: Groq. Settings -> Script writer -> paste your own free Groq API key (make one at
  https://console.groq.com/keys). Big open AI models (OpenAI's open-weight GPT-OSS 120B, or the faster 20B) then write
  each script on Groq's servers in a few seconds, and explain far better than anything that fits on a computer. Long
  texts are fine: a whole-text video is written in pieces of about 3,600 characters, one after another (Groq's free
  plan allows 8,000 tokens a minute, so about one piece a minute, and a few long videos a day); a summary uses the key
  parts of every section. When Groq writes, the text you paste is sent to Groq in the US; Groq
  says it doesn't keep it. Your key stays in your browser and only ever goes to Groq. Never put a key in this folder or
  in a repository: anyone could read it there. On the website the key is kept for that site only; when the app is opened
  from this folder, the browser may let other pages opened from files on this computer see it, so open only files you
  trust there (or use the website).
- Offline and private: Settings -> Script writer -> "Set up the AI writer": an open AI model (Qwen3.5 by Alibaba's Qwen team, Apache-2.0)
  then writes the scripts on your own graphics card. It explains the material in its own words, with a worked example
  and a quiz. It downloads once from Hugging Face (3.1 GB for the best version, or 1.6 GB for a smaller one for weaker
  computers); every piece is checked before it is kept, and then it works offline. Nothing you paste leaves your
  computer. It needs Chrome or Edge with a graphics card web pages can use (WebGPU). Its explanations are simpler than
  Groq's. Without either, the built-in writer makes the scripts from your own sentences.
- Cloned voices use the graphics card when it is faster than the processor. The app checks this by itself and stops
  using the card if it is slower. It never uses it while the page is hidden or "Go easy on this computer" is on.

Notes
- Chrome or Edge on a computer works best. The voice files load the first time you open the app.
- Cloned voices download 476 MB of model files once, from Resemble AI's page on Hugging Face. The browser keeps them,
  so about 500 MB of free disk space is needed. Private or incognito windows may not be able to keep files this big:
  use a normal window.
- Licences for the bundled components are in LICENSES.txt.
- The two built-in characters, Yuki and Momo, are drawn by sutemo ("Female Character Sprite for Visual Novel",
  https://sutemo.itch.io/female-character), free for personal and commercial projects. Videos that show them end with
  a one-line credit to the artist.
