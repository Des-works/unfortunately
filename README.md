# Unfortunately

The agent that writes your rejection letter before the judges do.

- Live: TO FILL
- Video: TO FILL

## The story

I lost two contests this month. Both times I found out what was wrong when it was too late. So I built an agent that rejects me first.

You paste a public link into a letter. A clerk opens it in a real browser, tries it the way a tired judge would, and writes back from the Department of Regret on Form U-1: Unfortunately.

One of my own entries still had `[your similar project]` sitting in its demo. Its real judges had complained about exactly that. This found it and put a red ring round it.

## How it decides

Every reason is marked one of two ways.

**PROVEN** comes from code. Each has a receipt: the words seen or the value measured, the step, and usually a screenshot. Worst first, three at most:

- a first screen still empty after ten seconds, on two visits
- no way to try the thing without an account or payment
- the same question asked again after a good answer, or nonsense that gets a pass
- a link on the first page that opens an error page, or a code link to a repository that is private or missing
- template text left showing
- a page wider than a phone screen, or words cut off on one
- a picture that did not load
- a template's tab title or icon, and a shared link with no title or picture of its own. These two are small: on their own they never earn an "Unfortunately".

**ARGUABLE** is the clerk's opinion, from a language model that reads the page. Code keeps a reason only if it quotes words really on the page or names a step that really happened. Then a second call argues your side; an exact quote elsewhere that answers the complaint removes it.

If nothing holds up, the letter says so. What it could not test is listed as not tested, never as fine. On your own project you can let it type and press. It avoids password, email and card fields, and buttons that send, buy, sign up or delete.

## Why this needs a Sprite

Tried on two real Sprites on 30 December 2026. Restoring the runner from the control, through a connector, **has not been tried yet**: restores there were run by hand.

| The need | What the code does |
|---|---|
| Strangers' pages are untrusted | Only a separate runner opens them. It holds no key and the model connector refuses it. The control rebuilds and size checks what it sends back. |
| The browser should have one way out | A firewall rule lets the browser reach only a checking proxy, which refuses private addresses. The browser is sandboxed and cannot use sudo or the Sprite's local socket. Without the rule, visitor links are refused. |
| Nothing should carry over between visitors | The runner is restored to a checkpoint named `clean` after each run. If that fails, visitor links are refused. |
| The model key should stay off the machine | The code sends no key; the Sprites Gemini connector adds it, for the control only. |
| It should sleep when nobody is there | A test checks that no timers or open streams remain after a run. |
| It reviews itself | A script sets an automation for every three hours. |

## Run it

Needs Node 22.18 or newer.

```
npm ci
npx playwright install chromium
npm start
```

Then open http://127.0.0.1:8080. For opinions, set `MODEL_BASE_URL` and `MODEL_NAME`; without them letters hold only what code proved. A base ending in `/v1beta` is spoken to as Gemini, anything else as OpenAI compatible chat completions. `MODEL_NAME` may list several models, tried in turn when one is busy, broken or slow. Each is used at most `MODEL_DAILY_LIMIT` times a day (450). When there are several, the last writes no opinions: it only takes the second look. Letters about this project are code checks alone and call no model.

`npm test` runs the tests. For two Sprites, log in with `flyctl auth login`, then from a Bash shell (Git Bash on Windows) run `bash deploy/all.sh`, make the restore token and its connector, and run `bash deploy/finish.sh`. It opens the site only after a restore has worked. `deploy/sprite/prove-network.sh` and `prove-browser.mjs` check the fence on the runner.

## What I learned

- A real quote can sit inside a wrong complaint. Code can check words, not reasoning.
- My page reader once dropped a space between two words. That would have accused someone of a typo they never made.
- Some demos type themselves after the page loads. Reading once misses them.
- The model did not know today's date, and called a future deadline past.
- Telling a model how to phrase things changes what it complains about.

## Known limits

- The opinions are the weak part. On eleven pages I counted roughly one weak or wrong opinion for every one or two letters, by my own judgement, using a small model.
- On Gemini's free tier the better Flash models allow about 20 calls a day each and are often busy. When none can answer, the letter says the opinion desk has closed and stands on what code proved. The small model no longer writes opinions: on eleven saved pages I counted 6 of its 9 weak or wrong.
- The fence stops web pages. A flaw that breaks out of Chromium's sandbox is not covered.
- Sign ins, payments and uploads stop it.
- It reads English. It has only been checked in Chromium.
- A restart loses runs in progress.
- Links with a query string are not compared with earlier letters.
