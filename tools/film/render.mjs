// Turns a take into frames. Every screen is a page the site served, shown with
// its own styles; this file only chooses where the camera looks and when.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const FPS = 30;
const W = 960;
const H = 540;
const repo = fileURLToPath(new URL("../../", import.meta.url));
const TYPES = { css: "text/css", svg: "image/svg+xml", ttf: "font/ttf", jpg: "image/jpeg", png: "image/png", html: "text/html; charset=utf-8" };
const esc = (t) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

// Captions, the camera and the things that move, laid over the served page.
const OVERLAY = `
.film-caption { position: fixed; left: 28px; bottom: 26px; z-index: 50; background: #35235f; color: #f2ebcb;
  font: 400 42px/1.15 "Anton", sans-serif; letter-spacing: .02em; text-transform: uppercase; padding: 10px 18px 6px; box-shadow: 6px 6px 0 #a81c1c; }
.film-tag { position: fixed; right: 20px; top: 18px; z-index: 50; background: #ffe44d; color: #2b2150; font: 700 19px/1.3 "Courier Prime", monospace; padding: 5px 12px; box-shadow: 3px 3px 0 rgba(0,0,0,.35); }
.film-caption:empty, .film-tag:empty { display: none; }
.film-caret { display: inline-block; margin-right: calc(-.55em - 1px); width: .55em; height: 1em; background: #a81c1c; vertical-align: -.12em; margin-left: 1px; }
html { overflow: hidden; height: 100%; }
body { transform-origin: 0 0; min-height: 100%; }
.sheet { min-height: 1200px; }
`;

/** Runs in the page: puts it in the state for one frame. */
function apply(s) {
  const doc = document;
  const body = doc.body;
  body.style.transform = "none";
  for (const el of doc.querySelectorAll("[data-film-width]")) {
    el.style.width = "";
    delete el.dataset.filmWidth;
  }
  for (const el of doc.querySelectorAll("[data-film-off]")) {
    el.style.visibility = "";
    delete el.dataset.filmOff;
  }
  for (const el of doc.querySelectorAll("[data-film-cut]")) {
    el.style.visibility = "";
    delete el.dataset.filmCut;
  }
  const one = (sel) => doc.querySelector(sel);
  const all = (sel) => [...doc.querySelectorAll(sel)];

  if (s.type) {
    const el = one(s.type.sel);
    el.dataset.full ??= el.textContent;
    el.textContent = el.dataset.full.slice(0, s.type.n);
    const caret = doc.createElement("span");
    caret.className = "film-caret";
    // The words still to come hold their place, so the line never moves as it is typed.
    const rest = doc.createElement("span");
    rest.style.visibility = "hidden";
    rest.textContent = el.dataset.full.slice(s.type.n);
    el.append(caret, rest);
  }
  // The whole width of our test page's screenshot, so no line in it is cut.
  if (s.view) for (const svg of all("figure svg[role=img]")) svg.setAttribute("viewBox", s.view);
  if (s.value !== undefined) {
    const box = one("#link");
    // Small enough that the whole address shows.
    box.style.fontSize = "";
    box.value = s.whole;
    for (let px = 19; box.scrollWidth > box.clientWidth && px > 10; px--) box.style.fontSize = `${px}px`;
    box.value = s.value;
  }
  if (s.checked !== undefined) one("#press").checked = s.checked;
  if (s.pressed !== undefined) {
    const b = all("button").find((x) => x.textContent.includes(s.pressed.text));
    b.style.transform = s.pressed.down ? "translate(4px, 4px)" : "none";
    b.style.boxShadow = s.pressed.down ? "0 0 0 #a81c1c" : "";
  }
  if (s.memos) {
    const list = one(".memos");
    let left = s.memos.chars;
    list.textContent = "";
    for (const step of s.memos.steps) {
      if (left <= 0) break;
      const li = doc.createElement("li");
      li.innerHTML = "<time></time> <code></code>";
      li.firstChild.textContent = `${step.seconds.toFixed(1)} s`;
      li.lastChild.textContent = step.text.slice(0, left);
      left -= step.text.length;
      list.append(li);
    }
  }
  for (const a of doc.getAnimations()) {
    a.pause();
    a.currentTime = s.stampMs ?? 100000;
  }
  if (s.hide) for (const el of all(s.hide)) {
    el.style.visibility = "hidden";
    el.dataset.filmOff = "yes";
  }

  if (s.cam) {
    const c = s.cam;
    let el = one(c.sel);
    if (c.text) el = all(c.sel).find((x) => x.textContent.includes(c.text)) ?? el;
    if (!el) throw new Error(`nothing matches ${c.sel}`);
    // A narrower line box, so a close shot holds whole words.
    if (c.width) {
      el.style.width = `${c.width}px`;
      el.dataset.filmWidth = "yes";
    }
    if (c.narrow) {
      const around = one(c.narrow.sel);
      around.style.width = `${c.narrow.width}px`;
      around.dataset.filmWidth = "yes";
    }
    let r = el.getBoundingClientRect();
    let fx = r.left + r.width * (c.ax ?? 0.5);
    let fy = r.top + r.height * (c.ay ?? 0.5);
    // Never so close that the thing being read is cut at the sides.
    const z = Math.min(c.z, (0.94 * innerWidth) / r.width, c.tall ? (c.tall * innerHeight) / r.height : Infinity);
    body.style.transform = `translate(${innerWidth * (c.sx ?? 0.5)}px, ${innerHeight * (c.sy ?? 0.5)}px) rotate(${c.rot ?? 0}deg) scale(${z}) translate(${-fx}px, ${-fy}px)`;
  }
  one(".film-caption").textContent = s.caption ?? "";
  one(".film-tag").textContent = s.tag ?? "";

  // Nothing is shown in part. A block with any word, or a picture, cut by the edge of
  // the frame or under a label is not shown at all.
  const labels = all(".film-caption, .film-tag").map((el) => el.getBoundingClientRect()).filter((r) => r.width);
  const seen = (r) => r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
  const clear = (r) => r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -2 && r.bottom <= innerHeight + 2 &&
    !labels.some((l) => r.left < l.right && r.right > l.left && r.top < l.bottom && r.bottom > l.top);
  const blocks = new Map();
  const texts = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const el = node.parentElement;
    const block = el.closest(".consent, blockquote, li") ?? el.closest("p, h1, h2, figcaption, a, code, label, button, div") ?? el;
    const state = blocks.get(block) ?? { seen: false, unclear: false };
    for (const word of node.data.matchAll(/\S+/g)) {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      for (const r of range.getClientRects()) {
        state.seen ||= seen(r);
        state.unclear ||= !clear(r);
      }
    }
    blocks.set(block, state);
  }
  const bad = new Set([...blocks].filter(([, b]) => b.seen && b.unclear).map(([el]) => el));
  for (const el of all("figure, input[type=text]")) {
    const r = el.getBoundingClientRect();
    if (seen(r) && !clear(r)) bad.add(el);
  }
  const hidden = [];
  for (const el of bad) {
    el.style.visibility = "hidden";
    el.dataset.filmCut = "yes";
    hidden.push(el.textContent.trim().replace(/\s+/g, " ").slice(0, 60));
  }
  return hidden;
}

async function codeCard(item) {
  const lines = (await readFile(join(repo, item.file), "utf8")).split(/\r?\n/);
  const at = lines.findIndex((l) => l.includes(item.find));
  if (at === -1) throw new Error(`${item.find} is not in ${item.file}`);
  const shown = lines.slice(at, at + item.lines);
  const indent = Math.min(...shown.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return `<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body style="padding:0"><main class="sheet" style="min-height:600px">
<h1 style="font-size:2.9rem;margin:52px 0 14px">${esc(item.say)}</h1>
<p class="stamped-note">${esc(item.file)}</p>
<div class="memos" style="min-height:0">${shown.map((l) => `<code style="display:block;white-space:pre-wrap;font-size:23px;line-height:1.4">${esc(l.slice(indent)) || "&nbsp;"}</code>`).join("")}</div>
</main></body></html>`;
}

function endCard(words) {
  return `<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><main class="sheet" style="text-align:center">
<p class="form-no" style="margin-top:110px;font-size:1.1rem">Form U-1</p>
<p><span class="name" style="font-size:6rem">${esc(words.name)}</span></p>
<p class="dear" style="justify-content:center;margin-top:44px"><span style="display:inline-block;width:520px;min-height:1.7em;border-bottom:3px solid #35235f;background:linear-gradient(#ffe44d,#ffe44d) 0 100%/100% 42% no-repeat;font-weight:700">${esc(words.address)}</span></p>
</main></body></html>`;
}

/** The timeline: each shot says which page it uses and what it looks like at time u. */
export function timeline(meta, words) {
  const cap = words.captions;
  const shots = [];
  const sounds = [];
  let t = 0;
  const shot = (name, scene, seconds, state, more = {}) => {
    shots.push({ name, scene, from: t, to: t + seconds, state });
    sounds.push({ t, kind: more.sound ?? "cut" });
    t += seconds;
  };
  const typing = (start, chars, rate, every = 2) => {
    for (let i = 0; i < chars; i += every) sounds.push({ t: start + i / rate, kind: "key" });
  };
  const stampAt = (delay) => sounds.push({ t: t + delay + 0.32, kind: "stamp" });
  const landing = (u, delay) => Math.max(0, (u - delay) * 1000);
  const hidden = { stampMs: 0 };

  // 1. The hackathon letter, with its own first line and stamp.
  const OPEN = ".letter p.opening";
  const openingLine = "Regrettably, we are still arguing about this one.";
  typing(t + 0.1, openingLine.length, 26);
  shot("open-close", "hackathon", 2.3, (u) => ({
    ...hidden, type: { sel: OPEN, n: Math.floor((u - 0.1) * 26) }, cam: { sel: OPEN, z: 2.6, width: 340 },
  }));
  stampAt(0.5);
  shot("open-back", "hackathon", 2.7, (u) => ({
    stampMs: landing(u, 0.5), cam: { sel: ".verdict", z: 1.32, sy: 0.6 }, caption: cap.hackathon,
  }));

  // 2. The circled line, the opinion and the clerk's remark.
  shot("circled", "hackathon", 2.6, () => ({ cam: { sel: ".circled", z: 1.85, narrow: { sel: ".reason", width: 470 }, sy: 0.44, rot: -2 }, caption: cap.points }));
  shot("opinion", "hackathon", 2.4, () => ({ cam: { sel: ".reason p:not(.whose):not(.where)", z: 2, width: 430 } }));
  shot("remark", "hackathon", 3, () => ({ cam: { sel: ".remark", z: 2.1, width: 400, rot: 1.2 } }), { sound: "paper" });

  // 3. Des's note.
  shot("note-lost", "home", 3, () => ({ cam: { sel: ".sticky", z: 2.6, tall: 0.92 } }), { sound: "paper" });
  shot("note-built", "home", 3, () => ({ cam: { sel: ".sticky", z: 2.1, tall: 0.78, sy: 0.43, rot: -5 }, caption: cap.note }));

  // 4. One real run on our own test page.
  shot("fixture", "fixture-before", 2.2, () => ({ caption: cap.ours }), { sound: "paper" });
  const link = meta.link;
  typing(t + 0.15, link.length, 22);
  shot("paste", "home", 2.1, (u) => ({
    whole: link, value: link.slice(0, Math.max(0, Math.floor((u - 0.15) * 22))), checked: false, cam: { sel: ".dear", z: 1.75, sy: 0.45 },
  }));
  sounds.push({ t: t + 0.5, kind: "press" }, { t: t + 1.45, kind: "press" });
  shot("press", "home", 2.1, (u) => ({
    whole: link, value: link, checked: u >= 0.5, pressed: { text: "Submit", down: u >= 1.45 },
    cam: u < 1 ? { sel: ".consent", z: 2, width: 440, sy: 0.3 } : { sel: ".send button", z: 2.1 },
    caption: cap.press,
  }));

  const memo = (which, from, seconds) => {
    const steps = meta[which].steps.map((s) => ({ seconds: s.seconds, text: s.text }));
    const total = steps.reduce((n, s) => n + s.text.length, 0);
    return { steps, total, rate: total / seconds, from };
  };
  const first = memo("before", t, 4.6);
  typing(t, first.total, first.rate, Math.ceil(first.rate / 14));
  shot("memo-wide", "before-waiting", 2.6, (u) => ({
    memos: { steps: first.steps, chars: Math.floor(u * first.rate) }, cam: { sel: ".memos", z: 1.4, ay: 0.3, sy: 0.4 }, tag: "sped up",
  }), { sound: "paper" });
  shot("memo-close", "before-waiting", 2.4, (u) => ({
    memos: { steps: first.steps, chars: Math.floor((u + 2.6) * first.rate) }, cam: { sel: ".memos", z: 2, width: 440, ay: 1, sy: 0.8 }, tag: "sped up",
  }));

  stampAt(0.35);
  shot("stamp", "before", 2.4, (u) => ({ stampMs: landing(u, 0.35), cam: { sel: ".verdict", z: 1.34, sy: 0.62 } }), { sound: "paper" });
  shot("unfortunately", "before", 2, () => ({ cam: { sel: OPEN, z: 2.3, width: 380, sy: 0.82 } }));
  const leftovers = "article.is-proven:has(figure):has(h2)";
  const whole = "279 0 808 500";
  shot("proven-head", "before", 2, () => ({ view: whole, cam: { sel: leftovers, text: "Leftover", z: 1.32, ay: 0, sy: 0.24 }, caption: cap.proven }));
  shot("proven-shot", "before", 3, () => ({ view: whole, cam: { sel: "article.is-proven figure", text: "step 2", z: 1.32, tall: 0.88, rot: -1.5 } }), { sound: "paper" });
  if (meta.arguable) shot("arguable", "before", 3.4, () => ({ cam: { sel: "article.is-arguable", z: 1.35, ay: 0.3, sy: 0.4 }, caption: cap.arguable }));

  // 5. Fixed, looked at again. No caption: the pages say it.
  shot("old-page", "fixture-before", 1.5, () => ({}), { sound: "paper" });
  shot("new-page", "fixture-after", 2.2, () => ({}));
  sounds.push({ t: t + 0.7, kind: "press" });
  shot("again", "before", 1.8, (u) => ({ pressed: { text: "I fixed it", down: u >= 0.7 }, cam: { sel: ".actions button", z: 2.2 } }), { sound: "paper" });
  const second = memo("after", t, 2.3);
  typing(t, second.total, second.rate, Math.ceil(second.rate / 14));
  shot("memo-again", "after-waiting", 2.4, (u) => ({
    memos: { steps: second.steps, chars: Math.floor(u * second.rate) }, cam: { sel: ".memos", z: 1.7, width: 520, ay: 0.7, sy: 0.6 }, tag: "sped up",
  }));
  // The quiet beat: the new letter, nothing on it yet, and no sound.
  stampAt(1.7);
  shot("new-letter", "after", 3.4, (u) => ({ stampMs: landing(u, 1.7), hide: ".untested", cam: { sel: ".verdict", z: 1.34, sy: 0.62 } }), { sound: "none" });
  shot("new-opening", "after", 2.2, () => ({ cam: { sel: OPEN, z: 2.1, width: 400, rot: -1.5, sy: 0.82 } }));
  shot("since", "after", 2.8, () => ({ cam: { sel: ".history", z: 1.8, width: 500, sy: 0.45 } }), { sound: "paper" });

  // 6. How it is built.
  words.how.forEach((_, i) => {
    shot(`how-${i + 1}`, `how-${i}`, 2.5, () => ({ tag: words.howLabel }), { sound: "paper" });
  });

  // 7. The cabinet, then the name and the empty address.
  sounds.push({ t: t + 0.05, kind: "drawer" });
  shot("cabinet", "cabinet", 2.4, () => ({ cam: { sel: ".cabinet", z: 1, ay: 0, sy: 0.05 }, caption: cap.cabinet }), { sound: "none" });
  shot("files", "cabinet", 2, () => ({ cam: { sel: ".files", z: 1.9, width: 470, ay: 0.3, sy: 0.45, rot: 1.5 } }));
  shot("end", "end", 3.6, () => ({ cam: { sel: ".name", z: 1.1, sy: 0.42 } }), { sound: "none" });

  return { shots, sounds, seconds: t };
}

export async function scenes(take, meta, words) {
  const context = await (await chromium.launch()).newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, bypassCSP: true });
  const made = new Map();
  await context.route("http://film.local/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    const body = made.get(path) ?? (await readFile(join(take, "site", path)).catch(() => null));
    if (body === null) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[path.split(".").pop()] ?? "text/plain", body });
  });
  for (const [i, item] of words.how.entries()) made.set(`/how-${i}.html`, await codeCard(item));
  made.set("/end.html", endCard(words));
  for (const name of ["fixture-before", "fixture-after"]) {
    made.set(`/${name}-view.html`, `<!doctype html><body style="margin:0;background:#56665c"><img src="/${name}.png" style="width:${W}px;display:block">`);
  }

  const open = new Map();
  const scene = async (name) => {
    if (open.has(name)) return open.get(name);
    const page = await context.newPage();
    const file = name.startsWith("fixture-") ? `${name}-view` : name;
    await page.goto(`http://film.local/${file}.html`, { waitUntil: "load" });
    await page.addStyleTag({ content: OVERLAY });
    await page.evaluate(async () => {
      for (const cls of ["film-caption", "film-tag"]) {
        const div = document.createElement("div");
        div.className = cls;
        document.documentElement.append(div);
      }
      await Promise.all([...document.fonts].map((f) => f.load()));
    });
    open.set(name, page);
    return page;
  };
  return { scene, close: () => context.browser().close() };
}

/** Writes video.mp4 without sound. Returns the timeline, for the sound. */
export async function render({ take, meta, words, out }) {
  const line = timeline(meta, words);
  const set = await scenes(take, meta, words);
  const ffmpeg = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-",
    "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", out], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((resolve, reject) => ffmpeg.on("close", (code) => (code ? reject(new Error(`ffmpeg ${code}`)) : resolve())));
  let last = "";
  let frame;
  const total = Math.round(line.seconds * FPS);
  try {
    for (let f = 0; f < total; f++) {
      const t = f / FPS;
      const s = line.shots.findLast((x) => x.from <= t + 1e-6);
      const state = s.state(t - s.from);
      const key = JSON.stringify([s.scene, state]);
      if (key !== last) {
        const page = await set.scene(s.scene);
        const hidden = await page.evaluate(apply, state).catch((error) => {
          throw new Error(`shot ${s.name}: ${error.message}`);
        });
        s.hidden ??= new Set();
        for (const words of hidden) s.hidden.add(words);
        frame = await page.screenshot({ type: "jpeg", quality: 95 });
        last = key;
      }
      if (!ffmpeg.stdin.write(frame)) await new Promise((r) => ffmpeg.stdin.once("drain", r));
    }
    ffmpeg.stdin.end();
    await done;
  } finally {
    await set.close();
  }
  return line;
}
