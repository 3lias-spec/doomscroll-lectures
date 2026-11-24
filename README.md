# Doomscroll Lectures

Paste a textbook passage or your homework and get a short TikTok-style explainer video: a narrated script, a whiteboard where key terms pop in, word-by-word captions, a character who reacts, and a quick quiz at the end. Save it as an MP4 small enough for Discord.

**Open the app: https://3lias-spec.github.io/doomscroll-lectures/**

It's free and needs no account. Everything runs in your browser: nothing you paste, upload or record is sent anywhere.

## Use it on your own computer
1. Click **Code → Download ZIP** at the top of this page and unzip it.
2. Double-click `index.html`.

It works offline after that.

## What you need
- A recent Chrome or Edge on a computer. Firefox, Safari and phones haven't been tested.
- About 100 MB of browser storage for the voices. They download once, the first time you make a video.
- Cloned voices need a one-time 476 MB download of Resemble AI's Chatterbox files. The app fetches them for you from Hugging Face and checks every piece.
- Optional but recommended: **the AI writer** (Settings → Script writer → *Set up the AI writer*, or the button under *Make my video*). An open-source AI model, Qwen3.5 by Alibaba's Qwen team (Apache-2.0), then writes the scripts on your own graphics card: it explains the material in its own words, with a worked example and a quiz. It downloads once from Hugging Face — 3.1 GB for the best version, or 1.6 GB for a smaller one for weaker computers — every piece is checked before it's kept, and after that it works offline. No account, no API key, and nothing you paste leaves your computer. It needs Chrome or Edge with a graphics card that web pages can use (WebGPU). Without it, the app's built-in writer makes the scripts from your own sentences.

## The AI writer, in short
- **Which version?** Pick *Best explanations* (Qwen3.5 4B, 3.1 GB) on a gaming PC or a recent laptop with a real graphics card. Pick *Smaller and faster* (Qwen3.5 2B, 1.6 GB) on an older or thinner laptop; its explanations are simpler and it gets more wrong in history and in languages other than English.
- **Speed** depends on your graphics card. The first script after opening the page takes longer while the model loads onto the card.
- **Your PC:** the model is let go from the graphics card a minute after you switch away from the page (or ten minutes after the last script), so it won't hold on to the card while you game.
- **Removing it:** Settings → Script writer → *Remove the AI writer* deletes the download.

## Credits
- The built-in character is drawn by LisadiKaprio ([“Kuudere Visual Novel Sprite”](https://opengameart.org/node/117723), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), with mouths and small marks added. Videos made with her end with a one-line credit to the artist. Please keep it if you post them.
- Voices: Kokoro-82M (Apache-2.0). Voice cloning: Chatterbox Turbo by Resemble AI (MIT). The AI writer: Qwen3.5 by Alibaba's Qwen team (Apache-2.0; downloaded from Hugging Face, not stored here), run with Transformers.js (Apache-2.0) and ONNX Runtime Web (MIT). Every bundled component and its licence is listed in [LICENSES.txt](LICENSES.txt).
