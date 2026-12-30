import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";
import { composeLetter } from "../src/letter.ts";
import { createSite, readBlank } from "../src/site/server.ts";
import type { SiteOptions } from "../src/site/server.ts";
import { letterPage } from "../src/site/views.ts";
import { review } from "../src/store.ts";
import type { Filed } from "../src/store.ts";
import { testAllowance } from "../src/test-allowance.ts";
import type { TestHooks } from "../src/test-allowance.ts";
import { CHECKS } from "../src/types.ts";
import type { Kind, RunResult } from "../src/types.ts";

let fixtures: Fixtures;
let hooks: TestHooks;
let browser: Browser;
const made: string[] = [];
const open = new Set<() => void>();

async function site(more: Partial<SiteOptions> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), "uf-site-"));
  made.push(dataDir);
  const s = createSite({ dataDir, test: hooks, rate: { max: 100, windowMs: 60_000 }, ...more });
  await new Promise<void>((done) => s.server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
  const post = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(`${base}/review`, { method: "POST", redirect: "manual", headers, body: new URLSearchParams(fields) });
  const get = async (path: string) => {
    const r = await fetch(base + path, { redirect: "manual" });
    return { status: r.status, headers: r.headers, body: await r.text() };
  };
  const shut = () => { s.server.closeAllConnections(); s.server.close(); };
  open.add(shut);
  const close = async () => {
    open.delete(shut);
    await s.idle();
    s.server.closeAllConnections();
    await new Promise((done) => s.server.close(done));
  };
  return { ...s, base, dataDir, post, get, close };
}

before(async () => {
  fixtures = await startFixtures();
  hooks = testAllowance({ hosts: { "fixtures.test": fixtures.port } });
  browser = await chromium.launch();
});
after(async () => {
  for (const shut of open) shut();
  await browser.close();
  await fixtures.close();
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

function result(kind: Kind, more: Partial<RunResult> = {}): RunResult {
  return {
    run_id: "AAAAAAAAAAAAAAAA", url: "https://example.org/thing", origin: "visitor", mode: "look", size: "laptop",
    at: "2026-12-30T10:00:00.000Z", kind, detail: "a detail", notes: {}, evidence: [], steps: [], visited: [],
    demo_links: [], waited_ms: 9000, duration_ms: 1000, cut_short: false,
    checks: Object.fromEntries(CHECKS.map((c) => [c, "not_tested"])) as RunResult["checks"],
    ...more,
  };
}
const filedFrom = async (r: RunResult): Promise<Filed> => ({
  id: r.run_id, at: r.at, origin: r.origin, url: r.url, mode: r.mode, size: r.size, kind: r.kind, cut_short: r.cut_short,
  looked: "today", demo_links: r.demo_links, duration_ms: 1, letter: await composeLetter(r),
});

test("what is put in the blank", () => {
  const url = (s: string) => {
    const r = readBlank(s);
    return r.ok ? r.url : `no: ${r.error}`;
  };
  assert.match(url(""), /still blank/);
  assert.match(url("   "), /still blank/);
  assert.match(url("hello"), /not a link/);
  assert.match(url("my project is great"), /not a link/);
  assert.match(url("https://"), /not a link/);
  assert.match(url(`https://a.example/${"x".repeat(3000)}`), /longer than/);
  assert.equal(url("example.org/a?b=1"), "https://example.org/a?b=1");
  assert.equal(url("  https://example.org "), "https://example.org");
  assert.equal(url("example.org:443/x"), "https://example.org/x");
  assert.equal(url("192.168.0.1/admin"), "https://192.168.0.1/admin");
  // Left for the engine to refuse, in a letter.
  assert.equal(url("ftp://example.org"), "ftp://example.org");
  assert.equal(url("javascript:alert(1)"), "javascript:alert(1)");
});

describe("the server", () => {
  test("pages, health, headers and things that are not there", async () => {
    const s = await site();
    const home = await s.get("/");
    assert.equal(home.status, 200);
    assert.match(home.body, /This is my project, you may press the buttons/);
    assert.doesNotMatch(home.body, /name="press" type="checkbox" checked/);
    assert.match(home.headers.get("content-security-policy")!, /default-src 'none'/);
    assert.equal(home.headers.get("referrer-policy"), "no-referrer");
    assert.equal((await s.get("/health")).body, '{"ok":true}');
    for (const path of ["/nope", "/letter/AAAAAAAAAAAAAAAA", "/letter/..%2F..%2Fpackage.json", "/art/..%2F..%2Fpackage.json",
      "/letter/AAAAAAAAAAAAAAAA/shot/ev_1.jpg", "/package.json", "/data/memory.db"]) {
      assert.equal((await s.get(path)).status, 404, path);
    }
    assert.equal((await s.get("/letter/AAAAAAAAAAAAAAAA/events")).status, 204);
    for (const path of ["/style.css", "/app.js", "/fonts/Anton-Regular.ttf", "/art/knit.svg", "/share.png", "/example", "/cabinet"]) {
      assert.equal((await s.get(path)).status, 200, path);
    }
    await s.close();
  });

  test("bad input gets a sentence, a private address gets a letter, a stranger's form is turned away", async () => {
    const s = await site();
    for (const [link, say] of [["", /still blank/], ["banana", /not a link/], [`https://x.example/${"y".repeat(5000)}`, /longer than/]] as const) {
      const r = await s.post({ link });
      assert.equal(r.status, 400);
      assert.match(await r.text(), say);
    }
    assert.match(await (await s.post({ link: '"><script>x</script> y' })).text(), /value="&#34;&#62;&#60;script/);
    assert.equal((await s.post({ link: "a".repeat(40_000) })).status, 400);
    const refused = await s.post({ link: "http://192.168.0.1/admin?token=hush" });
    assert.equal(refused.status, 303);
    const letter = await s.get(refused.headers.get("location")!);
    assert.match(letter.body, /An address I may not open/);
    assert.doesNotMatch(letter.body, /hush|look again/);
    assert.match(letter.headers.get("x-robots-tag")!, /noindex/);
    assert.equal((await s.post({ link: "example.org" }, { "sec-fetch-site": "cross-site" })).status, 403);
    await s.close();
  });

  test("too many links in a few minutes", async () => {
    const s = await site({ rate: { max: 2, windowMs: 60_000 } });
    const send = () => s.post({ link: "http://10.0.0.1/" });
    assert.equal((await send()).status, 303);
    assert.equal((await send()).status, 303);
    assert.equal((await send()).status, 429);
    await s.close();
  });

  test("one run, its real steps as a stream that ends, then the letter with its receipt", async () => {
    const s = await site();
    const ticking = () => process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
    const atRest = ticking();
    const first = await s.post({ link: "http://fixtures.test/leftovers-bad?session=hush" });
    const where = first.headers.get("location")!;
    // Pressing twice lands on the same run.
    assert.equal((await s.post({ link: "http://fixtures.test/leftovers-bad?session=hush" })).headers.get("location"), where);
    const waiting = await s.get(where);
    assert.match(waiting.body, /Your link has been received/);
    assert.doesNotMatch(waiting.body, /hush/);
    // This request only returns because the server ends the stream when the run ends.
    const stream = (await s.get(`${where}/events`)).body;
    assert.match(stream, /event: step\ndata: .*Opened http:\/\/fixtures\.test\/leftovers-bad on a laptop screen/);
    assert.match(stream, /event: done\ndata: \{"type":"done"\}\n\n$/);
    assert.equal((await s.get(`${where}/events`)).status, 204);

    const letter = await s.get(where);
    assert.match(letter.body, /class="tag proven"/);
    assert.match(letter.body, /class="ring"/);
    assert.doesNotMatch(letter.body, /hush/);
    const shot = /href="([^"]+\.jpg)"/.exec(letter.body)![1]!;
    assert.equal((await s.get(shot)).status, 200);
    // Nothing is left ticking once the run is over.
    await s.idle();
    await new Promise((done) => setTimeout(done, 1500));
    assert.ok(ticking() <= atRest, `${ticking()} timers, ${atRest} before the run: ${process.getActiveResourcesInfo()}`);
    const filed = JSON.parse(await readFile(join(s.dataDir, "letters", where.split("/")[2]!, "letter.json"), "utf8")) as Filed;
    const box = filed.letter.reasons[0]!.receipts[0]!.box!;
    assert.ok(box.x > 0 && box.y > 0 && box.w > 0.02 && box.x + box.w < 1 && box.h < 0.2, JSON.stringify(box));
    assert.doesNotMatch((await s.get("/cabinet")).body, new RegExp(where.split("/")[2]!));
    await s.close();
  });

  test("a second visitor is told their place, and a full tray says so", async () => {
    const s = await site({ limits: { hardMs: 2500 } });
    const send = (n: number) => s.post({ link: `http://fixtures.test/never?n=${n}` });
    const places = [];
    for (let n = 0; n < 6; n++) places.push((await send(n)).headers.get("location")!);
    assert.equal(new Set(places).size, 6);
    assert.match((await s.get(places[1]!)).body, /One link is ahead of yours/);
    assert.match((await s.get(places[5]!)).body, /5 links are ahead/);
    const full = await send(6);
    assert.equal(full.status, 503);
    assert.match(await full.text(), /tray is full/);
    await s.close();
    assert.match((await s.get("/health").catch(() => ({ body: "closed" }))).body, /closed/);
  });

  test("only the schedule or the owner, on our own entry, reaches the cabinet", async () => {
    const own = "http://fixtures.test/";
    const s = await site({ ownEntry: own });
    const base = { dataDir: s.dataDir, model: null, ownEntry: own, test: hooks, mode: "look" as const };
    const visitor = await review({ ...base, url: `${own}untestable-bad`, origin: "visitor" });
    const elsewhere = await review({ ...base, url: "http://10.0.0.1/", origin: "owner" });
    assert.match((await s.get("/cabinet")).body, /0 letters[\s\S]*The drawer is empty/);
    const mine = await review({ ...base, url: `${own}untestable-bad`, origin: "schedule" });
    const cabinet = (await s.get("/cabinet")).body;
    assert.match(cabinet, /1 letter</);
    assert.ok(cabinet.includes(mine.id) && !cabinet.includes(visitor.id) && !cabinet.includes(elsewhere.id));
    assert.match((await s.get(`/letter/${mine.id}`)).body, /wrote about its own project/);
    await s.close();
  });
});

describe("letter pages", () => {
  const cases: [Kind, RegExp][] = [
    ["refused", /An address I may not open/], ["dead_link", /Nobody home/], ["bot_block", /Stopped at the door/],
    ["never_loaded", /Still waiting/], ["cookie_wall", /The cookie wall/], ["crashed", /Our own equipment/],
    ["github", /A folder of code, not an app/], ["non_english", /A language the clerk cannot file/], ["slow", /It took its time/],
  ];
  for (const [kind, subject] of cases) {
    test(`${kind} has its own readable page`, async () => {
      const html = letterPage("http://x", await filedFrom(result(kind)), { place: "private", shots: "/s" });
      assert.match(html, subject);
      assert.match(html, /What you can do:/);
      assert.doesNotMatch(html, /undefined|NaN|\[object/);
    });
  }

  test("a run cut short says so, and a GitHub link offers the live one", async () => {
    const cut = letterPage("http://x", await filedFrom(result("page", { cut_short: true })), { place: "private", shots: "/s" });
    assert.match(cut, /We ran out of time/);
    const git = letterPage("http://x", await filedFrom(result("github", { demo_links: ["https://demo.example.org/"] })), { place: "private", shots: "/s" });
    assert.match(git, /<input type="hidden" name="link" value="https:\/\/demo\.example\.org\/">/);
  });

  test("words from a stranger's page are never markup", async () => {
    const r = result("page", {
      url: "https://example.org/<img>",
      evidence: [{ id: "ev_1", check: "leftovers", rule: "todo", step: 1, action: '<script>a</script>', page_url: "", seen_text: '<b onclick="x">TODO</b>', screenshot: "", sha256: "", at: "", after_press: false }],
    });
    const html = letterPage("http://x", await filedFrom(r), { place: "private", shots: "/s" });
    assert.doesNotMatch(html, /<img>|<script>a|<b onclick/);
  });
});

describe("in a real browser", () => {
  let s: Awaited<ReturnType<typeof site>>;
  let page: Page;
  const errors: string[] = [];
  before(async () => {
    s = await site();
    page = await browser.newPage({ viewport: { width: 360, height: 740 } });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  });
  after(async () => {
    await page.close();
    await s.close();
  });
  const noSideways = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, page.url());

  test("keyboard only, double press, reload in the middle, then back", async () => {
    await page.goto(s.base);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "link", "the blank is ready to type into");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".wrong");
    assert.match((await page.textContent(".wrong"))!, /still blank/);

    await page.goto(s.base);
    await page.keyboard.type("http://fixtures.test/stuck-bad");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "the example on our own test page");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "the letter we wrote to this hackathon");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "press");
    await page.keyboard.press("Space");
    assert.equal(await page.isChecked("#press"), true);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Submit to the Department");
    let posts = 0;
    page.on("request", (r) => { if (r.method() === "POST") posts += 1; });
    await page.dblclick("button[type=submit]");
    await page.waitForSelector(".memos li", { timeout: 30_000 });
    assert.equal(posts, 1);
    const where = page.url();
    await page.reload();
    assert.equal(page.url(), where);
    await page.waitForSelector(".memos li, .verdict");
    await noSideways();
    await page.waitForSelector(".verdict", { timeout: 90_000 });
    assert.match((await page.textContent(".letter"))!, /Asking for the same thing again/);
    await noSideways();

    await page.goBack();
    await page.waitForSelector("#link");
    assert.equal(await page.getAttribute("button[type=submit]", "aria-disabled"), null);
    assert.deepEqual(errors, []);
  });

  test("a very long link does not push the page sideways", async () => {
    await page.goto(s.base);
    await page.fill("#link", `http://fixtures.test/${"a".repeat(1500)}`);
    await page.click("button[type=submit]");
    await page.waitForSelector(".verdict", { timeout: 60_000 });
    await noSideways();
  });

  test("without JavaScript the form and the waiting page still work", async () => {
    const bare = await browser.newContext({ javaScriptEnabled: false });
    const p = await bare.newPage();
    await p.goto(s.base);
    await p.fill("#link", "http://fixtures.test/leftovers-bad");
    await p.click("button[type=submit]");
    await p.waitForSelector(".verdict", { timeout: 60_000 });
    await bare.close();
  });

  test("printing a full letter gives one page", async () => {
    const receipt = (check: "stuck" | "all_clear" | "leftovers", n: number) => ({
      id: `ev_${n}`, check, rule: "todo", step: n, action: `typed something long enough to wrap and pressed "Check this post" number ${n}`,
      page_url: "https://example.org/", seen_text: "A receipt line of the kind a real page gives, long enough to wrap twice on paper. ".repeat(3),
      screenshot: "ev_1.jpg", sha256: "", at: "", after_press: true, input: "a long answer ".repeat(8), asked: "a long question ".repeat(6),
      box: { x: 0.3, y: 0.3, w: 0.3, h: 0.04 },
    });
    const worst = await filedFrom(result("slow", {
      cut_short: true,
      checks: { ...result("slow").checks, stuck: "found", all_clear: "found", leftovers: "found", untestable: "not_tested" },
      notes: { untestable: "I found no main action to try or to be locked out of" },
      evidence: [receipt("stuck", 1), receipt("all_clear", 2), receipt("leftovers", 3), receipt("leftovers", 4), receipt("leftovers", 5)],
    }));
    worst.letter.history = { since: "2026-12-29", lines: ["Not fixed: Asking for the same thing again; Passing nonsense.", "New this time: Leftover template text."] };
    const folder = join(s.dataDir, "letters", worst.id);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "letter.json"), JSON.stringify(worst));
    await writeFile(join(folder, "ev_1.jpg"), await readFile(new URL("../public/example/ev_1.jpg", import.meta.url)));
    const tab = await browser.newPage();
    for (const path of [`/letter/${worst.id}`, "/example"]) {
      await tab.goto(s.base + path, { waitUntil: "networkidle" });
      const pdf = await tab.pdf({ preferCSSPageSize: true, printBackground: true });
      if (process.env.UF_PDF) await writeFile(join(process.env.UF_PDF, `${path === "/example" ? "example" : "worst"}.pdf`), pdf);
      assert.equal(pdf.toString("latin1").match(/\/Type\s*\/Page(?!s)/g)!.length, 1, path);
    }
    await tab.close();
  });
});

test("our test page: two fixed addresses, and one that only a file in the data folder can change", async () => {
  const s = await site();
  const before = await s.get("/test-page");
  assert.match(before.body, /\[recipient name\]/);
  assert.match(before.headers.get("content-security-policy")!, /script-src 'unsafe-inline'/);
  assert.equal((await s.get("/test-page/before")).body, before.body);
  const fixed = (await s.get("/test-page/after")).body;
  assert.doesNotMatch(fixed, /\[recipient name\]/);
  await writeFile(join(s.dataDir, "test-page-fixed"), "");
  assert.equal((await s.get("/test-page")).body, fixed);
  assert.equal((await s.get("/test-page/before")).body, before.body);
  assert.equal((await s.get("/test-page/before.html")).status, 404);
  await s.close();
});
