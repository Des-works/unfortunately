// One real run through the site at `base`, saved as the pages it served, the
// steps it reported and the screenshots it took. Nothing here is written by us.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const ASSETS = [
  "/style.css",
  ...["grain", "knit", "tinsel", "hole", "coffee"].map((n) => `/art/${n}.svg`),
  ...["CourierPrime-Regular", "CourierPrime-Bold", "Anton-Regular"].map((n) => `/fonts/${n}.ttf`),
];

export async function capture({ base, link, fixturePage, fix, take }) {
  const root = base.replace(/\/$/, "");
  const save = async (path, body) => {
    const file = join(take, "site", path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
  };
  const get = async (path) => {
    const res = await fetch(root + path);
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  /** Saves a page under a name of our own, with the screenshots it shows. */
  const keep = async (name, path) => {
    const html = (await get(path)).toString("utf8");
    await save(`/${name}.html`, html);
    for (const [, shot] of html.matchAll(/(?:href|src)="(\/[^"]+\/shot\/[^"]+\.jpg)"/g)) await save(shot, await get(shot));
    return html;
  };
  /** The job's own steps, as the waiting page receives them. */
  const steps = async (id) => {
    const res = await fetch(`${root}/letter/${id}/events`, { signal: AbortSignal.timeout(300_000) });
    const found = [];
    if (res.status === 204) throw new Error("the run ended before its steps could be read");
    let text = "";
    for await (const chunk of res.body) {
      text += Buffer.from(chunk).toString("utf8");
      if (text.includes("event: done")) break;
    }
    for (const [, data] of text.matchAll(/event: step\ndata: (.*)\n/g)) found.push(JSON.parse(data));
    return found;
  };

  for (const path of ASSETS) await save(path, await get(path));
  await keep("home", "/");
  await keep("hackathon", "/hackathon");

  const browser = await chromium.launch();
  const meta = { base: root, link, at: new Date().toISOString() };
  try {
    const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const showFixture = async (name) => {
      if (!fixturePage) return;
      const own = await context.newPage();
      await own.goto(fixturePage);
      await mkdir(join(take, "site"), { recursive: true });
      await own.screenshot({ path: join(take, "site", `${name}.png`) });
      await own.close();
    };
    const run = async (name, press) => {
      await press();
      await page.waitForURL(/\/letter\/[\w-]{16}$/, { waitUntil: "commit" });
      const id = page.url().split("/").at(-1);
      await keep(`${name}-waiting`, `/letter/${id}`);
      const started = Date.now();
      const list = await steps(id);
      await keep(name, `/letter/${id}`);
      meta[name] = { id, steps: list, seconds: (Date.now() - started) / 1000 };
      // The waiting page reloads itself into the letter.
      await page.waitForSelector(".verdict", { timeout: 300_000 });
    };

    await showFixture("fixture-before");
    await page.goto(`${root}/`);
    await run("before", async () => {
      await page.fill("#link", link);
      await page.check("#press");
      await page.click("button[type=submit]");
    });

    if (fix) await fix();
    await showFixture("fixture-after");
    await run("after", () => page.getByRole("button", { name: "I fixed it, look again" }).click());

    await keep("cabinet", "/cabinet");
  } finally {
    await browser.close();
  }
  await writeFile(join(take, "meta.json"), JSON.stringify(meta, null, 2));
  return meta;
}
