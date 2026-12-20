# Doomscroll Lectures

Paste a textbook passage or your homework and get a TikTok-style explainer video, like the anime explainer shorts: two characters talk it through. Yuki explains; Momo asks what you'd ask, guesses the classic wrong answer and sums up, each in her own voice; they blink, breathe and move their mouths as they talk. By default the video explains your whole text, in order, as long as that takes; a very long text becomes a series, and a 40, 60 or 90-second summary is one click away. A whiteboard shows what fits the subject as it's said: a card for each new word, the steps of a process, a timeline of dates, two things side by side, a chart of the text's own numbers, the parts of a whole, a quotation, the equations of each step, and graphs only in maths and the sciences. In every subject, a few scenes show a real picture of what they're about: a diagram of the stages of mitosis, a model of a molecule, a photo of a volcano, a painting, a map or a portrait from Wikipedia's picture library. Captions follow the voices word by word, and a quick quiz comes at the end. Save it as an MP4.

**Open the app: https://3lias-spec.github.io/doomscroll-lectures/**

It's free and needs no account. Everything runs in your browser, apart from real voices: the words of the lectures you voice with them go to Speechify through the app's voice server (see below). Nothing else you paste, upload or record is sent anywhere, unless an online AI writes your scripts (the app's own online AI writer, once it is set up, or OpenRouter or Groq with your own account), or you connect your own ElevenLabs account. Then the text goes to that service; **Settings → Script writer → Only writers on this computer** keeps it on your computer. For the explanations from Wikipedia and the pictures, only the names looked up (like "Friction" or "Mitosis") go to Wikipedia.

## Use it on your own computer
1. Click **Code → Download ZIP** at the top of this page and unzip it.
2. Double-click `index.html`.

It works offline after that (except the online AI writers, real voices, explanations from Wikipedia and finding pictures for a new video, which are online).

## What you need
- A recent Chrome or Edge on a computer. Firefox, Safari and phones haven't been tested.
- About 100 MB of browser storage for the voices. They download once, the first time you make a video.
- Cloned voices need a one-time 476 MB download of Resemble AI's Chatterbox files. The app fetches them for you from Hugging Face and checks every piece.

## Better explanations: connect an AI writer
Without one, the app's built-in writer builds the script from your own sentences, which is quick but plain. These AI writers explain the material properly, in their own words, with a worked example, the board filled with each step, and a quiz:

- **The online AI writer (built in, no account, no key).** Once the app's owner has set up its script server (see below), OpenAI's open GPT-OSS models on Groq write everyone's scripts by default, with nothing to set up. Each person can have about 20 parts written a day (a part is about a page of text, so a long Wikipedia article takes about ten); the allowance starts again at midnight UTC, and meanwhile the next writer below takes over.
  - The text you paste goes through the app's script server, which keeps nothing, to Groq in the US, which writes the script. The app says so under *Make my video*.
  - **Settings → Script writer → Only writers on this computer** turns it off, and then nothing you paste leaves your computer.

- **OpenRouter (easiest, online, 18 and older).** Press *Sign in with OpenRouter* under *Make my video* (or in **Settings → Script writer**). You sign in on OpenRouter's own page with your own free account and come straight back: there's no key to copy. OpenRouter's free AI models then write your scripts, about 50 videos a day at no cost.
  - OpenRouter accounts are only for people 18 and older.
  - When OpenRouter writes, the text you paste is sent to OpenRouter and to the company that runs the free model, which may keep it or use it to train its models.
  - Signing in only works on the website. In the downloaded copy you can paste a key made at [openrouter.ai/keys](https://openrouter.ai/keys) instead.
- **Groq (fast, online, your own key).** Get a free key at [console.groq.com/keys](https://console.groq.com/keys) and paste it in **Settings → Script writer** (or press *Connect Groq* under *Make my video*). Big open AI models, OpenAI's open-weight GPT-OSS 120B (or the faster 20B), then write each script on Groq's servers in a few seconds. Long texts are fine: a whole-text video is written in sections of about 3,600 characters, one after another (Groq's free plan allows about one a minute); a summary uses the key parts of every section.
  - When Groq writes, the text you paste is sent to Groq in the US. Groq says it doesn't keep it.
  - Your key stays in your own browser and is only ever sent to Groq. Every person who uses the app adds their own free key. **Never put a key into the app's files or into a repository: anyone could read it there.**
  - On the website your key is kept for that site only. In the downloaded copy (double-clicked `index.html`), the browser may let other pages opened from files on your computer see it, so use the website or only open files you trust.
- **The AI writer on your graphics card (offline, private).** Settings → Script writer → *Set up the AI writer*. An open model, Qwen3.5 by Alibaba's Qwen team (Apache-2.0), downloads once from Hugging Face: 3.1 GB for the best version, or 1.6 GB for weaker computers. Every piece is checked before it's kept, and after that it works offline and nothing you paste leaves your computer. It needs Chrome or Edge with a graphics card that web pages can use (WebGPU). Its explanations are simpler than Groq's.
  - **Which version?** *Best explanations* (Qwen3.5 4B, 3.1 GB) on a gaming PC or a recent laptop with a real graphics card. *Smaller and faster* (Qwen3.5 2B, 1.6 GB) on an older or thinner laptop; it gets more wrong in history and in languages other than English.
  - **Your PC:** the model leaves the graphics card a minute after you switch away from the page (or ten minutes after the last script), so it won't hold on to the card while you game.
  - **Removing it:** Settings → Script writer → *Remove the AI writer* deletes the download.

When several are set up, the first one in the list writes. If it can't (no internet, the free limit is used up), the next one takes over, and the app says why.

## Explanations from your text and Wikipedia
Your text stays what the video teaches. Before a script is written, the app looks up your text's topic and section headings on Wikipedia (Simple English Wikipedia first for an English text, Swedish Wikipedia for a Swedish one) and keeps the first sentences of the articles that are really about the same thing:
- **The AI writers** get them as a reference, to explain your text's words and ideas more clearly and correctly. They're told to follow your text where the two differ and never to add a topic your text doesn't have.
- **The built-in writer** uses them for the words your text uses without explaining: Momo asks what a word means, and Yuki answers in plain words.
- **Credit:** Wikipedia's text is under CC BY-SA 4.0. A video that uses it lists the articles under the player and ends with "Explanations: Wikipedia (CC BY-SA 4.0)", and its video file names each article with its address and the licence.
- **Privacy:** only the names looked up (like "Friction") go to Wikipedia, never your text, and each name is looked up once a month at most.
- **Turning it off:** Settings → Explanations.

## Real pictures
In every subject, about one scene in three shows the real picture of what it's about: in history, a painting of the storming of the Bastille, a map of a battle, a treaty, a portrait of Napoleon; in science, a diagram of the stages of mitosis, a model of a molecule, a photo of a volcano. A picture fills the board with a slow documentary zoom, with the scene's heading as its caption and its credit underneath; a diagram is shown whole and still on a light page, so its labels can be read. Pictures never cover equations, a chart or the recap.
- **Where they come from:** Wikimedia Commons, Wikipedia's picture library. Only freely licensed pictures are used: public domain, CC0, CC BY or CC BY-SA (never non-commercial or no-derivatives). A Creative Commons picture is used only when its artist is named, and the artist and licence are shown under it and written into the video file, so your videos can be shared with the credit the licences ask for. The AI writers name the Wikipedia article for a scene; with the built-in writer, the app picks a few scenes from your text's topic, headings, defined words and names, and keeps a picture only when its article is about your text's subject (so "equator" in a chemistry text never brings a map of the Earth).
- **What's never shown:** for wars and other violent topics, only paintings, maps, documents and portraits, never photos; for bodies, illness and medicine, only diagrams and drawings, never photos. Anything a picture's own description marks as gory, nude or a hate symbol is left out everywhere, and so are pictures of living people. A scene with no suitable picture keeps its usual board.
- **Privacy:** to find a picture, the app sends Wikipedia only the names it looks up, never your text. Pictures need the internet while a video is made; then they're kept with the video in your browser, and it plays and exports offline.
- **Turning them off:** Settings → Pictures.

## The built-in voices
Yuki and Momo speak with two **Japanese voices speaking English**, from the **Kokoro** voice model (82M), which runs in your browser, on your own computer, for free: Nezumi reads Yuki's lines and Alpha Momo's. Fourteen more voices by **Phonon** (Gradium), American and British, are in the Voice studio under *Voices*, and the other Kokoro voices under *Classic voices*; cloned voices start from those.
- **Loading:** the voice files Yuki and Momo use load once (about 125 MB) and are kept in your browser. Picking one of the Phonon voices loads its own files (about 90 MB) the first time.
- **Reading:** both models read British spellings, year ranges ("1968–1973" is "1968 to 1973"), letters in maths and "Mhm" correctly.
- **Privacy:** nothing you write is sent anywhere to be voiced.

## Real voices, built in
Yuki and Momo speak with voices that sound like real people, by Speechify (Simba 3.5), with no account and no key. The app asks its own small voice server to voice each line; that server keeps the app owner's Speechify key secret and gives every person a daily allowance (a few videos a day). When it's used up, the app uses its built-in AI voice until the next day. Lines voiced once are kept in your browser, so replays, exports and small edits cost nothing more. Pick each character's voice in the Voice studio (type *Real voices*); they also speak the lecture's language. Videos made with them say "AI voices: Speechify". The words of the lectures you voice go to Speechify through the voice server, which keeps nothing.

**Setting up the voice server** (for whoever runs the app): see [voice-server/README.md](voice-server/README.md). It is a small Cloudflare Worker; the free plans of Cloudflare and Speechify are enough to start.

**Setting up the script server** (for whoever runs the app; it gives everyone the online AI writer): see [script-server/README.md](script-server/README.md). It is a small Cloudflare Worker that keeps the owner's Groq key secret; the free plans of Cloudflare and Groq are enough.

## Your own ElevenLabs account (optional)
Instead, you can use your own ElevenLabs account: paste your ElevenLabs API key in **Settings → Your own ElevenLabs account**. ElevenLabs' Eleven v4 voices are among the most natural in blind listening tests (Artificial Analysis Speech Arena). Each scene is voiced as one conversation, so Yuki and Momo really answer each other, and the captions stay on every word.
- **ElevenLabs' rules:** accounts are for people 18 and older. The free plan has about 10,000 characters a month (roughly ten one-minute videos) for non-commercial use, with credit to ElevenLabs, which the app adds to your videos. Paid plans start at $6 a month and allow commercial use.
- **Making a key:** elevenlabs.io → Developers → API keys. Allow only *Text to Speech* and *Voices: Read* (and *User: Read* to see your characters left in the app).
- **Costs:** nothing is voiced until you press Play, *Voice this lecture* or Export, and the app shows how many characters a lecture uses. Voiced scenes are kept in your browser, so replays, exports and small edits don't cost them again.
- **Privacy:** the lecture's words go to ElevenLabs when you voice it. Your key stays in your browser and is only sent to ElevenLabs. In the downloaded copy, the same caution as for Groq applies.
- **Voices:** pick each character's voice in the Voice studio (type *ElevenLabs*). For anime-style voices, design them in ElevenLabs' Voice Design and name them after your characters: the app picks voices named Yuki and Momo by itself. Never copy a real person's voice without permission.

## Credits
- The two built-in characters, Yuki and Momo, are drawn by sutemo ([“Female Character Sprite for Visual Novel”](https://sutemo.itch.io/female-character), free for personal and commercial projects), with small marks added; the app animates them from the artist's own faces (blinking, mouths that follow the voice, breathing). Videos that show them end with a one-line credit to the artist. Please keep it if you post them. Under **Your characters** you can switch to one character, rename them, pick the student's voice or upload your own pictures.
- Voices: Yuki's and Momo's are Kokoro-82M's Nezumi and Alpha (Apache-2.0; Nezumi was trained on a reading by a TV Nishinippon announcer, CC BY 3.0, from the Koniwa collection), like the other classic voices; more voices: Phonon 31m by Gradium (Apache-2.0, built on Kyutai's Pocket TTS), run with phonon-tts (MIT or Apache-2.0). Voice cloning: Chatterbox Turbo by Resemble AI (MIT). The AI writer: Qwen3.5 by Alibaba's Qwen team (Apache-2.0; downloaded from Hugging Face, not stored here), run with Transformers.js (Apache-2.0) and ONNX Runtime Web (MIT). The online AI writer: OpenAI's open GPT-OSS models on Groq, through the app's script server; OpenRouter and Groq also with your own account or key. Real voices: Speechify, through the app's voice server; ElevenLabs only with your own account and key. Graphs are drawn by the app's own code. Pictures: freely licensed pictures from Wikimedia Commons, credited on each picture and at the end of the video (fetched when a video is made, not stored here). Every bundled component and its licence is listed in [LICENSES.txt](LICENSES.txt).
