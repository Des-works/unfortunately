// A narrow first impression: the first screen says almost nothing outside its
// menus and buttons. Code cannot judge whether real sentences are clear.
import type { Snapshot } from "../page-read.ts";

export const MIN_WORDS = 5;

export function firstScreenWords(page: Snapshot): string[] {
  return page.firstScreen.join(" ").split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w));
}

export function unclear(page: Snapshot): { status: "found" | "not_found" | "not_tested"; seen: string; why?: string } {
  const words = firstScreenWords(page);
  const seen = words.join(" ").slice(0, 200) || "(no sentences on the first screen)";
  if (words.length >= MIN_WORDS) return { status: "not_found", seen };
  if (page.bigVisual) {
    return { status: "not_tested", seen, why: "the first screen is mostly pictures or a canvas, which I cannot read" };
  }
  return { status: "found", seen };
}
