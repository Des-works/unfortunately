import type { Size } from "./browser.ts";

/** Worst first: a letter takes its reasons in this order. */
export const CHECKS = [
  "blank_start", "untestable", "stuck", "all_clear", "broken_link", "leftovers",
  "phone_layout", "broken_picture", "default_name", "share_preview",
] as const;
export type Check = (typeof CHECKS)[number];
export type Status = "found" | "not_found" | "not_tested";
export type Mode = "look" | "press";
export type Origin = "owner" | "visitor" | "schedule";

export type Kind =
  | "page" | "slow" | "never_loaded" | "cookie_wall" | "bot_block"
  | "github" | "dead_link" | "non_english" | "refused" | "crashed"
  /** Visitor links are shut: nothing was opened. */
  | "closed";

/** Small things. On their own they never earn an "Unfortunately". */
export const MINOR: ReadonlySet<Check> = new Set<Check>(["default_name", "share_preview"]);

/** Text from a page is data: one line, no control characters, no long dashes. */
export function clean(text: string, max = 220): string {
  const flat = text
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\p{C}\s]+/gu, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

export interface Step {
  n: number;
  action: string;
  at: string;
}

export interface Evidence {
  id: string;
  check: Check;
  rule: string;
  step: number;
  action: string;
  page_url: string;
  seen_text: string;
  screenshot: string;
  sha256: string;
  at: string;
  after_press: boolean;
  /** What I typed and what the page had asked for, kept apart from the text seen. */
  input?: string;
  asked?: string;
  /** Where the words sit in the screenshot, as fractions of its width and height. */
  box?: Box;
  /** Set when the screenshot is a phone screen whatever the run's size was. */
  size?: "phone";
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What the opinion desk reads. Untrusted data, kept out of memory. */
export interface PageText {
  title: string;
  lines: string[];
  headings: string[];
  firstScreen: string[];
  controls: { type: "button" | "link" | "box"; text: string }[];
  /** File name of the first screenshot, or empty. */
  screenshot: string;
}

export interface RunResult {
  run_id: string;
  url: string;
  origin: Origin;
  mode: Mode;
  size: Size;
  at: string;
  kind: Kind;
  detail: string;
  checks: Record<Check, Status>;
  /** Why a check was not tested. */
  notes: Partial<Record<Check, string>>;
  evidence: Evidence[];
  steps: Step[];
  visited: string[];
  demo_links: string[];
  waited_ms: number;
  duration_ms: number;
  cut_short: boolean;
  page?: PageText;
}

/** Cuts the query and fragment off anything in the text that looks like an address. */
export function scrub(text: string): string {
  return text.replace(/([^\s"'<>?#]*\/[^\s"'<>?#]*)[?#][^\s"'<>]+/g, "$1");
}

/** The address as shown and stored: no query string, no fragment. */
export function shownUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "(not a link)";
  }
}
