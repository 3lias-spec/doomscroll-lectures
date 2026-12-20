# Doomscroll Lectures script server

This small server lets everyone who uses Doomscroll Lectures get scripts written by a real AI (OpenAI's open GPT-OSS
models, running on Groq), with no sign-in and nothing to set up. It keeps **your** Groq API key secret and writes one
part of a script at a time for the app, up to a daily allowance per person. It runs on Cloudflare Workers, and the
free plans of Cloudflare and Groq are enough.

Without it, viewers who haven't set anything up get the app's built-in writer, which can only reuse the sentences of
the text they paste.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/3lias-spec/doomscroll-lectures/tree/main/script-server)

## Before you start

- **The key is a password.** Never send it to anyone, never paste it in a chat (not even to Claude), and never put it
  in a file in the repository. It only ever goes into Cloudflare's secret box in step 2.
- **Use a new key made just for this server.** If you ever pasted a Groq key somewhere (a chat, a message, a file),
  delete that key at [console.groq.com/keys](https://console.groq.com/keys).
- **The accounts are for adults** (Groq: 18 and over; Cloudflare: 16 and over in most places). If you are younger, a
  parent or another adult should own the accounts and do the steps with you.
- The repository has to be public on GitHub for the button to work.

## Set it up (about 5 minutes)

1. **Make a Groq API key.** Sign in at [console.groq.com/keys](https://console.groq.com/keys), press
   **Create API Key**, name it `doomscroll-script-server` and copy it.
2. **Deploy the server.** Press the **Deploy to Cloudflare** button above. Sign up or sign in to Cloudflare, let it
   connect to GitHub (it makes a copy of this folder in your GitHub account, which is what it runs), and when it asks
   for **GROQ_API_KEY**, paste the key. Press **Deploy** and wait a minute.
3. **Check it.** Open the address Cloudflare shows, something like
   `https://doomscroll-scripts.your-name.workers.dev`. It should say
   **"Doomscroll Lectures script server: ready."** If it says "not set up yet", the key is missing: add it in the
   Cloudflare dashboard under **Workers & Pages → doomscroll-scripts → Settings → Variables and Secrets → Add →
   Secret**, named `GROQ_API_KEY`.
4. **Send the address to Claude.** The address is not secret. The app is then built with it, and from then on every
   visitor's scripts are written by the AI by default.

If the button doesn't work: in the Cloudflare dashboard choose **Workers & Pages → Create → Import a repository**,
pick the repository, set the root directory to `script-server`, deploy, then add the secret as in step 3.

Without GitHub, from a computer with Node.js: in this folder run `npm install`, then `npx wrangler login` (signs in to
Cloudflare in the browser), `npx wrangler secret put GROQ_API_KEY` (paste the key when it asks; it isn't shown or
saved in any file) and `npx wrangler deploy`.

## How much it can write

The app sends a text in parts of about a page (3,600 characters): a one-page text is one request, a long Wikipedia
article about ten. Groq's free plan allows each model about **one request a minute** (8,000 tokens a minute),
**100 requests a day** and **200,000 tokens a day** (roughly 30 requests). The app uses both models, so together that
is about 60 parts a day: around 20 one-page videos, or 5 videos of long articles.

When Groq's free limit is reached, the app waits a moment or switches to the other model; when the day's limit is
used up, the app's other script writers take over until it resets. It never costs money on the free plans: Groq
simply stops answering until the limit resets, and Cloudflare's free plan (100,000 requests a day) is far more than
this needs.

If many people use the app, Groq's paid Developer plan has much higher limits (see
[groq.com/pricing](https://groq.com/pricing)); then raise `DAILY_REQUESTS_TOTAL` below.

## Settings

They are in [`wrangler.jsonc`](wrangler.jsonc) under `vars`. Change them in your copy on GitHub and Cloudflare deploys
the change by itself in a minute. (Changes made only in the Cloudflare dashboard are replaced at the next deploy.)

| Setting | Default | What it does |
|---|---|---|
| `ALLOWED_ORIGINS` | `https://3lias-spec.github.io` | Where the app may call from: its web address. Add `, null` to let the app opened from a downloaded folder use it too. It is off by default because other websites could then reach the server through a hidden frame. |
| `DAILY_REQUESTS_PER_PERSON` | `20` | Requests one person may make per day (about two long articles, or many short texts). A person is one internet connection. |
| `DAILY_REQUESTS_TOTAL` | `190` | Requests everyone together may make per day (Groq's free plan: 100 per model). |
| `MAX_CHARS_PER_REQUEST` | `40000` | The most text (the app's instructions plus the text to teach) one request may send. |
| `MAX_OUTPUT_TOKENS` | `8192` | The longest answer one request may ask for. |
| `MODELS` | `openai/gpt-oss-120b, openai/gpt-oss-20b` | The Groq models the app may use, best first. If Groq retires one, remove it here. |

## How it keeps your key and your account safe

- The key is an encrypted Cloudflare secret. It is never in the app, the repository or any answer the server gives.
- Only requests from the app's own web address are answered. Browsers enforce this, so other websites can't use the server.
- Every person has a daily allowance and everyone together has a daily total. A script can pretend to be the app, but
  it still only gets one person's allowance, and the total caps everything.
- It only writes chat answers with the listed models. Each request is rebuilt from the few fields the app needs, so
  nothing else of your Groq account (other models, files, batches, keys) can be reached through it.
- Nothing is logged and no text is kept: Groq's answer is streamed straight back to the app.
- Counts are kept under a salted fingerprint that changes every day, never an address, and yesterday's counts are deleted.
- If someone floods the server, the worst that can happen on the free plans is that AI scripts stop until the next
  day. It can't cost money.

## Rules to follow

- Groq's terms apply to you as the account owner.
- The texts people paste are sent to Groq to write their scripts. The app says so where it names the script writer.

## For developers

```
npm install
npm test        # the server in Cloudflare's own runtime (Miniflare), with a stand-in Groq
```

`src/index.js` is the server, `src/lib.js` its small rules, and `test/` the tests. Nothing here needs a real key.
