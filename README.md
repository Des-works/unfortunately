# Unfortunately

The agent that writes your rejection letter before the judges do.

- Live: https://control-casia.sprites.app
- Video: TO FILL

I lost two contests this month and learned why too late. So I built an agent that rejects me first.

## What it is

Paste a public link. A clerk tries it in a real browser like a tired judge and writes your rejection letter.

## Try it in 20 seconds

Open the live site and read "the letter we wrote to this hackathon". It is saved, so it opens at once.

With more time, submit `https://control-casia.sprites.app/test-page` with "This is my project" ticked. It is our own page, broken on purpose.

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

## Why two Sprites

- Strangers' pages are untrusted, so only the **runner** opens them. It holds no key. Its browser is sandboxed and a firewall rule leaves it one way out: a proxy that refuses private addresses.
- The **control** serves the site, keeps memory on disk and checks whatever the runner sends back.
- The model key stays off both machines: a Sprites **connector** adds it, for the control only.
- After each visit the control asks the runner to [restore itself](https://docs.fly.io/sprites/concepts/checkpoints) to its checkpoint named "clean". The runner's service, outside the browser's group and sandbox, checks the name and refuses during a visit. No token is involved.
- The control believes a restore only if a new boot name appears and the marker file it had written before the visit is gone. Otherwise visitor links stay closed. By hand from inside, a restore took 3.8 to 4.6 seconds.
- A Sprite automation runs a self review every three hours. It was first run on 31 December 2026, started by hand through the automation itself, and filed its letter.

## What is weak

- The opinions. In my own judging, roughly one weak or wrong opinion for every one or two letters, using small models.
- Free model quota is small. When it runs out, the letter says the opinion desk has closed for the day. When the model service is busy it says so instead, after one second try.
- Most ordinary pages get little. Of 28 real pages, 14 got only "no share title or picture".
- The phone, picture and blank screen checks have fired only on our test pages.
- A break out of Chromium's sandbox is not covered.
- A page that broke out of that sandbox and also took over the runner's service could fake both restore proofs.
- Sign ins, payments and uploads stop it. It reads English, in Chromium only. A restart loses runs in progress.

## Run it

Node 22.18 or newer.

```
npm ci
npx playwright install chromium
npm start
```

Open http://127.0.0.1:8080. Opinions need `MODEL_BASE_URL` and `MODEL_NAME`. `npm test` runs the tests. Deploy with `deploy/all.sh`, add the model connector for the control, then `deploy/finish.sh`.
