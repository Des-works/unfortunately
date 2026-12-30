// The two checks that press buttons: Stuck and False all clear. Any doubt is "not tested".
import type { Control, Field, Snapshot } from "../page-read.ts";

const NEVER = /\b(send|buy|pay|purchase|order|checkout|book|donate|sign ?up|sign ?in|log ?in|register|subscribe|post|publish|delete|remove|upload|share|invite|apply|account|join|contact|message|email|save)\b/i;
const MAIN = /\b(check|verify|scan|validate|analy[sz]e|review|inspect|detect|audit|test|try|search|find|go|run|generate|make|create|build|write|convert|calculate|translate|summari[sz]e|explain|roast|grade|score|show|get|start|continue|next|preview|ask|reject)\b/i;
const VERIFY = /\b(check|verify|scan|validate|analy[sz]e|review|inspect|detect|audit)\b|\bis (this|it)\b/i;

/** "Check this post" reads a post; "Post" or "Send this" acts. Only the second is forbidden. */
export function safeToPress(label: string): boolean {
  const verbs = label.replace(/\b(this|my|your|the|a|an)\s+(job\s+)?(post|message|email|account|order|contact)\b/gi, "$1 thing");
  return MAIN.test(verbs) && !NEVER.test(verbs);
}

export interface Target {
  field: Field;
  button: Control;
  others: Field[];
}

const PLAIN = /^(textarea|text|search|url|number)$/;

/** The first plain text box and the button that acts on it. */
export function findTarget(page: Snapshot, pageUrl: string): Target | string {
  const boxes = page.fields.filter((f) => f.visible && PLAIN.test(f.type) && !f.sensitive);
  const field = boxes.find((f) => f.tag === "textarea") ?? boxes[0];
  if (!field) return "there is no plain text box I am allowed to type into";
  const near = page.buttons.filter((b) => b.visible && (field.formId ? b.formId === field.formId : b.afterField === field.id));
  // The button text is checked, never guessed: an unfamiliar or sending label is left alone.
  // "Submit" is pressed only when a plain text box is the only thing on the page to fill in.
  const alone = /^(textarea|text)$/.test(field.type) && page.fields.filter((f) => f.visible).length === 1;
  const button = near.find((b) => safeToPress(b.text)) ?? (alone ? near.find((b) => /^\s*submit\s*$/i.test(b.text)) : undefined);
  if (!button) return "I found no button next to the text box that was plainly safe to press";
  if (button.formTarget && new URL(button.formTarget).host !== new URL(pageUrl).host) {
    return "the form sends to a different site, so I left it alone";
  }
  const others = field.formId ? page.fields.filter((f) => f.formId === field.formId && f.id !== field.id && f.visible) : [];
  if (others.some((f) => f.required && !PLAIN.test(f.type))) return "the form needs choices I do not make";
  return { field, button, others: others.filter((f) => PLAIN.test(f.type)) };
}

export function validValue(field: Field, round: 1 | 2): string {
  if (field.type === "url") return round === 1 ? "https://example.com/" : "https://example.org/";
  if (field.type === "number") return round === 1 ? "42" : "17";
  if (field.type === "search") return round === 1 ? "tomato" : "rice";
  if (/job|vacancy/i.test(field.label)) {
    return round === 1
      ? "We are hiring a junior bookkeeper. The role is part time, the salary is paid monthly, and you apply with a short CV."
      : "Position: shop assistant. Hiring now for weekend shifts at our market stall. Salary discussed at interview.";
  }
  return round === 1
    ? "I am building a small tool that helps market traders record daily sales on a phone. I have used it with my own stock list for two weeks."
    : "We are two people. The users are stall owners who keep paper notes and lose them. The next step is a shared sales ledger.";
}

export const NONSENSE = "zxq vrem plooth gnarb 7 wickle fff qq blarn";

const ASK_AGAIN = /tell (me|us) (a (bit|little) )?more|\bmore (info(rmation)?|detail|about you)|need (a (bit|little) )?more|not enough (info|detail)|say more/i;
const COMPLAINT = /too (short|long|many)|at least \d|minimum|invalid|not a valid|must (be|contain|include)|please (enter|provide|fill|add|write|paste|choose|select)|\brequired\b|error|failed|went wrong|try again/i;

export interface Round {
  /** Page before this press. */
  before: Snapshot;
  after: Snapshot;
  settled: boolean;
  samePath: boolean;
  dialog: boolean;
}

const fieldAgain = (after: Snapshot, field: Field) =>
  after.fields.find((f) => f.visible && f.type === field.type && f.label === field.label);

const added = (from: Snapshot, to: Snapshot) => {
  const old = new Set(from.lines);
  return to.lines.filter((l) => !old.has(l));
};

export type Verdict = { status: "found" | "not_found" | "not_tested"; why?: string; seen?: string };

/** Lines the page shows more copies of than before: the only proof it asked again. */
const renewed = (from: Snapshot, to: Snapshot) => {
  const copies = (lines: string[], line: string) => lines.filter((l) => l === line).length;
  return to.lines.filter((l) => copies(to.lines, l) > copies(from.lines, l));
};

/**
 * Stuck: the page is seen to ask the same thing again after each of two valid
 * inputs, with no new result, progress or validation message.
 */
export function judgeStuck(field: Field, first: Round, second: Round): Verdict {
  let asked = "";
  for (const round of [first, second]) {
    if (!round.settled || round.after.busy) return { status: "not_tested", why: "it was still working when I stopped waiting" };
    if (round.dialog) return { status: "not_tested", why: "a pop-up message answered, and I do not judge those" };
    const fresh = added(round.before, round.after);
    if (fresh.some((l) => COMPLAINT.test(l))) return { status: "not_tested", why: "it replied with a message about the input" };
    if (fresh.some((l) => !ASK_AGAIN.test(l))) return { status: "not_found" };
    if (round.after.media !== round.before.media) return { status: "not_tested", why: "the page changed in a way I cannot read" };
    const again = fieldAgain(round.after, field);
    if (!again || !round.samePath) return { status: "not_found" };
    if (again.value !== "") return { status: "not_tested", why: "my text stayed in the box, so I cannot tell what happened" };
    const prompts = renewed(round.before, round.after).filter((l) => ASK_AGAIN.test(l));
    if (!prompts.length) return { status: "not_tested", why: "I did not see it ask again" };
    if (asked && !prompts.includes(asked)) return { status: "not_tested", why: "the second try showed something new" };
    asked ||= prompts[0]!;
  }
  return { status: "found", seen: asked };
}

const RULE =
  /\b(paste|enter|add|drop|submit|check|type)\s+(a|an|the|your|any)\s+(?:\w+\s)?(job (post|offer|ad|advert|description|listing)|link|url|web ?address|number|json|invoice|contract|resume|cv|recipe)\b/i;

/** A rule the page itself states that nonsense plainly breaks. */
export function statedRule(field: Field, page: Snapshot): string | null {
  for (const text of [field.label, ...page.lines]) {
    if (RULE.test(text)) return text.slice(0, 200);
  }
  return null;
}

export const isVerifyAction = (button: Control) => VERIFY.test(button.text);

const PASS =
  /nothing (worrying|suspicious|wrong|concerning|unusual)|no (issues|problems|red flags|errors|warning signs|concerns|risks?)\b|\b(looks?|seems|appears)( to be)? (good|fine|safe|legit|legitimate|genuine|clean|great|ok|okay|valid|correct)\b|\bis (safe|legit|legitimate|genuine|valid)\b|\ball (clear|good)\b|\bpass(ed|es)\b|\bvalid\b|\bapproved\b|\blow[ -]risk\b/i;
const DOUBT = /\bnot\b|n't\b|n’t\b|\bcannot\b|invalid|unable|unrecogni[sz]ed|please|too short|error|warning:|\bfail/i;

export function judgeAllClear(round: Round): Verdict {
  if (!round.settled || round.after.busy) return { status: "not_tested", why: "it was still working when I stopped waiting" };
  if (round.dialog) return { status: "not_tested", why: "a pop-up message answered, and I do not judge those" };
  const fresh = added(round.before, round.after).filter((l) => !l.includes("zxq"));
  if (fresh.length === 0) return { status: "not_tested", why: "nothing visible happened after the nonsense" };
  if (fresh.some((l) => DOUBT.test(l))) return { status: "not_found" };
  const verdict = fresh.find((l) => PASS.test(l));
  return verdict ? { status: "found", seen: verdict.slice(0, 200) } : { status: "not_found" };
}
