// The letter is built by code from evidence. A reason without evidence cannot exist here.
import { KINDS, MAX_REASONS } from "./judge.ts";
import type { Verdict } from "./judge.ts";
import type { History } from "./memory.ts";
import { clerkRemark } from "./remark.ts";
import type { Outcome, Remarker } from "./remark.ts";
import { CHECKS, clean } from "./types.ts";
import type { Check, Evidence, RunResult } from "./types.ts";

export const CLERK = "P. Nettlewick, Junior Clerk";

export const TITLES: Record<Check, string> = {
  stuck: "Asking for the same thing again",
  leftovers: "Leftover template text",
  all_clear: "Passing nonsense",
  untestable: "No way in to try it",
};

const SETUP = "The Department has noted the following.";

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

export async function writeLetter(
  r: RunResult,
  options: { history?: History; remarker?: Remarker; verdict?: Verdict } = {},
): Promise<string> {
  // Proven first: only evidence makes a proven reason, and three is the most anyone gets.
  const proven = CHECKS.map((check) => ({ check, proof: r.evidence.filter((e) => e.check === check) }))
    .filter((x) => x.proof.length > 0);
  const shown = proven.slice(0, MAX_REASONS);
  const arguable = (options.verdict?.reasons ?? []).slice(0, MAX_REASONS - shown.length);
  const opened = !["refused", "dead_link", "bot_block", "never_loaded", "cookie_wall", "crashed", "github"].includes(r.kind) &&
    CHECKS.some((c) => r.checks[c] !== "not_tested");
  const outcome: Outcome = shown.length || arguable.length > 1 ? "declined"
    : arguable.length ? "arguing"
    : opened ? "no_grounds" : "not_assessed";
  const stamp = {
    declined: "DECLINED, WITH REGRET",
    arguing: "STILL UNDER ARGUMENT",
    no_grounds: "NO GROUNDS PROVEN",
    not_assessed: "NOT ASSESSED",
  }[outcome];

  const out: string[] = [
    "THE DEPARTMENT OF REGRET",
    "Office of Advance Rejections",
    "",
    `Re: ${clean(r.url, 300)}`,
    `Looked at: ${r.at.slice(0, 16).replace("T", " ")} UTC, ${r.size} screen, ${r.mode === "look" ? "look only" : "buttons pressed with your permission"}`,
    "",
    "Dear Applicant,",
    "",
    ...opening(r, outcome),
  ];
  if (r.cut_short) out.push(`I had to stop early (${clean(r.detail)}). What follows is only what I proved before that.`);
  out.push("", `[ STAMP: ${stamp} ]`);

  shown.forEach(({ check, proof }, i) => {
    out.push("", `Reason ${i + 1} (PROVEN): ${TITLES[check]}`, `  ${SETUP}`);
    for (const e of proof) {
      out.push(`  ${fact(e)}`);
      if (e.input) out.push(`  I typed: "${clean(e.input)}"`);
      if (e.asked) out.push(`  The page had asked: "${clean(e.asked)}"`);
      out.push(`  Receipt: "${clean(e.seen_text, 280)}"`);
      out.push(`  Step ${e.step}: ${clean(e.action)}${e.screenshot ? `  (screenshot ${e.screenshot})` : "  (no screenshot)"}`);
    }
    out.push(`  To fix: ${FIXES[check]}`);
  });
  if (proven.length > shown.length) {
    out.push("", `Also proven, and waiting for next time: ${proven.slice(MAX_REASONS).map((x) => TITLES[x.check]).join("; ")}.`);
  }

  arguable.forEach((a, i) => {
    out.push("", `Reason ${shown.length + i + 1} (ARGUABLE, the clerk's opinion): ${KINDS[a.kind]}`, `  ${a.feeling}`);
    if (a.quote) out.push(`  On the page: "${a.quote}"`);
    else if (a.step) out.push(`  Step ${a.step.n}: ${clean(a.step.action)}`);
    out.push(`  To fix: ${a.fix}`);
    if (a.wording) out.push(`  Try: "${a.wording}"`);
  });

  if (options.verdict?.status === "closed") {
    out.push("", `The opinion desk is closed (${options.verdict.why}). This letter holds only what code could prove.`);
  }

  if (!["refused", "crashed"].includes(r.kind)) {
    out.push("", "What I could not test");
    if (opened || r.kind === "github" || r.cut_short) {
      for (const check of CHECKS) {
        if (r.checks[check] === "not_tested") out.push(`  - ${TITLES[check]}: ${clean(r.notes[check] ?? "not tried")}.`);
      }
    } else out.push("  - All of my checks.");
    out.push("  - Anything behind a sign in, a payment or a file upload.");
  }

  const history = options.history;
  if (history) {
    out.push("", `Since my last letter (${history.since.slice(0, 10)})`);
    const list = (label: string, checks: Check[]) => {
      if (checks.length) out.push(`  ${label}: ${checks.map((c) => TITLES[c]).join("; ")}.`);
    };
    list("Fixed (I ran the same check again and it passed)", history.fixed);
    list("Not fixed", history.still);
    list("Not rechecked, so I will not call it fixed", history.unchecked);
    list("New this time", history.fresh);
    if (!history.fixed.length && !history.still.length && !history.unchecked.length && !history.fresh.length) {
      out.push("  Nothing to compare: neither letter proved a reason.");
    }
  }

  out.push(
    "",
    `Margin note from the clerk (a remark, not evidence): ${await clerkRemark(outcome, r.run_id, options.remarker)}`,
    "",
    "Yours, with regret,",
    CLERK,
    "The Department of Regret",
    "",
  );
  return out.join("\n");
}
