# Doomscroll Lectures

Paste a textbook passage or your homework and get a short TikTok-style explainer video: a narrated script, a whiteboard where key terms pop in, word-by-word captions, a character who reacts, and a quick quiz at the end. Save it as an MP4 small enough for Discord.

**Open the app: https://3lias-spec.github.io/doomscroll-lectures/**

It's free and needs no account. Everything runs in your browser: nothing you paste, upload or record is sent anywhere, unless you connect Groq to write your scripts (see below). Then the text you paste goes to Groq.

## Use it on your own computer
1. Click **Code → Download ZIP** at the top of this page and unzip it.
2. Double-click `index.html`.

It works offline after that (except Groq, which is online).

## What you need
- A recent Chrome or Edge on a computer. Firefox, Safari and phones haven't been tested.
- About 100 MB of browser storage for the voices. They download once, the first time you make a video.
- Cloned voices need a one-time 476 MB download of Resemble AI's Chatterbox files. The app fetches them for you from Hugging Face and checks every piece.

## Better explanations: connect an AI writer
Without one, the app's built-in writer builds the script from your own sentences, which is quick but plain. Two AI writers explain the material properly, with a worked example and a quiz:

- **Groq (best, online).** Get a free key at [console.groq.com/keys](https://console.groq.com/keys) and paste it in **Settings → Script writer** (or press *Connect Groq* under *Make my video*). Big open AI models, OpenAI's open-weight GPT-OSS 120B (or the faster 20B), then write each script on Groq's servers in a few seconds. Long guides are fine: the app picks out the key parts of every section to fit Groq's free plan (about one video a minute and dozens a day).
  - When Groq writes, the text you paste is sent to Groq in the US. Groq says it doesn't keep it.
  - Your key stays in your own browser and is only ever sent to Groq. Every person who uses the app adds their own free key. **Never put a key into the app's files or into a repository: anyone could read it there.**
  - On the website your key is kept for that site only. In the downloaded copy (double-clicked `index.html`), the browser may let other pages opened from files on your computer see it, so use the website or only open files you trust.
- **The AI writer on your graphics card (offline, private).** Settings → Script writer → *Set up the AI writer*. An open model, Qwen3.5 by Alibaba's Qwen team (Apache-2.0), downloads once from Hugging Face: 3.1 GB for the best version, or 1.6 GB for weaker computers. Every piece is checked before it's kept, and after that it works offline and nothing you paste leaves your computer. It needs Chrome or Edge with a graphics card that web pages can use (WebGPU). Its explanations are simpler than Groq's.
  - **Which version?** *Best explanations* (Qwen3.5 4B, 3.1 GB) on a gaming PC or a recent laptop with a real graphics card. *Smaller and faster* (Qwen3.5 2B, 1.6 GB) on an older or thinner laptop; it gets more wrong in history and in languages other than English.
  - **Your PC:** the model leaves the graphics card a minute after you switch away from the page (or ten minutes after the last script), so it won't hold on to the card while you game.
  - **Removing it:** Settings → Script writer → *Remove the AI writer* deletes the download.

When both are set up, Groq writes. If Groq can't (no internet, the free limit is used up), the AI writer on your computer or the built-in writer takes over, and the app says why.

## Credits
- The built-in character is drawn by LisadiKaprio ([“Kuudere Visual Novel Sprite”](https://opengameart.org/node/117723), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), with mouths and small marks added. Videos made with her end with a one-line credit to the artist. Please keep it if you post them.
- Voices: Kokoro-82M (Apache-2.0). Voice cloning: Chatterbox Turbo by Resemble AI (MIT). The AI writer: Qwen3.5 by Alibaba's Qwen team (Apache-2.0; downloaded from Hugging Face, not stored here), run with Transformers.js (Apache-2.0) and ONNX Runtime Web (MIT). Groq: OpenAI's open-weight GPT-OSS models (Apache-2.0) on Groq's servers, only with your own key. Every bundled component and its licence is listed in [LICENSES.txt](LICENSES.txt).
