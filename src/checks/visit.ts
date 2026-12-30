// What a judge meets by only looking: dead links, missing pictures, a page too
// wide for a phone, a bare share preview, a template's name, an empty first screen.
// Every finding is seen twice. Any doubt and nothing is said.
import { setTimeout as sleep } from "node:timers/promises";
import type { BrowserContext, Page, Response } from "playwright";
import { checkUrl } from "../address.ts";
import type { Link } from "../page-read.ts";
import { clean, shownUrl } from "../types.ts";
import type { Box, Check } from "../types.ts";

export interface Finding {
  check: Check;
  rule: string;
  seen: string;
  image?: Buffer;
  box?: Box;
  size?: "phone";
}

/** A screenshot with anything typed covered, or undefined if it could not be taken. */
export type Photo = (page: Page) => Promise<Buffer | undefined>;

export const BOT_BLOCK = /just a moment|verify (that )?you are (a )?human|checking your browser|captcha|unusual traffic|access denied|are you a robot/i;

const CODE_HOST = /^(www\.)?(github|gitlab)\.com$|^bitbucket\.org$|^codeberg\.org$/i;
const DEMO_HOST = /(^|\.)(vercel\.app|netlify\.app|fly\.dev|sprites\.app|github\.io|onrender\.com|pages\.dev|railway\.app|herokuapp\.com|streamlit\.app|replit\.app|lovable\.app|web\.app)$/i;
/** These answer a robot however they like, so their answer proves nothing. */
const MOODY = /(^|\.)(linkedin\.com|x\.com|twitter\.com|instagram\.com|facebook\.com|tiktok\.com|reddit\.com|medium\.com|t\.me|wa\.me|whatsapp\.com|discord\.gg|discord\.com)$/i;
const LEAVE_ALONE = /log-?out|sign-?out|delete|remove|unsubscribe|confirm|verify|\/cdn-cgi\/|\.(zip|exe|dmg|apk|msi|tar|gz|mp4|mov|mp3|pdf)$/i;

export interface Try {
  url: string;
  text: string;
  kind: "demo" | "code" | "same" | "other";
}

const RANK = { demo: 0, code: 1, same: 2, other: 3 };

/** The first page's visible links worth opening: demo and code links first, then our own site. */
export function linksToTry(links: Link[], pageUrl: string, max = 12): Try[] {
  const here = new URL(pageUrl);
  const seen = new Set([`${here.origin}${here.pathname}`]);
  const out: Try[] = [];
  for (const link of links) {
    if (!link.visible) continue;
    let u: URL;
    try {
      u = checkUrl(link.href);
    } catch {
      continue;
    }
    u.hash = "";
    const same = u.host === here.host;
    if (MOODY.test(u.hostname) || LEAVE_ALONE.test(u.pathname) || (same && /^\/api\/|\.(txt|md|json|xml|csv|ya?ml)$/i.test(u.pathname))) continue;
    const key = u.search ? u.href : `${u.origin}${u.pathname}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const demo = /\b(demo|try it|live)\b/i.test(link.text) || (!same && DEMO_HOST.test(u.hostname));
    out.push({ url: u.href, text: clean(link.text, 60), kind: CODE_HOST.test(u.hostname) ? "code" : demo ? "demo" : same ? "same" : "other" });
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind]).slice(0, max);
}

const GONE = (status: number) => status === 404 || status === 410 || (status >= 500 && status < 600);
const ERROR_WORDS = /not found|\b404\b|\b410\b|\b50\d\b|does ?n[o'\u2019]t exist|no longer (exists|available)|NOT_FOUND|server error|application error|bad gateway|unavailable/i;

/** An error status alone is not enough: some sites answer 404 and draw a working page. */
export const isErrorPage = (words: string) => !BOT_BLOCK.test(words) && (words.trim().length < 500 || ERROR_WORDS.test(words.slice(0, 600)));

async function probeTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  page.on("dialog", (d) => { d.dismiss().catch(() => {}); });
  page.on("popup", (p) => { p.close().catch(() => {}); });
  return page;
}

/** The status and the content type, or null if nothing answered at all. */
/** Our own proxy answers for a server it could not reach. That is no answer at all. */
const theirs = (response: Response | null) => (response?.headers()["x-uf-refused"] ? null : response);

async function get(page: Page, url: string, timeout: number): Promise<Response | null | "unclear"> {
  try {
    return theirs(await page.goto(url, { waitUntil: "commit", timeout }));
  } catch (error) {
    // A download or a redirect of the page's own is not a failure to answer.
    return /net::ERR_(TUNNEL|PROXY|CONNECTION|NAME|EMPTY)|Timeout/i.test((error as Error).message) ? null : "unclear";
  }
}

/** Why the proxy could not get there, for the last try at this host. */
export type WhyNot = (host: string) => "refused" | "dns" | "unreachable" | undefined;

export async function checkLinks(context: BrowserContext, links: Try[], whyNot: WhyNot, photo: Photo, until: number): Promise<{ tried: number; found: Finding[] }> {
  const page = await probeTab(context);
  const found: Finding[] = [];
  let tried = 0;
  for (const link of links) {
    const left = until - Date.now();
    if (left < 2000 || found.length >= 3) break;
    const host = new URL(link.url).hostname;
    const first = await get(page, link.url, Math.min(8000, left));
    tried += 1;
    await sleep(150);
    if (first === "unclear" || (first && !GONE(first.status()))) continue;

    // Once more, and this time wait to see what a visitor sees.
    let response: Response | null = null;
    try {
      response = theirs(await page.goto(link.url, { waitUntil: "domcontentloaded", timeout: 8000 }));
    } catch {
      response = null;
    }
    const name = link.text ? `"${link.text}"` : "An unlabelled link";
    const where = clean(shownUrl(link.url), 150);
    if (!response) {
      // A stranger's server that will not talk to us may talk to everyone else.
      const why = whyNot(host);
      if (first !== null || why === "refused" || (why !== "dns" && link.kind !== "same" && link.kind !== "demo")) continue;
      found.push({ check: "broken_link", rule: "no_answer", seen: `${name} goes to ${where} which did not answer, twice` });
      continue;
    }
    const status = response.status();
    if (!GONE(status)) continue;
    await page.waitForTimeout(1500);
    const words = await page.evaluate(() => `${document.title} ${document.body?.innerText ?? ""}`).catch(() => null);
    if (words === null || !isErrorPage(words)) continue;
    found.push({
      check: "broken_link",
      rule: link.kind === "code" && status === 404 ? "repo" : "error_page",
      seen: `${name} goes to ${where} which answered ${status}`,
      image: await photo(page),
    });
  }
  await page.close().catch(() => {});
  return { tried, found };
}

/** Pictures on screen that the browser gave up on, confirmed by asking for the file again. */
export async function checkPictures(context: BrowserContext, page: Page, photo: Photo): Promise<Finding[]> {
  const broken = await page.evaluate(async () => {
    const out: { i: number; src: string; alt: string }[] = [];
    for (const [i, img] of [...document.images].entries()) {
      const src = img.currentSrc || img.src;
      if (!/^https?:/i.test(src) || !img.complete || img.naturalWidth > 0) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 14 || r.height < 14 || !img.checkVisibility({ opacityProperty: true, visibilityProperty: true } as never)) continue;
      // An SVG with no size of its own also reports no width, and still draws.
      if (await img.decode().then(() => true, () => false)) continue;
      out.push({ i, src, alt: img.alt.slice(0, 60) });
    }
    return out.slice(0, 4);
  }).catch(() => []);
  if (!broken.length) return [];

  const tab = await probeTab(context);
  const found: Finding[] = [];
  for (const picture of broken) {
    if (found.length >= 2) break;
    const response = await get(tab, picture.src, 6000);
    if (!response || response === "unclear") continue;
    const status = response.status();
    const type = response.headers()["content-type"] ?? "";
    // 401, 403 and 429 may be meant for robots only.
    const gone = GONE(status) || (status === 200 && /^text\/html/i.test(type));
    if (!gone) continue;
    const img = page.locator("img").nth(picture.i);
    await img.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
    const rect = await img.boundingBox().catch(() => null);
    const view = page.viewportSize()!;
    const alt = picture.alt ? ` (labelled "${clean(picture.alt, 60)}")` : "";
    found.push({
      check: "broken_picture",
      rule: "not_loaded",
      seen: `${clean(shownUrl(picture.src), 150)}${alt} ${status === 200 ? "answered with a web page, not a picture" : `answered ${status}`}`,
      image: await photo(page),
      ...(rect && rect.x >= 0 && rect.y >= 0 && rect.x < view.width && rect.y < view.height && {
        box: { x: rect.x / view.width, y: rect.y / view.height, w: Math.min(rect.width, view.width - rect.x) / view.width, h: Math.min(rect.height, view.height - rect.y) / view.height },
      }),
    });
  }
  await tab.close().catch(() => {});
  await page.evaluate(() => scrollTo(0, 0)).catch(() => {});
  return found;
}

export interface Width {
  screen: number;
  page: number;
  /** The first thing that sticks out, in a few words. */
  culprit: string;
  cut: { text: string; over: number } | null;
}

/** Runs in the page on a phone screen. */
function measureWidth(): Width | null {
  const meta = document.querySelector('meta[name="viewport" i]')?.getAttribute("content") ?? "";
  // Without this a phone shows the desktop page shrunk, which neither scrolls nor cuts.
  if (!/width\s*=\s*device-width/i.test(meta) || !document.body) return null;
  const screen = document.documentElement.clientWidth;
  const clipped = [document.documentElement, document.body].some((e) => /hidden|clip/.test(getComputedStyle(e).overflowX));
  const wide = clipped ? screen : document.documentElement.scrollWidth;
  const shown = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true } as never);
  /** Boxes that scroll or move sideways on purpose. */
  const meant = (el: Element) => {
    for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (/auto|scroll/.test(style.overflowX) || style.animationName !== "none" || style.transform !== "none") return true;
    }
    return false;
  };

  let culprit = "";
  if (wide > screen + 16) {
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.right <= screen + 16 || r.width < 2 || !shown(el)) continue;
      // The innermost box that sticks out is the one to fix.
      if ([...el.children].some((c) => c.getBoundingClientRect().right > screen + 16)) continue;
      const words = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
      culprit = `<${el.tagName.toLowerCase()}>${words ? ` "${words}"` : ""}`;
      break;
    }
  }

  let cut: Width["cut"] = null;
  for (const el of document.querySelectorAll("h1, button, a, [role=button], input[type=submit]")) {
    const heading = el.tagName === "H1";
    if (!shown(el) || meant(el)) continue;
    const box = el.getBoundingClientRect();
    if (box.top >= innerHeight || box.bottom <= 0) continue;
    // A link counts only when it is drawn as a button.
    if (!heading && (box.height < 30 || (el.tagName === "A" && /rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(el).backgroundColor)))) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const r of range.getClientRects()) {
      // Partly on screen: wholly off it is a drawer or a slide waiting its turn.
      const over = Math.max(r.right - screen, -r.left);
      if (over <= 12 || r.left >= screen - 20 || r.right <= 20 || r.width < 8) continue;
      const text = ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (text && (!cut || over > cut.over)) cut = { text, over: Math.round(over) };
    }
  }
  // If the page can be panned the words are not lost, only off to the side.
  return { screen, page: wide, culprit, cut: wide > screen + 16 ? null : cut };
}

export async function checkPhone(context: BrowserContext, url: string, photo: Photo): Promise<{ tested: boolean; found: Finding[] }> {
  const page = await probeTab(context);
  const nothing = { tested: false, found: [] };
  const response = await page.goto(url, { waitUntil: "load", timeout: 10_000 }).catch(() => null);
  if (!response || response.status() >= 400) return nothing;
  await page.waitForTimeout(2000);
  const one = await page.evaluate(measureWidth).catch(() => undefined);
  if (one === undefined) return nothing;
  await page.waitForTimeout(1200);
  const two = await page.evaluate(measureWidth).catch(() => undefined);
  if (two === undefined) return nothing;
  const found: Finding[] = [];
  if (one && two && two.page > two.screen + 16 && Math.abs(one.page - two.page) <= 4) {
    found.push({
      check: "phone_layout", rule: "sideways", size: "phone", image: await photo(page),
      seen: `the page is ${two.page} px wide on a ${two.screen} px phone screen${two.culprit ? `; first past the edge: ${clean(two.culprit, 80)}` : ""}`,
    });
  } else if (one?.cut && two?.cut && one.cut.text === two.cut.text && Math.abs(one.cut.over - two.cut.over) <= 2) {
    found.push({
      check: "phone_layout", rule: "cut_off", size: "phone", image: await photo(page),
      seen: `"${clean(two.cut.text, 60)}" runs ${two.cut.over} px past the edge of a ${two.screen} px phone screen`,
    });
  }
  await page.close().catch(() => {});
  return { tested: true, found };
}

const TEMPLATE_TITLE = /^(vite app|vite \+ (react|vue|svelte|preact|lit|solid)( \+ ts)?|create next app|react app|document|untitled|untitled document|v0 app|create v0 app|lovable app|lovable generated project)$/i;

export const templateTitle = (title: string) => TEMPLATE_TITLE.test(title.trim());

const SHARE_TAG = /<meta[^>]+(property|name)\s*=\s*["']?(og:title|og:image|twitter:title|twitter:image)\b/i;

/** The title and icon a template left behind, and a share preview with nothing of its own. */
export async function checkHead(context: BrowserContext, page: Page): Promise<{ tested: boolean; found: Finding[] }> {
  const read = () => page.evaluate(() => ({
    title: document.title.replace(/\s+/g, " ").trim().slice(0, 100),
    tags: document.querySelectorAll('meta[property="og:title"],meta[property="og:image"],meta[name="og:title"],meta[name="og:image"],meta[name="twitter:title"],meta[name="twitter:image"],meta[property="twitter:title"],meta[property="twitter:image"]').length,
    icon: (document.querySelector('link[rel~="icon" i]') as HTMLLinkElement | null)?.href ?? "",
  }));
  const tab = await probeTab(context);
  // The HTML as sent, which is all that a chat app reads.
  const sent = await tab.goto(page.url(), { waitUntil: "commit", timeout: 8000 }).catch(() => null);
  const html = sent && sent.status() < 400 ? await sent.text().catch(() => null) : null;
  const seen = await read().catch(() => null);
  if (html === null || !seen) {
    await tab.close().catch(() => {});
    return { tested: false, found: [] };
  }
  const found: Finding[] = [];
  if (templateTitle(seen.title)) {
    await page.waitForTimeout(500);
    if ((await read().catch(() => null))?.title === seen.title) {
      found.push({ check: "default_name", rule: "title", seen: seen.title });
    }
  }
  if (/\/vite\.svg$/.test(seen.icon)) {
    const icon = await tab.goto(seen.icon, { waitUntil: "load", timeout: 6000 }).catch(() => null);
    const drawing = icon && icon.status() === 200 ? await icon.text().catch(() => "") : "";
    if (drawing.includes("iconify--logos")) found.push({ check: "default_name", rule: "icon", seen: clean(shownUrl(seen.icon), 150) });
  }
  if (seen.tags === 0 && !SHARE_TAG.test(html)) {
    found.push({ check: "share_preview", rule: "no_tags", seen: `tab title "${clean(seen.title, 60)}"; no og:title and no og:image` });
  }
  await tab.close().catch(() => {});
  return { tested: true, found };
}

/** Runs in the page: nothing to read, nothing to press and nothing drawn but something small. */
function nothingThere(): boolean {
  const body = document.body;
  if (!body) return true;
  if (body.innerText.replace(/loading|please wait|[\s.\u2026%\d]/gi, "").length >= 12) return false;
  const area = innerWidth * innerHeight;
  for (const el of body.querySelectorAll("*")) {
    // What is inside a shadow root I cannot be sure of.
    if (el.shadowRoot) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true } as never)) continue;
    if (el.matches("input,textarea,select,button,a[href]")) return false;
    const share = (r.width * r.height) / area;
    if (share > 0.04 && el.matches("img,svg,canvas,video,iframe,object,embed")) return false;
    if (share > 0.2 && /url\(/.test(getComputedStyle(el).backgroundImage)) return false;
  }
  return true;
}

/** A screen of one colour and a spinner packs very small. Anything bigger is left alone. */
const BLANK_BYTES = 16_000;

/** The screenshot of an empty first screen, or undefined if there is anything on it. */
export async function blankScreen(page: Page, photo: Photo): Promise<Buffer | undefined> {
  if (!await page.evaluate(nothingThere).catch(() => false)) return undefined;
  const image = await photo(page);
  return image && image.length < BLANK_BYTES ? image : undefined;
}
