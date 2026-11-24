Doomscroll Lectures (stand-alone website)
=========================================

This folder is the whole app. It runs in the browser and needs no account, no server code and no AI service:
scripts, voices, cloned voices, background removal and video export all run on the visitor's own device.

Put it online (free)
- GitHub Pages: create a public repository, upload everything in this folder (keep the folders), then
  Settings -> Pages -> Deploy from branch -> main / root. The site appears at https://<you>.github.io/<repository>/
- Any static web host works the same way (Netlify, Cloudflare Pages, your school's web space): upload the folder as it is.

Run it on your own computer
- Unzip the folder and double-click index.html. Chrome or Edge work best. Nothing needs to be installed and it
  works offline, apart from the one-time download of the voice-copy files for cloned voices.

Better scripts and faster cloned voices (optional, Chrome or Edge)
- Settings -> Script writer: Chrome's own built-in AI can write the scripts, on your computer. Chrome downloads that
  model once (a few GB) when you press "Set up Chrome's built-in AI". Without it, the built-in writer makes them.
- Cloned voices use the graphics card when it is faster than the processor. The app checks this by itself and stops
  using the card if it is slower. It never uses it while the page is hidden or "Go easy on this computer" is on.

Notes
- Chrome or Edge on a computer works best. The voice files load the first time you open the app.
- Cloned voices download 476 MB of model files once, from Resemble AI's page on Hugging Face. The browser keeps them,
  so about 500 MB of free disk space is needed. Private or incognito windows may not be able to keep files this big:
  use a normal window.
- Licences for the bundled components are in LICENSES.txt.
- The built-in character is drawn by LisadiKaprio ("Kuudere Visual Novel Sprite", CC BY 4.0, edited). If you post
  videos made with her, the credit on their last screen covers the artist's licence: keep it in.
