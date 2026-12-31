# Unfortunately

The agent that writes your rejection letter before the judges do.

- Live: https://control-casia.sprites.app
- Video: https://x.com/2much2ba/status/2138583129883398237

I lost two contests this month and learned why too late. So I built an agent that rejects me first.

Paste a public link. A clerk tries it in a real browser and writes your rejection letter.

## Try it in 20 seconds

Open the live site and read "the letter we wrote to this hackathon". It is already saved.

With a minute, submit `https://control-casia.sprites.app/test-page` with "This is my project" ticked. We broke that page on purpose.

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

**ARGUABLE** is an opinion from a free Gemini model, filling only places proof left free. Code keeps one only if it quotes the page or names a real step. A second call looks for words that already answer it. Those models are often busy. The letter then says so and stands on its proven reasons.

Anything untested is listed as not tested, never as fine.

## Why two Sprites

- Only the **runner** opens strangers' pages. It holds no key. Its browser is sandboxed and a firewall rule leaves it one way out: a proxy that refuses private addresses.
- The **control** serves the site, keeps memory on disk and checks whatever the runner sends back.
- The model key stays off both machines: a Sprites **connector** adds it, for the control only.
- After each visit the runner [restores itself](https://docs.fly.io/sprites/concepts/checkpoints) to a "clean" checkpoint when the control asks. No token is involved, and the browser cannot ask.
- The control believes it only if a new boot name appears and its marker file is gone. Otherwise visitor links stay closed. By hand, a restore took 3.8 to 4.6 seconds.
- A Sprite automation reviews this project every three hours. It has run on schedule since 31 December 2026. Those letters use code checks only and go in the public filing cabinet.

## What is weak

- The opinions. On 11 saved pages the smallest model gave 9, and 6 were weak or wrong.
- Free model quota is small. Once it is spent, the letter says the opinion desk has closed for the day.
- Most ordinary pages get little. Of 28 real pages checked by code alone, 14 got only "no share title or picture".
- The phone, picture and blank screen checks have fired only on our test pages.
- A break out of Chromium's sandbox is not covered. One that took the runner's service could fake both restore proofs.
- Sign ins, payments and uploads stop it. English and Chromium only.
- A restart loses runs in progress.

## Run it

Node 22.18 or newer.

```
npm ci
npx playwright install chromium
npm start
```

Open http://127.0.0.1:8080. Opinions need `MODEL_BASE_URL` and `MODEL_NAME`. `npm test` runs the tests. Deploy with `deploy/all.sh`, add the model connector for the control, then `deploy/finish.sh`.
