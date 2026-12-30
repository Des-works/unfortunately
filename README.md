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

**PROVEN** comes from code. Template text left showing, the same question asked again after a good answer, nonsense that gets a pass, or no way to try the thing without an account or payment. Each has a receipt: the words seen, the step, and usually a screenshot.

**ARGUABLE** is the clerk's opinion, from a language model that reads the page. Code keeps a reason only if it quotes words really on the page or names a step that really happened. Then a second call argues your side; an exact quote elsewhere that answers the complaint removes it.

If nothing holds up, the letter says so. What it could not test is listed as not tested, never as fine. On your own project you can let it type and press. It avoids password, email and card fields, and buttons that send, buy, sign up or delete.

## Why this needs a Sprite

The deploy scripts are checked against the command line help and **have not been run on a Sprite yet**.

| The need | What the code does |
|---|---|
| Strangers' pages are untrusted | Only a separate runner opens them. It holds no key, and the control rebuilds and size checks what it sends back. |
| The browser should have one way out | A firewall rule lets the browser reach only a checking proxy. Without it, visitor links are refused. |
| Nothing should carry over between visitors | The runner is restored to a checkpoint named `clean` after each run. If that fails, visitor links are refused. |
| The model key should stay off the machine | The code sends no key; a connector is meant to add it. |
| It should sleep when nobody is there | A test checks that no timers or open streams remain after a run. |
| It reviews itself | A script sets an automation for every three hours. |

## Run it

Needs Node 22.18 or newer.

```
npm ci
npx playwright install chromium
npm start
```

Then open http://127.0.0.1:8080. For opinions, set `MODEL_BASE_URL` and `MODEL_NAME` to an OpenAI compatible service; without them letters hold only what code proved.

`npm test` runs the tests. For two Sprites, log in with `flyctl auth login`, then from a Bash shell (Git Bash on Windows) run `ORG=your-org bash deploy/all.sh`, make the two connectors it describes, then run `70-configure.sh`, `80-automation.sh` and `90-health.sh`.

## What I learned

- A real quote can sit inside a wrong complaint. Code can check words, not reasoning.
- My page reader once dropped a space between two words. That would have accused someone of a typo they never made.
- Some demos type themselves after the page loads. Reading once misses them.
- The model did not know today's date, and called a future deadline past.
- Telling a model how to phrase things changes what it complains about.

## Known limits

- The opinions are the weak part. On eleven pages I counted roughly one weak or wrong opinion for every one or two letters, by my own judgement, using a small model.
- The model used in testing may not be the one in production.
- The firewall rule and the restore have not been tried on a real Sprite.
- Sign ins, payments and uploads stop it.
- It reads English. It has only been checked in Chromium.
- A restart loses runs in progress.
- Links with a query string are not compared with earlier letters.
