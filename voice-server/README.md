# Doomscroll Lectures voice server

This small server gives everyone who uses Doomscroll Lectures voices that sound like real people, without anyone
having to paste a key. It keeps **your** Speechify API key secret and voices one line at a time for the app, up to a
daily allowance per person. It runs on Cloudflare Workers, and the free plans of Cloudflare and Speechify are enough
to start.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/3lias-spec/doomscroll-lectures/tree/main/voice-server)

## Before you start

- **An adult has to own the accounts.** Speechify's accounts are for people aged 18 or over, so a parent or another
  adult should sign up for Speechify and Cloudflare and do the steps below (or do them together).
- **The key is a password.** Never send it to anyone, never paste it in a chat (not even to Claude), and never put it
  in a file in the repository. It only ever goes into Cloudflare's secret box in step 2.
- The repository has to be public on GitHub for the button to work.

## Set it up (about 10 minutes)

1. **Get a Speechify API key.** Sign up at [platform.speechify.ai](https://platform.speechify.ai) (the free plan is
   fine, no card needed), open **API keys**, create a key and copy it.
2. **Deploy the server.** Press the **Deploy to Cloudflare** button above. Sign up or sign in to Cloudflare, let it
   connect to GitHub (it makes a copy of this folder in your GitHub account, which is what it runs), and when it asks
   for **SPEECHIFY_API_KEY**, paste the Speechify key. Press **Deploy** and wait a minute.
3. **Check it.** Open the address Cloudflare shows, something like
   `https://doomscroll-voices.your-name.workers.dev`. It should say **"Doomscroll Lectures voice server: ready."**
   If it says "not set up yet", the key is missing: add it in the Cloudflare dashboard under
   **Workers & Pages → doomscroll-voices → Settings → Variables and Secrets → Add → Secret**, named
   `SPEECHIFY_API_KEY`.
4. **Put the address into the app.** The address is not secret. Give it to Claude (or put it in `voice-server.json`
   as `{"url": "https://doomscroll-voices.your-name.workers.dev"}` and rebuild): the app is built with it, and from
   then on every visitor gets real voices by default.

If the button doesn't work: in the Cloudflare dashboard choose **Workers & Pages → Create → Import a repository**,
pick the repository, set the root directory to `voice-server`, deploy, then add the secret as in step 3.

Without GitHub, from a computer with Node.js: in this folder run `npm install`, then `npx wrangler login` (signs in
to Cloudflare in the browser), `npx wrangler secret put SPEECHIFY_API_KEY` (paste the key when it asks; it isn't
shown or saved in any file) and `npx wrangler deploy`.

## What it costs

| | Free plan | When you need more |
|---|---|---|
| Speechify | 500,000 characters a month, and it simply stops when they are used up (no bill) | paid plans start at about $10 a month: see speechify.ai |
| Cloudflare Workers | 100,000 requests a day | not needed for this |

A one-minute video is about 1,300 characters. With the settings below, everyone together can voice about 11
one-minute videos a day, which keeps you inside Speechify's free month. Lines that were voiced once are kept in each
viewer's browser, so watching again or exporting costs nothing more.

On a paid Speechify plan, raise `DAILY_CHARS_TOTAL` (and `DAILY_CHARS_PER_PERSON` if you like). Speechify can top up a
paid balance automatically: leave automatic top-up off and the daily total also caps what you can spend.

## Settings

They are in [`wrangler.jsonc`](wrangler.jsonc) under `vars`. Change them in your copy on GitHub and Cloudflare deploys
the change by itself in a minute. (Changes made only in the Cloudflare dashboard are replaced at the next deploy.)

| Setting | Default | What it does |
|---|---|---|
| `ALLOWED_ORIGINS` | `https://3lias-spec.github.io` | Where the app may call from: its web address. Add `, null` to let the app opened from a downloaded folder use real voices too. It is off by default because other websites could then reach the server through a hidden frame; without it, the folder version uses the built-in voice. |
| `DAILY_CHARS_PER_PERSON` | `4000` | Characters one person may voice per day (about 3 one-minute videos). A person is one internet connection. |
| `DAILY_CHARS_TOTAL` | `15000` | Characters everyone together may voice per day. When it is used up, the app uses its built-in voice until midnight UTC. |
| `MAX_CHARS_PER_REQUEST` | `800` | The longest piece of text voiced in one request (longer text is split by the app). |
| `VOICES` | `sabrina:Sabrina:female, harper_32:Harper:female, imogen_32:Imogen:female` | The voices the app may use, as `id:Name:gender`. The first is the teacher's (Yuki) and the second the student's (Momo) unless a viewer picks others. If one doesn't work, remove it. |

The model (Speechify's Simba 3.5) and the audio format are fixed in the code.

## How it keeps your key and your bill safe

- The key is an encrypted Cloudflare secret. It is never in the app, the repository or any answer the server gives.
- Only requests from the app's own web address are answered. Browsers enforce this, so other websites can't use the server.
- Every person has a daily allowance and everyone together has a daily total, so nobody can use up your month. A
  script can pretend to be the app, but it still only gets one person's allowance, and the total caps everything.
- It voices only plain text, only with the listed voices, at most `MAX_CHARS_PER_REQUEST` characters at a time.
  There is no way to clone voices or reach any other part of Speechify through it.
- Nothing is logged and no text is kept. Speechify's answer goes straight back to the app.
- Counts are kept under a salted fingerprint that changes every day, never an address, and yesterday's counts are deleted.
- Each request tells Speechify only an anonymous fingerprint of the person (a "safety identifier"), so if someone ever
  misused it, Speechify can tell that person apart from your other users.
- If someone floods the server, the worst that can happen on the free plans is that real voices stop until the next
  day. It can't cost money.

## Rules to follow

- Speechify's terms apply to you as the account owner: accounts are for adults, and AI voices must be labelled as AI.
  The app does this: videos say "AI voices: Speechify" on the end card and in the file.
- The words of the lectures people voice are sent to Speechify. The app says so in its settings.

## For developers

```
npm install
npm test        # the server in Cloudflare's own runtime (Miniflare), with a stand-in Speechify
```

`src/index.js` is the server, `src/lib.js` its small rules, and `test/` the tests. Nothing here needs a real key.
