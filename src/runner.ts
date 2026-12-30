// Takes {url, mode}, opens it in Chromium behind the checking proxy, and returns evidence.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { BrowserContext, Page, Response } from "playwright";
import { checkUrl, Refused } from "./address.ts";
import { launch, newContext } from "./browser.ts";
import type { Size } from "./browser.ts";
import { findLeftovers, looksLikeDocs } from "./checks/leftovers.ts";
import { findTarget, isVerifyAction, judgeAllClear, judgeStuck, NONSENSE, statedRule, validValue } from "./checks/press.ts";
import type { Round, Target, Verdict } from "./checks/press.ts";
import { gateOn, hasWayIn } from "./checks/untestable.ts";
import { blankScreen, BOT_BLOCK, checkHead, checkLinks, checkPhone, checkPictures, linksToTry } from "./checks/visit.ts";
import type { Finding } from "./checks/visit.ts";
import { boxOf, readPage } from "./page-read.ts";
import type { Link, Snapshot } from "./page-read.ts";
import { startProxy } from "./proxy.ts";
import type { CheckingProxy } from "./proxy.ts";
import type { TestHooks } from "./test-allowance.ts";
import { CHECKS, clean, scrub, shownUrl } from "./types.ts";
import type { Check, Kind, Mode, Origin, PageText, RunResult, Step } from "./types.ts";

export const LIMITS = {
  softMs: 60_000,
  hardMs: 90_000,
  gotoMs: 20_000,
  contentMs: 15_000,
  settleMs: 10_000,
  /** Demos play after load: the first page is watched this long, or until it goes quiet. */
  watchMs: 14_000,
  slowMs: 5_000,
  followedLinks: 3,
  /** No new page is followed after this, and each one gets less time than the first. */
  followUntilMs: 30_000,
  followGotoMs: 10_000,
  followContentMs: 5_000,
  /** A first screen still empty now is a reason. */
  blankMs: 10_000,
  linksMs: 16_000,
  /** The extra looks give up here, so the letter stays inside a minute. */
  looksUntilMs: 40_000,
  looksAtLeastMs: 8_000,
  screenshots: 12,
  bytes: 25 * 1024 * 1024,
};

export interface RunOptions {
  url: string;
  mode: Mode;
  size?: Size;
  origin?: Origin;
  /** Folder for this run's screenshots. A sub-folder named after the run is created. */
  outDir: string;
  onStep?: (step: Step) => void;
  /** Given by a caller that needs the run's name before it starts. */
  runId?: string;
  test?: TestHooks;
  limits?: Partial<typeof LIMITS>;
}

class Stop extends Error {
  readonly kind: Kind;
  constructor(kind: Kind, detail: string) {
    super(detail);
    this.kind = kind;
  }
}

/** Whole labels only: "Allow necessary and optional cookies" is not a refusal. */
const REJECT = /^(?:(?:reject|decline|deny|refuse)(?: all)?(?: (?:non-essential|optional))?(?: cookies)?|(?:(?:accept|allow|use) )?(?:only (?:essential|necessary)(?: cookies)?|(?:essential|necessary)(?: cookies)? only)|continue without accepting)$/i;
const NO_FOLLOW = /log ?out|sign ?out|log ?in|sign ?in|sign ?up|register|delete|remove|unsubscribe|buy|checkout|cart|pay|subscribe|download|\.(pdf|zip|exe|dmg|apk|png|jpe?g|gif|webp|svg|ico|mp4|mp3|txt|md|json|xml|csv|ya?ml)$/i;

const response2xx = (response: Response | null) => response !== null && response.status() < 300;

export const isRefusal = (label: string) => REJECT.test(label.trim().replace(/[.!]+$/, ""));

/** A navigation can be announced before its frame exists, and then asking for the frame throws. */
export function isMainNavigation(request: { isNavigationRequest(): boolean; frame(): unknown }, main: unknown): boolean {
  try {
    return request.isNavigationRequest() && request.frame() === main;
  } catch {
    return false;
  }
}

/** What went wrong, in our words. An error's own words can hold addresses and typed values. */
export function errorKind(error: unknown): string {
  const { name, message } = error as Error;
  if (name === "TimeoutError" || /timeout .*exceeded|timed out/i.test(message)) return "timed out";
  if (/net::|ERR_/.test(message)) return "network error";
  if (/detached|not attached|closed|destroyed|navigat/i.test(message)) return "the page changed or closed";
  return "unexpected error";
}

export function isGithubRepo(url: URL): boolean {
  return url.hostname === "github.com" && url.pathname.split("/").filter(Boolean).length === 2;
}

export function demoLinks(links: Link[]): string[] {
  const hosted = /(^|\.)(vercel\.app|netlify\.app|fly\.dev|sprites\.app|github\.io|onrender\.com|pages\.dev)$/i;
  const found = links.filter((l) => {
    let u: URL;
    try {
      u = checkUrl(l.href);
    } catch {
      return false;
    }
    if (/(^|\.)(github\.com|githubusercontent\.com|shields\.io)$/i.test(u.hostname)) return false;
    return hosted.test(u.hostname) || /\b(live demo|demo|try it)\b/i.test(l.text);
  });
  return [...new Set(found.map((l) => shownUrl(l.href)))].slice(0, 3);
}

export function sameSiteLinks(page: Snapshot, pageUrl: string, max: number): string[] {
  const here = new URL(pageUrl);
  const picks: { url: string; rank: number }[] = [];
  const seen = new Set([here.pathname]);
  for (const link of page.links) {
    let u: URL;
    try {
      u = new URL(link.href);
    } catch {
      continue;
    }
    if (u.host !== here.host || u.protocol !== here.protocol) continue;
    if (u.search || seen.has(u.pathname) || /^\/api\//i.test(u.pathname)) continue;
    if (NO_FOLLOW.test(u.pathname) || NO_FOLLOW.test(link.text)) continue;
    seen.add(u.pathname);
    const demo = /demo|try|example|sample/i.test(`${link.text} ${u.pathname}`);
    picks.push({ url: `${u.protocol}//${u.host}${u.pathname}`, rank: demo ? 0 : link.visible ? 1 : 2 });
  }
  return picks.sort((a, b) => a.rank - b.rank).slice(0, max).map((p) => p.url);
}

function isEnglish(page: Snapshot): boolean {
  if (page.lang) return /^en\b/i.test(page.lang);
  const letters = page.lines.join(" ").match(/\p{L}/gu) ?? [];
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  return letters.length === 0 || latin / letters.length > 0.7;
}

/** Looks in the page and then in its frames; open shadow roots are searched anyway. */
async function locate(page: Page, id: string) {
  const selector = `[data-uf="${id}"]`;
  for (const frame of page.frames()) {
    if (await frame.locator(selector).count().catch(() => 0)) return frame.locator(selector);
  }
  return page.locator(selector);
}

/** Runs in the page: tags every box that holds a value, so screenshots can cover it. */
function markFilled(): void {
  const walk = (root: Document | ShadowRoot) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) walk(el.shadowRoot);
      const box = el.matches("textarea,select,input:not([type=button],[type=submit],[type=reset],[type=image],[type=checkbox],[type=radio],[type=range])");
      const filled = box ? (el as HTMLInputElement).value !== "" : el.matches("[contenteditable]:not([contenteditable=false])") && el.textContent !== "";
      el.toggleAttribute("data-uf-filled", filled);
    }
  };
  walk(document);
}

/** The words for the opinion desk, from every reading of the first page. */
function pageText(reads: Snapshot[], screenshot: string): PageText {
  const first = reads[0]!;
  const after = reads[1] ?? first;
  const both = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  // A line must stand unchanged through two readings, so half typed text is never judged.
  const count = new Map<string, number>();
  for (const read of reads) for (const line of new Set(read.outline)) count.set(line, (count.get(line) ?? 0) + 1);
  const needed = reads.length > 2 ? 2 : 1;
  const stable = (line: string) => count.get(line)! >= needed;
  const inAfter = new Set(after.outline);
  const lines = [...after.outline.filter(stable), ...[...count.keys()].filter((l) => !inAfter.has(l) && stable(l))];
  const controls: PageText["controls"] = [
    ...after.buttons.filter((b) => b.visible).map((b) => ({ type: "button" as const, text: b.text })),
    ...after.fields.filter((f) => f.visible).map((f) => ({ type: "box" as const, text: f.label })),
    ...after.links.filter((l) => l.visible).map((l) => ({ type: "link" as const, text: l.text })),
  ].filter((c) => c.text);
  return {
    title: scrub(after.title || first.title),
    lines: lines.map(scrub),
    headings: both(after.headings, first.headings).map(scrub),
    firstScreen: first.firstScreen.map(scrub),
    controls: controls.map((c) => ({ ...c, text: scrub(c.text) })),
    screenshot,
  };
}

const signature = (s: Snapshot) => `${s.lines.join("|")}#${s.fields.length}#${s.buttons.length}#${s.media}`;

function meaningful(s: Snapshot): boolean {
  const text = s.lines.join(" ");
  if (text.length < 80 && /loading|please wait/i.test(text)) return false;
  return text.length >= 30 || s.fields.length + s.buttons.length > 0 || s.bigVisual;
}

interface Loaded {
  page: Page;
  snap: Snapshot;
  inflight: () => number;
  popups: () => number;
}

/** Long enough that a letter's link cannot be guessed. */
export const newRunId = () => randomBytes(12).toString("base64url");

export async function run(options: RunOptions): Promise<RunResult> {
  const limits = { ...LIMITS, ...options.limits };
  limits.hardMs = Math.min(limits.hardMs, LIMITS.hardMs);
  const started = Date.now();
  const result: RunResult = {
    run_id: options.runId ?? newRunId(),
    url: shownUrl(options.url),
    origin: options.origin ?? "visitor",
    mode: options.mode,
    size: options.size ?? "laptop",
    at: new Date(started).toISOString(),
    kind: "page",
    detail: "",
    checks: Object.fromEntries(CHECKS.map((c) => [c, "not_tested"])) as RunResult["checks"],
    notes: {},
    evidence: [],
    steps: [],
    visited: [],
    demo_links: [],
    waited_ms: 0,
    duration_ms: 0,
    cut_short: false,
  };
  const dir = join(options.outDir, result.run_id);

  const step = (action: string) => {
    const s = { n: result.steps.length + 1, action: clean(scrub(action)), at: new Date().toISOString() };
    result.steps.push(s);
    options.onStep?.(s);
    return s;
  };
  const note = (check: Check, why: string) => {
    result.checks[check] = "not_tested";
    result.notes[check] = why;
  };

  let shots = 0;
  async function photo(page: Page, timeout = 10_000): Promise<Buffer | undefined> {
    try {
      // Whatever sits in a filled box is not ours to keep.
      const masked = page.frames();
      for (const frame of masked) await frame.evaluate(markFilled);
      const mask = masked.map((frame) => frame.locator("[data-uf-filled]"));
      return await page.screenshot({ type: "jpeg", quality: 70, timeout, mask, maskColor: "#555555" });
    } catch {
      return undefined;
    }
  }

  async function keep(image: Buffer | undefined, name: string): Promise<{ file: string; sha256: string }> {
    if (!image || shots >= limits.screenshots) return { file: "", sha256: "" };
    shots += 1;
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${name}.jpg`), image);
    return { file: `${name}.jpg`, sha256: createHash("sha256").update(image).digest("hex") };
  }

  async function shoot(page: Page, name: string, find?: string): Promise<{ file: string; sha256: string }> {
    if (shots >= limits.screenshots) return { file: "", sha256: "" };
    if (find) {
      await page.getByText(find.slice(0, 60)).first().scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
    }
    // A receipt is worth waiting for on a slow-drawing page; the first look is not.
    return keep(await photo(page, name === "first" ? 10_000 : 25_000), name);
  }

  /** A finding that arrives with its own proof, taken when it was seen. */
  async function file(f: Finding, pageUrl: string): Promise<void> {
    const at = result.steps.at(-1)!;
    const id = `ev_${result.evidence.length + 1}`;
    const shot = await keep(f.image, id);
    result.checks[f.check] = "found";
    delete result.notes[f.check];
    result.evidence.push({
      id, check: f.check, rule: f.rule, step: at.n, action: at.action, page_url: shownUrl(pageUrl),
      seen_text: scrub(f.seen).slice(0, 300), screenshot: shot.file, sha256: shot.sha256,
      at: new Date().toISOString(), after_press: false,
      ...(f.box && shot.file && { box: f.box }),
      ...(f.size && { size: f.size }),
    });
  }

  async function record(
    page: Page, check: Check, rule: string, seen: string, afterPress = false, extra: { input?: string; asked?: string } = {},
    find = seen,
  ): Promise<void> {
    const at = result.steps.at(-1)!;
    const id = `ev_${result.evidence.length + 1}`;
    const shot = await shoot(page, id, find);
    const box = shot.file ? await boxOf(page, find) : undefined;
    result.checks[check] = "found";
    delete result.notes[check];
    result.evidence.push({
      id, check, rule, step: at.n, action: at.action, page_url: shownUrl(page.url()),
      seen_text: scrub(seen).slice(0, 300), screenshot: shot.file, sha256: shot.sha256,
      at: new Date().toISOString(), after_press: afterPress, ...extra,
      ...(extra.asked && { asked: scrub(extra.asked) }),
      ...(box && { box }),
    });
  }

  let proxy: CheckingProxy | null = null;
  let timedOut = false;
  let close = async () => {};
  let hardStop: NodeJS.Timeout | undefined;
  const late = () => Date.now() - started > limits.softMs;

  try {
    let target: URL;
    try {
      target = checkUrl(options.url);
    } catch (error) {
      throw new Stop("refused", (error as Error).message);
    }
    proxy = await startProxy({ maxBytes: limits.bytes, port: Number(process.env.UF_PROXY_PORT) || 0, test: options.test });
    const browser = await launch(proxy.url);
    close = () => browser.close();
    // The deadline answers by itself: a browser busy drawing can be slow to close or reply.
    const deadline = new Promise<never>((_, reject) => {
      hardStop = setTimeout(() => {
        timedOut = true;
        reject(new Error("time limit"));
        browser.close().catch(() => {});
      }, Math.max(0, limits.hardMs - (Date.now() - started)));
    });
    const work = newContext(browser, result.size).then((context) => review(context, proxy!, target));
    await Promise.race([work, deadline]);
  } catch (error) {
    if (error instanceof Stop) {
      result.kind = error.kind;
      result.detail = error.message;
    } else if (timedOut || proxy?.stats.capped) {
      result.cut_short = true;
    } else {
      result.kind = "crashed";
      result.detail = errorKind(error);
    }
  } finally {
    clearTimeout(hardStop);
    await Promise.race([close().catch(() => {}), sleep(timedOut ? 500 : 5000, undefined, { ref: false })]);
    await proxy?.close().catch(() => {});
  }

  if (timedOut || proxy?.stats.capped) {
    result.cut_short = true;
    result.detail ||= timedOut ? "the run hit its time limit" : "the run hit its download limit";
  }
  for (const check of CHECKS) {
    if (result.checks[check] === "not_tested" && !result.notes[check]) {
      result.notes[check] = result.cut_short ? "the run was cut short" : "I could not get far enough to try it";
    }
  }
  result.detail = scrub(result.detail);
  result.duration_ms = Date.now() - started;
  return result;

  /** Open an address and wait until there is something to read. */
  async function open(context: BrowserContext, proxy: CheckingProxy, url: string, followed = false): Promise<Loaded> {
    const gotoMs = followed ? Math.min(limits.gotoMs, limits.followGotoMs) : limits.gotoMs;
    const contentMs = followed ? Math.min(limits.contentMs, limits.followContentMs) : limits.contentMs;
    const page = await context.newPage();
    let inflight = 0;
    let popups = 0;
    const hosts = new Set<string>();
    page.on("popup", (p) => { popups += 1; p.close().catch(() => {}); });
    page.on("dialog", (d) => { popups += 1; d.dismiss().catch(() => {}); });
    page.on("request", (r) => {
      inflight += 1;
      if (isMainNavigation(r, page.mainFrame())) hosts.add(new URL(r.url()).hostname);
    });
    page.on("requestfinished", () => { inflight -= 1; });
    page.on("requestfailed", () => { inflight -= 1; });
    let status: Response | null = null;
    page.on("response", (r) => {
      if (isMainNavigation(r.request(), page.mainFrame())) status = r;
    });

    const begin = Date.now();
    let failure = "";
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: gotoMs }).catch((e) => {
      failure = String((e as Error).message);
    });
    if (timedOut) throw new Error("time limit");

    const response = status as Response | null;
    const marked = response ? await response.headerValue("x-uf-refused") : null;
    if (marked || (failure && !response)) {
      const refusal = [...proxy.refusals].reverse().find((r) => hosts.has(r.host));
      if (refusal?.kind === "refused") throw new Stop("refused", refusal.reason);
      if (refusal) throw new Stop("dead_link", refusal.reason);
      if (/Timeout/i.test(failure)) throw new Stop("never_loaded", `no answer after ${Math.round(gotoMs / 1000)} seconds`);
      throw new Stop("dead_link", "the page could not be opened");
    }

    const type = response?.headers()["content-type"] ?? "";
    if (response && response.status() < 400 && type && !/html/i.test(type)) {
      throw new Stop("dead_link", "the link is a file, not a web page");
    }

    let snap: Snapshot | null = null;
    let readableAt = 0;
    let last = "";
    let stable = 0;
    let looked = followed || result.checks.blank_start === "found";
    let empty = false;
    while (Date.now() - begin < gotoMs + contentMs && !timedOut) {
      // A navigation in progress can break one read; the next one will do.
      snap = await readPage(page).catch(() => snap);
      const now = snap ? signature(snap) : "";
      stable = now === last ? stable + 1 : 0;
      last = now;
      if (snap && meaningful(snap)) readableAt ||= Date.now();
      if (snap && meaningful(snap) && stable >= 3 && (!snap.busy || Date.now() - begin > contentMs)) break;
      await page.waitForTimeout(300);
      if (!looked && Date.now() - begin >= limits.blankMs) {
        looked = true;
        empty = !failure && response2xx(status) && Boolean(await blankScreen(page, photo));
      }
      if (Date.now() - begin > contentMs && (failure || !readableAt)) break;
    }

    if (empty) await confirmBlank(context, url);

    const code = response?.status() ?? 200;
    const words = snap ? `${snap.title} ${snap.lines.join(" ")}` : "";
    if (code >= 400 || (words.length < 400 && BOT_BLOCK.test(words))) {
      await shoot(page, "first");
      if (BOT_BLOCK.test(words) || code === 401 || code === 403 || code === 429) {
        throw new Stop("bot_block", `the site answered ${code} and asked for proof that I am human or allowed in`);
      }
      throw new Stop("dead_link", `the server answered ${code}`);
    }
    if (!snap || !meaningful(snap)) {
      await shoot(page, "first");
      throw new Stop("never_loaded", `I waited ${Math.round((Date.now() - begin) / 1000)} seconds and nothing readable appeared`);
    }
    if (!followed) result.waited_ms = Math.max(result.waited_ms, (readableAt || Date.now()) - begin);

    if (snap.overlay) {
      const reject = snap.overlay.buttons.find((b) => isRefusal(b.text));
      let gone = false;
      if (reject) {
        await (await locate(page, reject.id)).click({ timeout: 3000 }).catch(() => {});
        // A banner may take a moment to leave.
        for (let i = 0; i < 4 && !gone; i++) {
          await page.waitForTimeout(400);
          snap = await readPage(page);
          gone = !snap.overlay?.buttons.some((b) => b.id === reject.id);
        }
        step(gone ? `closed the cookie banner with "${reject.text}"` : `tried "${reject.text}" on the cookie banner and it stayed`);
      }
      if (!gone && snap.overlay?.covers) {
        await shoot(page, "first");
        throw new Stop("cookie_wall", "a cookie wall covers the page and I could not refuse it");
      }
    }
    return { page, snap, inflight: () => inflight, popups: () => popups };
  }

  /** A second visit, with its own clock. Only two empty screens make a reason. */
  async function confirmBlank(context: BrowserContext, url: string): Promise<void> {
    const page = await context.newPage();
    let turnedAway = false;
    page.on("response", (r) => { turnedAway ||= [401, 403, 429].includes(r.status()); });
    const begin = Date.now();
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: limits.blankMs }).catch(() => null);
    await page.waitForTimeout(Math.max(0, limits.blankMs - (Date.now() - begin)));
    const image = response && response.status() < 300 && !turnedAway && !proxy!.stats.capped ? await blankScreen(page, photo) : undefined;
    if (image) {
      const seconds = Math.round(limits.blankMs / 1000);
      step(`loaded the page a second time and waited ${seconds} seconds`);
      await file({ check: "blank_start", rule: "empty", seen: `nothing to read or press after ${seconds} seconds, on both visits`, image }, url);
    }
    await page.close().catch(() => {});
  }

  async function review(context: BrowserContext, proxy: CheckingProxy, target: URL): Promise<void> {
    step(`opened ${shownUrl(target.href)} on a ${result.size} screen`);
    const home = await open(context, proxy, target.href);
    result.visited.push(shownUrl(home.page.url()));
    if (result.waited_ms > limits.slowMs) result.kind = "slow";
    let firstShot = await shoot(home.page, "first");

    // 3D was on for the first screenshot; from here on it stops drawing.
    await context.addInitScript(() => { (globalThis as unknown as { __ufStill: boolean }).__ufStill = true; });
    let had3d = false;
    for (const frame of home.page.frames()) {
      had3d = (await frame.evaluate(() => {
        const state = globalThis as unknown as { __uf3d?: boolean; __ufStill?: boolean };
        state.__ufStill = true;
        return Boolean(state.__uf3d);
      }).catch(() => false)) || had3d;
    }
    if (had3d) {
      // A page too busy drawing to be photographed gets a second try on its last frame.
      if (!firstShot.file) firstShot = await shoot(home.page, "first");
      step("stopped the 3D drawing after the first screenshot");
    }

    if (isGithubRepo(target)) {
      step("read the README");
      result.kind = "github";
      result.demo_links = demoLinks(home.snap.links);
      for (const check of CHECKS) note(check, "this is a code page, so the app itself was not tried");
      return;
    }

    const english = isEnglish(home.snap);
    if (!english) result.kind = "non_english";

    // Leftovers, on the landing page and then on a few pages of the same site.
    let leftoverPages = 0;
    const known = (match: string) => result.evidence.some((e) => e.check === "leftovers" && e.seen_text.includes(match));
    const leftovers = async (loaded: Loaded) => {
      if (looksLikeDocs(loaded.page.url(), loaded.snap)) return;
      leftoverPages += 1;
      const coded = new Set(loaded.snap.coded);
      for (const hit of findLeftovers(loaded.snap.lines.filter((l) => !coded.has(l)), loaded.snap.title)) {
        if (known(hit.match)) continue;
        await record(loaded.page, "leftovers", hit.rule, hit.seen, false, {}, hit.match);
      }
    };
    const asFirstSeen = home.snap;
    await home.page.mouse.wheel(0, 4000).catch(() => {});
    await home.page.waitForTimeout(300);
    home.snap = await readPage(home.page);
    await home.page.evaluate(() => scrollTo(0, 0));
    step("read and scrolled the first page");
    await leftovers(home);

    const homeUrl = home.page.url();
    const own = () => proxy.stats.capped || timedOut;
    const links = linksToTry(home.snap.links, homeUrl);
    const whyNot = (host: string) => [...proxy.refusals].reverse().find((r) => r.host === host)?.kind;
    const failed = () => null;
    const linking = checkLinks(context, links, whyNot, photo, Date.now() + limits.linksMs).catch(failed);
    /** Whatever is not done in time is "not tested". */
    const within = <T>(work: Promise<T>): Promise<T | null> => Promise.race([
      work.catch(failed),
      sleep(Math.max(limits.looksAtLeastMs, started + limits.looksUntilMs - Date.now()), null, { ref: false }),
    ]);
    const phoneContext = newContext(context.browser()!, "phone").then(async (phone) => {
      // Software 3D in a second tab would starve everything else.
      if (had3d) await phone.addInitScript(() => { (globalThis as unknown as { __ufStill: boolean }).__ufStill = true; });
      return phone;
    });
    const phoning = within(phoneContext.then((phone) => checkPhone(phone, homeUrl, photo)));

    // What appears later counts too, and is photographed while it is still there.
    const shown = new Set([...asFirstSeen.lines, ...home.snap.lines]);
    const reads = [asFirstSeen, home.snap];
    const watching = Date.now();
    let grew = 0;
    for (let quiet = 0; quiet < 3 && Date.now() - watching < limits.watchMs && !late() && !timedOut; ) {
      await home.page.waitForTimeout(1500);
      const now = await readPage(home.page).catch(() => null);
      if (!now) continue;
      reads.push(now);
      const fresh = now.lines.filter((l) => !shown.has(l));
      quiet = fresh.length ? 0 : quiet + 1;
      if (!fresh.length) continue;
      grew += 1;
      fresh.forEach((l) => shown.add(l));
      const coded = new Set(now.coded);
      if (!looksLikeDocs(home.page.url(), now)) {
        for (const hit of findLeftovers(fresh.filter((l) => !coded.has(l)), now.title)) {
          if (!known(hit.match)) await record(home.page, "leftovers", hit.rule, hit.seen, false, {}, hit.match);
        }
      }
    }
    if (grew) step("watched the first page and more text appeared by itself");
    if (english) result.page = pageText(reads, firstShot.file);

    if (result.checks.blank_start !== "found") result.checks.blank_start = "not_found";
    const linked = await within(linking);
    const phoned = await phoning;
    const head = await within(checkHead(context, home.page));
    const pictures = await within(checkPictures(context, home.page, photo));
    phoneContext.then((phone) => phone.close()).catch(() => {});
    if (timedOut) throw new Error("time limit");
    /** Files what was found, or marks the check as passed or not tried. */
    const settle = async (check: Check, tested: boolean, found: Finding[], action: string, why: string) => {
      const mine = found.filter((f) => f.check === check);
      if (mine.length) {
        step(action);
        for (const f of mine) await file(f, homeUrl);
      } else if (tested && !own()) result.checks[check] = "not_found";
      else note(check, why);
    };
    await settle("broken_link", Boolean(linked && linked.tried === links.length), linked?.found ?? [],
      `opened ${linked?.tried ?? 0} of the first page's links, and the failing ones twice`, "I did not get through the links");
    await settle("broken_picture", Boolean(pictures), pictures ?? [],
      "asked again for the pictures that did not load", "I could not check the pictures");
    await settle("phone_layout", Boolean(phoned?.tested), phoned?.found ?? [],
      "opened the page on a 390 px phone screen", "it would not open on a phone screen");
    for (const check of ["default_name", "share_preview"] as const) {
      await settle(check, Boolean(head?.tested), head?.found ?? [], "read the page's title, icon and share tags", "I could not read the page's head");
    }

    const gate = hasWayIn(home.snap) ? null : gateOn(home.snap);
    let wayInElsewhere = false;
    for (const link of sameSiteLinks(home.snap, home.page.url(), limits.followedLinks)) {
      if (Date.now() - started > limits.followUntilMs || timedOut) break;
      step(`followed a link to ${shownUrl(link)}`);
      try {
        const next = await open(context, proxy, link, true);
        result.visited.push(shownUrl(next.page.url()));
        if (new URL(next.page.url()).host === target.host) {
          await leftovers(next);
          if (gate && hasWayIn(next.snap)) wayInElsewhere = true;
        }
        await next.page.close();
      } catch (error) {
        if (timedOut) throw error;
        step(`that page did not open (${error instanceof Stop ? error.message : errorKind(error)}), so I moved on`);
      }
    }
    if (result.checks.leftovers !== "found") {
      if (leftoverPages) result.checks.leftovers = "not_found";
      else note("leftovers", "this looks like documentation or a blog post, where such text belongs");
    }

    if (!english) note("untestable", "the page is not in English");
    else if (gate && !wayInElsewhere) {
      step("looked for a way in without an account or payment");
      await record(home.page, "untestable", "gate_without_demo", gate);
    } else if (!hasWayIn(home.snap) && !gate) {
      note("untestable", "I found no main action to try or to be locked out of");
    } else result.checks.untestable = "not_found";

    if (options.mode === "look") {
      note("stuck", "I only looked, so I did not type or press anything");
      note("all_clear", "I only looked, so I did not type or press anything");
    } else if (!english) {
      note("stuck", "the page is not in English");
      note("all_clear", "the page is not in English");
    } else {
      await home.page.close();
      try {
        await press(context, proxy, target);
      } catch (error) {
        // What was already proven stands; only the unfinished checks are lost.
        if (!(error instanceof Stop)) throw error;
        for (const check of ["stuck", "all_clear"] as const) {
          if (result.checks[check] === "not_tested") note(check, "the page would not open a second time");
        }
      }
    }
  }

  async function press(context: BrowserContext, proxy: CheckingProxy, target: URL): Promise<void> {
    async function attempt(loaded: Loaded, aim: Target, value: string, before: Snapshot): Promise<Round | string> {
      const { page } = loaded;
      // The same checks as the first look, so a twin button or a changed form is never pressed.
      const same = (snap: Snapshot) => {
        const found = findTarget(snap, page.url());
        const matches = typeof found !== "string" && found.field.type === aim.field.type &&
          found.field.label === aim.field.label && found.button.text === aim.button.text;
        return matches ? found : null;
      };
      const now = same(before);
      if (!now) return "the text box or button was not there a second time, or no longer looked safe";
      const path = new URL(page.url()).pathname;
      const popups = loaded.popups();
      const quoted = `"${clean(value, 40)}"`;
      let stage = "typing into the box";
      const started = Date.now();
      try {
        for (const other of now.others) await (await locate(page, other.id)).fill(validValue(other, 1), { timeout: 5000 });
        await (await locate(page, now.field.id)).fill(value, { timeout: 5000 });
        stage = "reading the page after typing";
        const typed = await readPage(page);
        if (typed.fields.find((f) => f.id === now.field.id)?.valid === false) return "the box would not accept what I typed";
        // Typing can change the form, so the exact controls are checked once more.
        const still = same(typed);
        if (still?.field.id !== now.field.id || still.button.id !== now.button.id) {
          return "the form changed while I typed, so I did not press anything";
        }
        stage = "pressing the button";
        await (await locate(page, now.button.id)).click({ timeout: 15_000 });
      } catch (error) {
        step(`tried ${quoted}: failed while ${stage} after ${Date.now() - started} ms (${errorKind(error)})`);
        return "I could not type into the box or press the button";
      }
      step(`typed ${quoted} and pressed "${now.button.text}"`);
      const begin = Date.now();
      let after = before;
      let last = "";
      let stable = 0;
      let settled = false;
      while (Date.now() - begin < limits.settleMs && !timedOut) {
        await page.waitForTimeout(300);
        const read = await readPage(page).catch(() => null);
        if (!read) continue;
        after = read;
        const now = signature(after);
        stable = now === last ? stable + 1 : 0;
        last = now;
        if (stable >= 4 && !after.busy && loaded.inflight() <= 0 && Date.now() - begin > 1500) {
          settled = true;
          break;
        }
      }
      return { before, after, settled, samePath: new URL(page.url()).pathname === path, dialog: loaded.popups() > popups };
    }

    const resultLeftovers = async (loaded: Loaded, round: Round, typed: string) => {
      if (looksLikeDocs(loaded.page.url(), round.after)) return;
      const old = new Set(round.before.lines);
      const fresh = round.after.lines.filter((l) => !old.has(l) && !l.includes(typed.slice(0, 30)));
      const coded = new Set(round.after.coded);
      for (const hit of findLeftovers(fresh.filter((l) => !coded.has(l)), round.after.title)) {
        if (result.evidence.some((e) => e.check === "leftovers" && e.seen_text.includes(hit.match))) continue;
        await record(loaded.page, "leftovers", hit.rule, hit.seen, true, {}, hit.match);
      }
    };

    const apply = async (
      check: "stuck" | "all_clear", verdict: Verdict, page: Page, rule: string, extra: { input?: string; asked?: string } = {},
    ) => {
      if (verdict.status === "found") await record(page, check, rule, verdict.seen!, true, extra);
      else if (verdict.status === "not_found") result.checks[check] = "not_found";
      else note(check, verdict.why!);
    };

    if (late()) {
      note("stuck", "I ran out of time");
      note("all_clear", "I ran out of time");
      return;
    }
    step("opened the page again to try the main action");
    const trial = await open(context, proxy, target.href);
    const aim = findTarget(trial.snap, trial.page.url());
    if (typeof aim === "string") {
      note("stuck", aim);
      note("all_clear", aim);
      return;
    }

    const one = await attempt(trial, aim, validValue(aim.field, 1), trial.snap);
    if (typeof one === "string") note("stuck", one);
    else {
      await resultLeftovers(trial, one, validValue(aim.field, 1));
      const two = await attempt(trial, aim, validValue(aim.field, 2), one.after);
      if (typeof two === "string") {
        // The box going away after a good answer is what working looks like.
        const moved = judgeStuck(aim.field, one, one);
        if (moved.status === "not_found") result.checks.stuck = "not_found";
        else note("stuck", two);
      } else {
        await resultLeftovers(trial, two, validValue(aim.field, 2));
        const verdict = judgeStuck(aim.field, one, two);
        await apply("stuck", verdict, trial.page, "same_prompt_twice");
      }
    }
    await trial.page.close();

    if (!isVerifyAction(aim.button)) return note("all_clear", "the main action does not claim to check or verify anything");
    if (late()) return note("all_clear", "I ran out of time");
    step("opened the page again to try nonsense");
    const fresh = await open(context, proxy, target.href);
    const rule = statedRule(aim.field, fresh.snap);
    if (!rule) return note("all_clear", "the page states no rule that my nonsense would clearly break");
    const round = await attempt(fresh, aim, NONSENSE, fresh.snap);
    if (typeof round === "string") return note("all_clear", round);
    const verdict = judgeAllClear(round);
    await apply("all_clear", verdict, fresh.page, "nonsense_passed", { input: NONSENSE, asked: rule });
  }
}

/** One run at a time, a short line behind it. */
export function createQueue(maxWaiting = 5) {
  let tail: Promise<unknown> = Promise.resolve();
  let size = 0;
  return function enqueue<T>(job: () => Promise<T>): Promise<T> {
    if (size > maxWaiting) return Promise.reject(new Refused("the queue is full, try again shortly"));
    size += 1;
    const next = tail.then(job, job).finally(() => { size -= 1; });
    tail = next.catch(() => {});
    return next;
  };
}
