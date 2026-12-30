// The letter is built by code from evidence. A reason without evidence cannot exist here.
import { KINDS, MAX_REASONS } from "./judge.ts";
import type { Verdict } from "./judge.ts";
import type { History } from "./memory.ts";
import { clerkRemark } from "./remark.ts";
import type { Outcome, Remarker } from "./remark.ts";
import { CHECKS, clean } from "./types.ts";
import type { Box, Check, Evidence, RunResult, Status } from "./types.ts";

export const CLERK = "P. Nettlewick, Junior Clerk";

export const TITLES: Record<Check, string> = {
  stuck: "Asking for the same thing again",
  leftovers: "Leftover template text",
  all_clear: "Passing nonsense",
  untestable: "No way in to try it",
};

const SETUP = "The Department has noted the following.";

/** One line for each different reason for not testing, naming every check it covers. */
export function untestedLines(checks: Record<Check, Status>, notes: Partial<Record<Check, string>>): string[] {
  const byWhy = new Map<string, Check[]>();
  for (const check of CHECKS) {
    if (checks[check] !== "not_tested") continue;
    const why = clean(notes[check] ?? "not tried");
    byWhy.set(why, [...(byWhy.get(why) ?? []), check]);
  }
  return [...byWhy].map(([why, covered]) => {
    const [first, ...rest] = covered.map((c) => TITLES[c]);
    const others = rest.map((t) => t[0]!.toLowerCase() + t.slice(1));
    const last = others.pop();
    const names = last ? `${[first, ...others].join(", ")} and ${last}` : first;
    return `${names}: ${why}.`;
  });
}

function fact(e: Evidence): string {
  switch (e.check) {
    case "stuck":
      return "I gave a sensible answer twice. Both times the same question came back, with no result and no complaint.";
    case "all_clear":
      return "I typed nonsense where the page asks for something specific. It gave a passing verdict anyway.";
    case "untestable":
      return "The main thing sits behind a sign in, a payment or an app store, and I found no demo or guest way in.";
    case "leftovers":
      return {
        bracket: "Template text that was meant to be filled in is showing.",
        lorem: "Lorem ipsum filler is still showing.",
        todo: "A note to yourself is showing to visitors.",
        broken_value: "A value on the page reads as a programming error.",
      }[e.rule] ?? "A leftover is showing.";
  }
}

const FIXES: Record<Check, string> = {
  stuck: "After a valid answer, show a result, or say exactly what is still missing.",
  leftovers: "Replace the leftover with the real words or the real value, or remove that line.",
  all_clear: "Before giving a verdict, check the input is the kind you ask for, and say so when it is not.",
  untestable: "Add a demo or guest path that works without an account, and link it from the first screen.",
};

function opening(r: RunResult, outcome: Outcome): string[] {
  const detail = clean(r.detail);
  switch (r.kind) {
    case "refused":
      return [`I am not permitted to open that address: ${detail}.`];
    case "dead_link":
      return [`The link did not lead to a page: ${detail}. I could not review what was not there.`];
    case "bot_block":
      return [`I was stopped at the door: ${detail}. I am, in fact, a robot, so I left.`];
    case "never_loaded":
      return [`The page never finished loading: ${detail}. I cannot judge what never arrived.`];
    case "cookie_wall":
      return ["A cookie wall covers the page and offers no way to refuse. I do not accept cookies for anyone, so I saw no further."];
    case "closed":
      return [`I did not open your link. Visitor links are closed for now: ${detail}.`];
    case "crashed":
      return ["My own equipment failed before I could finish. This says nothing about your project."];
  }
  const lines: string[] = [];
  if (r.kind === "github") {
    lines.push("I could read the README. I could not test the app from this link.");
    if (r.demo_links.length) lines.push(`The README points to a live version. Send me that instead: ${r.demo_links.join("  ")}`);
  } else {
    lines.push({
      declined: "Unfortunately, the Department cannot let this one through as it stands.",
      arguing: "Regrettably, we are still arguing about this one.",
      no_grounds: "I looked for a reason and could not prove one.",
      not_assessed: "I could not finish looking, so I have no verdict.",
    }[outcome]);
  }
  if (r.kind === "slow") {
    lines.push(`From where I sit, it took about ${Math.round(r.waited_ms / 1000)} seconds before there was anything to read. I waited, and judged what appeared.`);
  }
  if (r.kind === "non_english") lines.push("The page does not seem to be in English, so most of my checks stayed in the drawer.");
  return lines;
}

export interface Receipt {
  lines: { label: string; text: string }[];
  step: number;
  action: string;
  screenshot: string;
  box?: Box;
}

export interface Reason {
  n: number;
  proven: boolean;
  title: string;
  /** What happened, or for an opinion what the clerk felt. */
  body: string[];
  receipts: Receipt[];
  quote?: string;
  step?: { n: number; action: string };
  fix: string;
  wording?: string;
}

const NOT_A_NAME = /^(home|homepage|welcome|untitled|index|document|app|page|loading|404|not found|error|login|sign in|just a moment|vite app|react app|create next app|my app|applicant|hello|dashboard)$/i;

/**
 * The project's own name, if the page title gives a clean one. A title is a
 * stranger's text: a few plain words only, and never long.
 */
export function projectName(title: string, url: string): string | undefined {
  let host = "";
  let page = "";
  try {
    const u = new URL(url);
    host = u.hostname.replace(/^www\./, "").split(".")[0]!;
    page = u.pathname.split("/").filter(Boolean).at(-1) ?? "";
  } catch {
    // no address to compare with
  }
  const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const clean = (s: string) =>
    s.length >= 2 && s.length <= 30 && s.split(" ").length <= 3 && /^[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N} &'.-]*$/u.test(s) &&
    !/[.]\p{L}{2}/u.test(s) && !NOT_A_NAME.test(s);
  const parts = title.split(/\s*[|:\u00B7\u2022\u2010-\u2015]\s*|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  // The part that matches the page, or else the domain, is the name; failing that, the first part if it is short and clean.
  const match = parts.find((p) => clean(p) && squash(page).length >= 3 && squash(p).startsWith(squash(page)))
    ?? parts.find((p) => clean(p) && squash(host).startsWith(squash(p)) && squash(p).length >= 3);
  const first = parts[0] && parts[0].split(" ").length <= 2 && clean(parts[0]) ? parts[0] : undefined;
  // "Hack-mas 2026" is greeted without its year.
  return (match ?? first)?.replace(/ 20\d\d$/, "");
}

export interface Letter {
  /** Missing on letters filed before greetings had names. */
  greeting?: string;
  outcome: Outcome;
  stamp: string;
  opening: string[];
  cutShort?: string;
  reasons: Reason[];
  also?: string;
  closed?: string;
  untested: string[];
  history?: { since: string; lines: string[] };
  remark: string;
}

/** Everything a letter says, before it is laid out as text or as a page. */
export async function composeLetter(
  r: RunResult,
  options: { history?: History; remarker?: Remarker; verdict?: Verdict } = {},
): Promise<Letter> {
  // Proven first: only evidence makes a proven reason, and three is the most anyone gets.
  const proven = CHECKS.map((check) => ({ check, proof: r.evidence.filter((e) => e.check === check) }))
    .filter((x) => x.proof.length > 0);
  const shown = proven.slice(0, MAX_REASONS);
  const arguable = (options.verdict?.reasons ?? []).slice(0, MAX_REASONS - shown.length);
  const opened = !["refused", "dead_link", "bot_block", "never_loaded", "cookie_wall", "crashed", "github", "closed"].includes(r.kind) &&
    CHECKS.some((c) => r.checks[c] !== "not_tested");
  const outcome: Outcome = shown.length || arguable.length > 1 ? "declined"
    : arguable.length ? "arguing"
    : opened ? "no_grounds" : "not_assessed";

  const name = r.page && projectName(r.page.title, r.url);
  const letter: Letter = {
    greeting: `Dear ${name ?? "Applicant"},`,
    outcome,
    stamp: {
      declined: "DECLINED, WITH REGRET",
      arguing: "STILL UNDER ARGUMENT",
      no_grounds: "NO GROUNDS PROVEN",
      not_assessed: "NOT ASSESSED",
    }[outcome],
    opening: opening(r, outcome),
    reasons: [],
    untested: [],
    remark: await clerkRemark(outcome, r.run_id, options.remarker),
  };
  if (r.cut_short) letter.cutShort = `I had to stop early (${clean(r.detail)}). What follows is only what I proved before that.`;

  for (const { check, proof } of shown) {
    letter.reasons.push({
      n: letter.reasons.length + 1,
      proven: true,
      title: TITLES[check],
      body: [SETUP],
      receipts: proof.map((e) => {
        const lines = [{ label: "", text: fact(e) }];
        if (e.input) lines.push({ label: "I typed", text: clean(e.input) });
        if (e.asked) lines.push({ label: "The page had asked", text: clean(e.asked) });
        lines.push({ label: "Receipt", text: clean(e.seen_text, 280) });
        return { lines, step: e.step, action: clean(e.action), screenshot: e.screenshot, box: e.box };
      }),
      fix: FIXES[check],
    });
  }
  if (proven.length > shown.length) {
    letter.also = `Also proven, and waiting for next time: ${proven.slice(MAX_REASONS).map((x) => TITLES[x.check]).join("; ")}.`;
  }
  for (const a of arguable) {
    letter.reasons.push({
      n: letter.reasons.length + 1,
      proven: false,
      title: KINDS[a.kind],
      body: [a.feeling],
      receipts: [],
      quote: a.quote,
      step: a.quote || !a.step ? undefined : { n: a.step.n, action: clean(a.step.action) },
      fix: a.fix,
      wording: a.wording,
    });
  }
  if (options.verdict?.status === "closed") {
    letter.closed = `The opinion desk is closed (${options.verdict.why}). This letter holds only what code could prove.`;
  }

  if (!["refused", "crashed", "closed"].includes(r.kind)) {
    if (opened || r.kind === "github" || r.cut_short) {
      letter.untested.push(...untestedLines(r.checks, r.notes));
    } else letter.untested.push("All of my checks.");
    letter.untested.push("Anything behind a sign in, a payment or a file upload.");
  }

  const history = options.history;
  if (history) {
    const lines: string[] = [];
    const list = (label: string, checks: Check[]) => {
      if (checks.length) lines.push(`${label}: ${checks.map((c) => TITLES[c]).join("; ")}.`);
    };
    list("Fixed (I ran the same check again and it passed)", history.fixed);
    list("Not fixed", history.still);
    list("Not rechecked, so I will not call it fixed", history.unchecked);
    list("New this time", history.fresh);
    if (!lines.length) lines.push("Nothing to compare: neither letter proved a reason.");
    letter.history = { since: history.since.slice(0, 10), lines };
  }
  return letter;
}

export const lookedAt = (r: RunResult) =>
  `${r.at.slice(0, 16).replace("T", " ")} UTC, ${r.size} screen, ${r.mode === "look" ? "look only" : "buttons pressed with your permission"}`;

export function letterText(r: RunResult, letter: Letter): string {
  const out: string[] = [
    "THE DEPARTMENT OF REGRET",
    "Office of Advance Rejections",
    "Form U-1: Unfortunately",
    "",
    `Re: ${clean(r.url, 300)}`,
    `Looked at: ${lookedAt(r)}`,
    "",
    letter.greeting ?? "Dear Applicant,",
    "",
    ...letter.opening,
  ];
  if (letter.cutShort) out.push(letter.cutShort);
  out.push("", `[ STAMP: ${letter.stamp} ]`);

  let also = letter.also;
  const alsoBefore = () => {
    if (also) out.push("", also);
    also = undefined;
  };
  for (const reason of letter.reasons) {
    if (reason.proven) {
      out.push("", `Reason ${reason.n} (PROVEN): ${reason.title}`, `  ${reason.body[0]}`);
      for (const receipt of reason.receipts) {
        for (const line of receipt.lines) out.push(line.label ? `  ${line.label}: "${line.text}"` : `  ${line.text}`);
        out.push(`  Step ${receipt.step}: ${receipt.action}${receipt.screenshot ? `  (screenshot ${receipt.screenshot})` : "  (no screenshot)"}`);
      }
      out.push(`  To fix: ${reason.fix}`);
    } else {
      alsoBefore();
      out.push("", `Reason ${reason.n} (ARGUABLE, the clerk's opinion): ${reason.title}`, `  ${reason.body[0]}`);
      if (reason.quote) out.push(`  On the page: "${reason.quote}"`);
      else if (reason.step) out.push(`  Step ${reason.step.n}: ${reason.step.action}`);
      out.push(`  To fix: ${reason.fix}`);
      if (reason.wording) out.push(`  Try: "${reason.wording}"`);
    }
  }
  alsoBefore();
  if (letter.closed) out.push("", letter.closed);

  if (letter.untested.length) out.push("", "What I could not test", ...letter.untested.map((u) => `  - ${u}`));
  if (letter.history) {
    out.push("", `Since my last letter (${letter.history.since})`, ...letter.history.lines.map((l) => `  ${l}`));
  }

  out.push(
    "",
    `Margin note from the clerk (a remark, not evidence): ${letter.remark}`,
    "",
    "Yours, with regret,",
    CLERK,
    "The Department of Regret",
    "",
  );
  return out.join("\n");
}

export async function writeLetter(
  r: RunResult,
  options: { history?: History; remarker?: Remarker; verdict?: Verdict } = {},
): Promise<string> {
  return letterText(r, await composeLetter(r, options));
}
