// One dry remark from the clerk. A model may supply it later; code decides whether it is allowed.
export type Outcome = "declined" | "minor" | "arguing" | "no_grounds" | "not_assessed";

export interface Remarker {
  remark(outcome: Outcome): Promise<string | null>;
}

const TEMPLATES: Record<Outcome, string[]> = {
  declined: [
    "The Department sends sympathies and a lukewarm mince pie.",
    "Regret has been filed in triplicate, as is traditional.",
    "The office tinsel has seen worse, though not since Monday.",
  ],
  minor: [
    "The Department raised one eyebrow and then lowered it again.",
    "A small sigh was heard from the filing room.",
    "The large stamp stayed in the drawer. A pencil was used.",
  ],
  arguing: [
    "Two clerks have stopped speaking to each other over the matter.",
    "The matter has been referred to a committee of one, who is at lunch.",
    "The stamp is hovering and the arm is getting tired.",
  ],
  no_grounds: [
    "The Department is visibly disappointed to have nothing to stamp.",
    "The rejection drawer remains shut, against office custom.",
    "A clerk was seen putting the red ink away, slowly.",
  ],
  not_assessed: [
    "The Department has put the kettle on instead.",
    "The envelope went into the tray marked Later, which nobody opens.",
    "The clerk stared at the envelope for a while, then filed the envelope unopened.",
  ],
};

export function templateRemark(outcome: Outcome, seed: string): string {
  const list = TEMPLATES[outcome];
  const sum = [...seed].reduce((n, c) => n + c.charCodeAt(0), 0);
  return list[sum % list.length]!;
}

/** No numbers, no quotes, no dashes, no links and nothing that claims something about the site. */
export function allowedRemark(text: string): boolean {
  return (
    text.length > 0 &&
    text.length <= 160 &&
    !/[\n\r]/.test(text) &&
    !/\p{N}|\p{Pd}{2}|[\u2010-\u2015\u2212]/u.test(text) &&
    !/["“”«»`]|(^|\s)['‘][^'’]+['’](\s|$|[.,])/.test(text) &&
    !/https?:|www\.|\.[a-z]{2,}\//i.test(text) &&
    !/\b(you|your|site|website|page|app|button|form|link|product|project|it|its|this|they|their)\b/i.test(text)
  );
}

export async function clerkRemark(outcome: Outcome, seed: string, remarker?: Remarker): Promise<string> {
  try {
    const text = (await remarker?.remark(outcome))?.trim();
    if (text && allowedRemark(text)) return text;
  } catch {
    // the letter does not depend on the model
  }
  return templateRemark(outcome, seed);
}
