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
}

export function findLeftovers(lines: string[], title = ""): Hit[] {
  const hits: Hit[] = [];
  for (const line of lines) {
    let rule: Hit["rule"] | null = null;
    if (VALUE_ONLY.test(line)) rule = "broken_value";
    else if (INSTRUCTION.test(line)) continue;
    else if (BRACKET.test(line) || MUSTACHE.test(line)) rule = "bracket";
    else if (/lorem ipsum/i.test(line) && !/lorem/i.test(title)) rule = "lorem";
    else if (/\b(TODO|FIXME):/.test(line)) rule = "todo";
    if (rule) hits.push({ rule, seen: line.slice(0, 200) });
    if (hits.length === 3) break;
  }
  return hits;
}
