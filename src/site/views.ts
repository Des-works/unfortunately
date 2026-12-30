// Every page is the Department's letterhead. All text from a stranger's page is escaped.
import { CLERK } from "../letter.ts";
import type { Reason, Receipt } from "../letter.ts";
import type { Filed } from "../store.ts";
import type { Box, Kind } from "../types.ts";
import type { Job } from "./jobs.ts";

export const esc = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const CLIP = `<svg class="clip" viewBox="0 0 28 74" aria-hidden="true"><path d="M9 20v36a6 6 0 0 0 12 0V14a9 9 0 0 0-18 0v44a12 12 0 0 0 23 3V20"/></svg>`;
const SIGNATURE = `<svg class="signature" viewBox="0 0 220 56" aria-hidden="true"><path d="M8 42c10-28 20-38 22-28s-8 36-10 30 14-30 26-26-6 20-2 22 14-20 20-18-4 18 4 16 10-14 16-12 0 14 8 12 12-24 18-28-8 34-2 32 16-18 22-16 2 10 10 10 16-8 22-14M40 50c46-8 104-10 168-6"/></svg>`;
const QUESTION = `<svg class="query" viewBox="0 0 40 62" aria-hidden="true"><path d="M8 17C9 6 22 2 30 8s5 16-4 21c-7 4-8 9-7 17M19 55l1.5 2"/></svg>`;
const LASSO = `<svg class="lasso" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M14 12C36 2 82 3 94 22c10 18 6 56-12 68-20 12-60 9-73-5C-4 70-1 34 13 17c8-9 26-13 46-12"/></svg>`;

function page(origin: string, title: string, body: string, opts: { className?: string; script?: boolean; head?: string } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="Paste your project's link. A clerk tries it like a tired judge and writes your rejection letter before the judges do.">
<meta property="og:title" content="Unfortunately (Form U-1): the Department of Regret">
<meta property="og:description" content="The agent that writes your rejection letter before the judges do.">
<meta property="og:type" content="website">
<meta property="og:image" content="${esc(origin)}/share.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/art/seal.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/CourierPrime-Regular.ttf" as="font" type="font/ttf" crossorigin>
<link rel="preload" href="/fonts/Anton-Regular.ttf" as="font" type="font/ttf" crossorigin>
<link rel="stylesheet" href="/style.css">
${opts.head ?? ""}${opts.script === false ? "" : `<script src="/app.js" defer></script>`}
</head>
<body class="${opts.className ?? ""}">
<a class="skip" href="#main">Skip to the letter</a>
<main id="main" class="sheet">
<header class="letterhead">
<img class="staple" src="/art/tinsel.svg" alt="" width="180" height="66">
<img class="hole one" src="/art/hole.svg" alt="" width="22" height="22">
<img class="hole two" src="/art/hole.svg" alt="" width="22" height="22">
<a class="masthead" href="/"><span class="name">The Department of Regret</span></a>
<p class="office">Office of Advance Rejections</p>
<p class="form-no">Form U-1: Unfortunately</p>
<p class="what">The agent that writes your rejection letter before the judges do.</p>
</header>
${body}
<img class="ring-stain" src="/art/coffee.svg" alt="" width="150" height="150">
</main>
</body>
</html>`;
}

const nav = `<nav class="drawers" aria-label="Other papers">
<a href="/">Submit a link</a>
<a href="/example">Example letter</a>
<a href="/hackathon">Our hackathon letter</a>
<a href="/cabinet">Filing cabinet</a>
</nav>`;

export function homePage(origin: string, form: { error?: string; value?: string; press?: boolean; closed?: string | null } = {}): string {
  return page(origin, "Unfortunately (Form U-1): your rejection letter, before the judges write it", `
<div class="desk">
${form.closed ? `<p class="wrong" role="status">Visitor links are closed for now: ${esc(form.closed)}. The saved letters can still be read.</p>` : ""}
<form class="submission" method="post" action="/review" novalidate>
<p class="dear"><label for="link">Dear</label>
<span class="blank"><input id="link" name="link" type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" maxlength="2100"
 placeholder="paste your link here" value="${esc(form.value ?? "")}"${form.error ? ` aria-invalid="true" aria-describedby="wrong"` : " autofocus"}></span><span class="comma">,</span></p>
<p class="hint">Your project's public link goes in the blank.</p>
${form.error ? `<p class="wrong" id="wrong" role="alert">${esc(form.error)}</p>` : ""}
<p>We would like to reject you before the judges do. A clerk opens your project in a real browser, tries it the way a tired judge would, and writes you the rejection letter while you can still fix things.</p>
<p>Each reason is marked <b class="tag proven">Proven</b>, with a receipt, or <b class="tag arguable">Arguable</b>, which is the clerk's opinion. If we cannot prove a thing, we say so.</p>
<p class="samples">Read one first: <a href="/example">the example on our own test page</a>, or <a href="/hackathon">the letter we wrote to this hackathon</a>.</p>
<div class="consent">
<input id="press" name="press" type="checkbox"${form.press ? " checked" : ""} aria-describedby="press-what">
<label for="press">This is my project, you may press the buttons</label>
<p id="press-what">Off, I only read, scroll and follow links. On, I also type test text and press the main button, never for passwords, payments, sending or deleting.</p>
</div>
<p class="send"><button type="submit">Submit to the Department</button></p>
</form>
<p class="signoff">We expect to regret it.</p>
<aside class="sticky">
<p>I lost two contests this month. Both times I found out what was wrong when it was too late. So I built an agent that rejects me first.</p>
<p class="from">Des</p>
</aside>
</div>
${nav}`, { className: "home" });
}

/** Where the words are, cut close enough to read on a phone. */
function photo(receipt: Receipt, size: "phone" | "laptop", src: string): string {
  const [W, H] = size === "phone" ? [390, 844] : [1366, 768];
  const box: Box | undefined = receipt.box;
  let view = [0, 0, W, H];
  let ring = "";
  if (box) {
    const [x, y, w, h] = [box.x * W, box.y * H, box.w * W, box.h * H];
    const cw = Math.min(W, Math.max(w * 1.35, size === "phone" ? 390 : 460));
    const ch = Math.min(H, Math.max(cw * 0.56, h * 2.4));
    const left = Math.min(W - cw, Math.max(0, x + w / 2 - cw / 2));
    const top = Math.min(H - ch, Math.max(0, y + h / 2 - ch / 2));
    view = [left, top, cw, ch];
    const [cx, cy, rx, ry] = [x + w / 2, y + h / 2, w / 2 + 14, h / 2 + 12];
    const n = (v: number) => v.toFixed(1);
    ring = `<path class="ring" d="M${n(cx - rx)} ${n(cy + 3)}C${n(cx - rx - 4)} ${n(cy - ry * 1.3)} ${n(cx + rx + 6)} ${n(cy - ry * 1.5)} ${n(cx + rx)} ${n(cy)}S${n(cx - rx * 0.7)} ${n(cy + ry * 1.5)} ${n(cx - rx - 6)} ${n(cy - 4)}"/>`;
  }
  const label = box ? "Screenshot with the words ringed in red pencil" : "Screenshot taken at that step";
  return `<figure class="photo">${CLIP}
<a href="${esc(src)}"><svg viewBox="${view.map((v) => v.toFixed(1)).join(" ")}" role="img" aria-label="${label}"><image href="${esc(src)}" width="${W}" height="${H}"/>${ring}</svg></a>
<figcaption>Exhibit, step ${receipt.step}. Open for the whole screen.</figcaption>
</figure>`;
}

// Words lifted from a stranger's page go in <code>, so that nobody reading this
// page, our own checks included, takes their leftovers for ours.
function proven(reason: Reason, size: "phone" | "laptop", shots: string): string {
  const receipts = reason.receipts.map((receipt, i) => {
    const [fact, ...rest] = receipt.lines.map((line) => line.label
      ? `<p class="typed${line.label === "Receipt" ? " seen" : ""}"><span>${esc(line.label)}</span> <code>${esc(line.text)}</code></p>`
      : `<p>${esc(line.text)}</p>`);
    const shot = receipt.screenshot && i < 2 ? photo(receipt, receipt.size ?? size, `${shots}/${receipt.screenshot}`) : "";
    return `<div class="receipt${i ? " extra" : ""}">${fact}
${shot}
${rest.join("\n")}
<p class="step">Step ${receipt.step}: <code>${esc(receipt.action)}</code>${receipt.screenshot ? "" : " (no screenshot)"}</p>
</div>`;
  }).join("\n");
  return `<article class="reason is-proven">
<h2><span class="count">Reason ${reason.n}</span> <b class="tag proven">Proven</b> <span class="title">${esc(reason.title)}</span></h2>
<p class="setup">${esc(reason.body[0]!)}</p>
${receipts}
${reason.receipts.length > 1 ? `<p class="more">${reason.receipts.length - 1} more receipt${reason.receipts.length > 2 ? "s" : ""} for this reason on the web copy.</p>` : ""}
<p class="appeal"><strong>To appeal:</strong> ${esc(reason.fix)}</p>
</article>`;
}

function arguable(reason: Reason): string {
  const circled = reason.quote
    ? `<p class="where">On the page:</p><blockquote class="circled">${LASSO}<code>${esc(reason.quote)}</code>${QUESTION}</blockquote>`
    : reason.step
      ? `<p class="where">Step ${reason.step.n}:</p><blockquote class="circled">${LASSO}<code>${esc(reason.step.action)}</code>${QUESTION}</blockquote>`
      : "";
  return `<article class="reason is-arguable">
<h2><span class="count">Reason ${reason.n}</span> <b class="tag arguable">Arguable</b> <span class="title">${esc(reason.title)}</span></h2>
<p class="whose">The clerk's opinion, not a fact.</p>
<p>${esc(reason.body[0]!)}</p>
${circled}
<p class="appeal"><strong>To appeal:</strong> ${esc(reason.fix)}</p>
${reason.wording ? `<p class="wording"><strong>Try:</strong> ${esc(reason.wording)}</p>` : ""}
</article>`;
}

const STAMPS = {
  declined: "Unfortunately",
  minor: "Small regrets",
  arguing: "Still arguing",
  no_grounds: "No reason proven",
  not_assessed: "Not assessed",
};

/** The awkward cases: what happened, and what the reader can do about it. */
export const AWKWARD: Partial<Record<Kind | "cut_short", { subject: string; next: string }>> = {
  refused: { subject: "An address I may not open", next: "Send the public address of your project, one that starts with https:// and opens for a stranger." },
  dead_link: { subject: "Nobody home", next: "Open the link in a private window. If you get an error there too, fix that first." },
  bot_block: { subject: "Stopped at the door", next: "A judge's tools may meet the same door. If you can, offer a demo address without the challenge, then send that." },
  never_loaded: { subject: "Still waiting", next: "Try the link on a phone using mobile data. If you are left waiting there too, start with that." },
  cookie_wall: { subject: "The cookie wall", next: "Give the banner a reject or essential only button, then send the link again." },
  crashed: { subject: "Our own equipment", next: "Send it again. This one is on us." },
  closed: { subject: "Not open for visitors", next: "Try again later, or read one of the saved letters." },
  github: { subject: "A folder of code, not an app", next: "Send me the address where the app itself runs." },
  non_english: { subject: "A language the clerk cannot file", next: "If your judges read English, put an English version or summary on the first screen." },
  slow: { subject: "It took its time", next: "Make something readable appear sooner, even a headline, before the heavy parts arrive." },
  cut_short: { subject: "We ran out of time", next: "Send it again. If it happens twice, your page may be heavy enough to tire a judge as well." },
};

const longDate = (at: string) =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function letterPage(origin: string, filed: Filed, where: { place: "private" | "cabinet" | "example" | "hackathon"; shots: string }): string {
  const { letter } = filed;
  const awkward = AWKWARD[filed.kind] ?? (filed.cut_short ? AWKWARD.cut_short : undefined);
  const demos = filed.kind === "github" ? filed.demo_links.map((link) => `
<form method="post" action="/review" class="demo"><input type="hidden" name="link" value="${esc(link)}"><button type="submit">Review <span>${esc(link)}</span></button></form>`).join("") : "";
  // Only links are printed in this sentence, and they become buttons below.
  const opening = letter.opening.filter((line) => !(demos && line.startsWith("The README points")));
  const note = where.place === "example"
    ? `<p class="stamped-note">Example, made on our own test page</p>`
    : where.place === "cabinet"
      ? `<p class="stamped-note">A letter the Department wrote about its own project</p>`
      : where.place === "hackathon"
        ? `<p class="stamped-note">The letter we wrote to this hackathon</p>
<p class="hint">We entered it and we like it. The page was read on ${longDate(filed.at)}. This is the fairest of five fresh runs, and we checked what it says against the page ourselves.</p>`
        : "";
  const after = where.place === "private" ? `
<div class="actions">
<p>Keep this address. The letter is not listed anywhere, and anyone who has the address can read it.</p>
${filed.kind === "refused" ? "" : `<form method="post" action="/review"><input type="hidden" name="link" value="${esc(filed.url)}"><input type="hidden" name="again" value="${filed.id}">${filed.mode === "press" ? `<input type="hidden" name="press" value="on">` : ""}<button type="submit">I fixed it, look again</button></form>`}
<button type="button" class="print" hidden>Print or save</button>
</div>` : `<div class="actions"><button type="button" class="print" hidden>Print or save</button></div>`;

  return page(origin, `${STAMPS[letter.outcome]}: a letter from the Department of Regret (Form U-1: Unfortunately)`, `
<div class="letter${letter.reasons.length ? "" : " bare"}">
${note}
<p class="re"><span>Re:</span> <code>${esc(filed.url)}</code></p>
<p class="looked">Looked at: ${esc(filed.looked)}</p>
${awkward ? `<h1 class="subject">Subject: ${awkward.subject}</h1>` : `<h1 class="unseen">Your letter</h1>`}
<p>${esc(letter.greeting ?? "Dear Applicant,")}</p>
${opening.map((line) => `<p class="opening">${esc(line)}</p>`).join("\n")}
${letter.cutShort ? `<p class="opening">${esc(letter.cutShort)}</p>` : ""}
<p class="verdict"><strong class="stamp stamp-${letter.outcome}">${STAMPS[letter.outcome]}</strong></p>
${awkward ? `<p class="next"><strong>What you can do:</strong> ${awkward.next}</p>` : ""}
${demos}
${letter.reasons.map((r) => r.proven ? proven(r, filed.size, where.shots) : arguable(r)).join("\n")}
${letter.also ? `<p>${esc(letter.also)}</p>` : ""}
${letter.closed ? `<p class="closed">${esc(letter.closed)}</p>` : ""}
${letter.untested.length ? `<section class="untested"><h2>What I could not test</h2><ul>${letter.untested.map((u) => `<li>${esc(u)}</li>`).join("")}</ul></section>` : ""}
${letter.history ? `<section class="history"><h2>Since my last letter (${esc(letter.history.since)})</h2><ul>${letter.history.lines.map((u) => `<li>${esc(u)}</li>`).join("")}</ul></section>` : ""}
<p class="remark">Margin note from the clerk (a remark, not evidence): ${esc(letter.remark)}</p>
<div class="signed"><p>Yours, with regret,</p>${SIGNATURE}<p>${esc(CLERK)}<br><span>The Department of Regret</span></p></div>
</div>
${after}
${nav}`, { className: "reading" });
}

export function waitingPage(origin: string, job: Job, ahead: number): string {
  return page(origin, "The clerk is looking: the Department of Regret", `
<div class="waiting" data-events="/letter/${job.id}/events">
<p class="re"><span>Re:</span> <code>${esc(job.url.split(/[?#]/)[0]!)}</code></p>
<p>Dear Applicant,</p>
<h1>Your link has been received.</h1>
<p class="queue" role="status">${queueLine(ahead)}</p>
<ol class="memos" aria-live="polite">${job.steps.map((s) => `<li data-n="${s.n}"><time>${s.seconds.toFixed(1)} s</time> <code>${esc(s.text)}</code>${s.aside ? `<em class="aside">${esc(s.aside)}</em>` : ""}</li>`).join("")}</ol>
<p class="hint">Your letter will appear on this page. You may reload it, or come back to this address.</p>
<noscript><p class="hint">This page refreshes by itself every few seconds.</p></noscript>
</div>`, { className: "busy", head: `<noscript><meta http-equiv="refresh" content="4"></noscript>\n` });
}

export function queueLine(ahead: number): string {
  if (ahead <= 0) return "The clerk is looking at it now.";
  return ahead === 1 ? "One link is ahead of yours. The clerk takes them one at a time." : `${ahead} links are ahead of yours. The clerk takes them one at a time.`;
}

export function cabinetPage(origin: string, letters: Filed[]): string {
  const count = letters.length === 1 ? "1 letter" : `${letters.length} letters`;
  const files = letters.map((f) => `<li><a href="/letter/${f.id}"><time datetime="${esc(f.at)}">${esc(f.at.slice(0, 16).replace("T", " "))} UTC</time>
<b class="stamp stamp-${f.letter.outcome}">${STAMPS[f.letter.outcome]}</b>
<span>${f.letter.reasons.length === 1 ? "1 reason" : `${f.letter.reasons.length} reasons`}, ${f.origin === "schedule" ? "on schedule" : "run by the owner"}</span></a></li>`).join("\n");
  return page(origin, "The filing cabinet: the Department of Regret", `
<h1>The filing cabinet</h1>
<p>The Department also reviews its own project, the one you are reading. Every letter it has written to itself is in this drawer. Visitors' letters are never filed here.</p>
<div class="cabinet">
<div class="front"><p class="label">Unfortunately</p><p class="count">${count}</p><span class="handle" aria-hidden="true"></span></div>
${letters.length ? `<ol class="files">${files}</ol>` : `<p class="empty">The drawer is empty. No letter about this project has been filed yet. One appears here each time the scheduled self review runs, or its owner runs it.</p>`}
</div>
${nav}`, { className: "files-page" });
}

export function noticePage(origin: string, title: string, lines: string[]): string {
  return page(origin, `${title}: the Department of Regret`, `
<h1>${esc(title)}</h1>
<p>Dear Applicant,</p>
${lines.map((l) => `<p>${esc(l)}</p>`).join("\n")}
<p class="send"><a class="button" href="/">Back to the blank</a></p>
${nav}`, { className: "notice" });
}
