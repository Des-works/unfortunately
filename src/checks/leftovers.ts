// Template placeholders left in product copy. Docs, tutorials and blogs are skipped.
import type { Snapshot } from "../page-read.ts";

const DOC_PATH = /\/(docs?|documentation|blog|tutorials?|guides?|learn|reference|wiki|help|articles?|news|posts?|changelog)(\/|$)/i;

export function looksLikeDocs(url: string, page: Snapshot): boolean {
  const u = new URL(url);
  return (
    DOC_PATH.test(u.pathname) ||
    /^(docs|blog|wiki|help|learn)\./i.test(u.hostname) ||
    page.ogType === "article" ||
    page.codeBlocks >= 2 ||
    /\b(tutorial|documentation|docs|how to|guide to)\b/i.test(page.title)
  );
}

const BRACKET =
  /\[\s*(your|insert|add|enter|company|client|recipient|project|product|todo|tbd|placeholder|name of|xx+)\b[^\]\n]{0,60}\]/i;
const MUSTACHE = /\{\{\s*[A-Za-z_][\w.]*\s*\}\}/;
const VALUE_ONLY = /^(?:[^:]{1,30}:\s*)?[$€£₦]?\s*(undefined|NaN)\s*%?$/;
/** The line is telling the reader what to replace, so the brackets are meant to be there. */
const INSTRUCTION = /\b(replace|fill in|fill out|for example|e\.g\.|placeholder|template|syntax)\b/i;

export interface Hit {
  rule: "bracket" | "lorem" | "todo" | "broken_value";
  seen: string;
  /** The leftover itself, for finding it on the screen. */
  match: string;
}

/** A long line is cut around the leftover, so the receipt always shows it. */
function excerpt(line: string, at: number): string {
  if (line.length <= 200) return line;
  const from = Math.max(0, Math.min(at - 120, line.length - 200));
  return `${from ? "..." : ""}${line.slice(from, from + 200)}${from + 200 < line.length ? "..." : ""}`;
}

export function findLeftovers(lines: string[], title = ""): Hit[] {
  const hits: Hit[] = [];
  for (const line of lines) {
    let rule: Hit["rule"] | null = null;
    let match: RegExpExecArray | null;
    if ((match = VALUE_ONLY.exec(line))) rule = "broken_value";
    else if (INSTRUCTION.test(line)) continue;
    else if ((match = BRACKET.exec(line) ?? MUSTACHE.exec(line))) rule = "bracket";
    else if ((match = /lorem ipsum/i.exec(line)) && !/lorem/i.test(title)) rule = "lorem";
    else if ((match = /\b(TODO|FIXME):/.exec(line))) rule = "todo";
    if (rule && match) hits.push({ rule, seen: excerpt(line, match.index), match: match[0] });
    if (hits.length === 3) break;
  }
  return hits;
}
