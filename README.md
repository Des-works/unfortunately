# Unfortunately

The agent that writes your rejection letter before the judges do.

- Live: https://control-casia.sprites.app
- Video: TO FILL

I lost two contests this month and learned why too late. So I built an agent that rejects me first.

## What it is

Paste a public link. A clerk tries it in a real browser like a tired judge and writes your rejection letter.

## Try it in 20 seconds

Open the live site and read "the letter we wrote to this hackathon". It is saved, so it opens at once.

With more time, submit `https://control-casia.sprites.app/test-page` with "This is my project" ticked. It is our own page, broken on purpose. A sign in page means the site is not public yet.

## PROVEN and ARGUABLE

**PROVEN** comes from code, with a receipt. Worst first, three at most:

- the same question asked again after a good answer, or nonsense that gets a pass (only when you let it press)
- template text left showing
- no way to try the thing without an account or payment
- a first screen still empty after ten seconds, on two visits
- a dead link on the first page, or a private or missing code repository
- a page wider than a phone, or words cut off on one
- a picture that did not load
- a template's tab title or icon, or no share title and picture. These two alone never earn an "Unfortunately".

**ARGUABLE** is a language model's opinion, filling only places proof left free. Code keeps one only if it quotes the page or names a real step. A second call looks for words that already answer it.

What could not be tested is listed as not tested, never as fine.

## Why two Sprites and a connector

- Strangers' pages are untrusted, so only the **runner** opens them. It holds no key. Its browser is sandboxed and a firewall rule leaves it one way out: a proxy that refuses private addresses.
- The **control** serves the site, keeps memory on disk and checks whatever the runner sends back.
- The model key stays off both machines: a Sprites **connector** adds it, for the control only.
- After each run the control restores the runner to a clean checkpoint through a second connector, or refuses visitor links. Restores by hand took 4.6 to 5.1 seconds. **Through the connector: not tried as of 30 December 2026.**
- A script sets a self review every three hours. Not yet run by that date.

## What is weak

- The opinions. In my own judging, roughly one weak or wrong opinion for every one or two letters, using small models.
- Free model quota is small. When it runs out, the letter says the opinion desk has closed.
- Most ordinary pages get little. Of 28 real pages, 14 got only "no share title or picture".
- The phone, picture and blank screen checks have fired only on our test pages.
- A break out of Chromium's sandbox is not covered.
- Sign ins, payments and uploads stop it. It reads English, in Chromium only. A restart loses runs in progress.

## Run it

Node 22.18 or newer.

```
npm ci
npx playwright install chromium
npm start
```

Open http://127.0.0.1:8080. Opinions need `MODEL_BASE_URL` and `MODEL_NAME`. `npm test` runs the tests. Deploy with `deploy/all.sh`, then the restore connector, then `deploy/finish.sh`.
