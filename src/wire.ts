// What crosses between the control and the runner. The runner opens strangers'
// pages, so everything it sends is rebuilt here field by field, and capped.
import { createHash } from "node:crypto";
import { checkUrl } from "./address.ts";
import { CHECKS, clean, scrub, shownUrl } from "./types.ts";
import type { Evidence, Kind, PageText, RunResult, Status, Step } from "./types.ts";

export const MAX_REQUEST = 4 * 1024;
export const MAX_REPLY = 16 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const IMAGE_NAME = /^(ev_\d{1,2}|first)\.jpg$/;

const KINDS: readonly Kind[] = [
  "page", "slow", "never_loaded", "cookie_wall", "bot_block", "github", "dead_link", "non_english", "refused", "crashed",
];
const STATUSES: readonly Status[] = ["found", "not_found", "not_tested"];

export class BadReply extends Error {}

function need(ok: unknown, what: string): asserts ok {
  if (!ok) throw new BadReply(`the runner sent ${what}`);
}
const object = (value: unknown, what: string): Record<string, unknown> => {
  need(value && typeof value === "object" && !Array.isArray(value), `no ${what}`);
  return value as Record<string, unknown>;
};
const list = (value: unknown, max: number, what: string): unknown[] => {
  need(Array.isArray(value) && value.length <= max, `a bad list of ${what}`);
  return value;
};
const text = (value: unknown, max: number, what: string): string => {
  need(typeof value === "string", `a bad ${what}`);
  return scrub(clean(value, max));
};
const number = (value: unknown, what: string): number => {
  need(typeof value === "number" && Number.isFinite(value) && value >= 0, `a bad ${what}`);
  return value;
};

export function readStep(value: unknown): Step {
  const s = object(value, "step");
  return { n: number(s.n, "step number"), action: text(s.action, 220, "step"), at: new Date().toISOString() };
}

function readPage(value: unknown): PageText {
  const p = object(value, "page");
  let total = 0;
  const lines = (v: unknown, what: string) => list(v, 3000, what).map((line) => {
    const out = text(line, 2000, what);
    total += out.length;
    need(total <= 600_000, "too much page text");
    return out;
  });
  const screenshot = p.screenshot === "first.jpg" ? "first.jpg" : "";
  return {
    title: text(p.title, 200, "title"),
    lines: lines(p.lines, "lines"),
    headings: lines(p.headings, "headings"),
    firstScreen: lines(p.firstScreen, "first screen"),
    controls: list(p.controls, 1000, "controls").map((c) => {
      const control = object(c, "control");
      need(control.type === "button" || control.type === "link" || control.type === "box", "an unknown control");
      return { type: control.type, text: text(control.text, 220, "control") };
    }),
    screenshot,
  };
}

export function readImages(value: unknown): Map<string, Buffer> {
  const entries = Object.entries(object(value, "files"));
  need(entries.length <= 12, "too many files");
  return new Map(entries.map(([name, data]) => {
    need(IMAGE_NAME.test(name) && typeof data === "string" && data.length <= MAX_IMAGE * 1.4, "a file it may not send");
    const bytes = Buffer.from(data, "base64");
    need(bytes.length <= MAX_IMAGE && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff, "a file that is not a JPEG");
    return [name, bytes] as const;
  }));
}

/** What the control already knows about the run is its own, never the runner's claim. */
export type Ours = Pick<RunResult, "run_id" | "url" | "origin" | "mode" | "size" | "at">;

export function readResult(value: unknown, ours: Ours, images: Map<string, Buffer>): RunResult {
  const r = object(value, "result");
  need(KINDS.includes(r.kind as Kind), "an unknown kind of page");
  const checks = object(r.checks, "checks");
  const notes = object(r.notes, "notes");
  const evidence = list(r.evidence, 20, "evidence").map((item): Evidence => {
    const e = object(item, "evidence");
    const id = text(e.id, 8, "evidence name");
    need(/^ev_\d{1,2}$/.test(id), "a bad evidence name");
    need(CHECKS.includes(e.check as Evidence["check"]), "an unknown check");
    const image = e.screenshot === `${id}.jpg` ? images.get(`${id}.jpg`) : undefined;
    const box = e.box ? object(e.box, "box") : undefined;
    return {
      id,
      check: e.check as Evidence["check"],
      rule: text(e.rule, 40, "rule"),
      step: number(e.step, "step"),
      action: text(e.action, 220, "action"),
      page_url: shownUrl(text(e.page_url, 500, "page address")),
      seen_text: text(e.seen_text, 300, "receipt"),
      screenshot: image ? `${id}.jpg` : "",
      sha256: image ? createHash("sha256").update(image).digest("hex") : "",
      at: ours.at,
      after_press: e.after_press === true,
      ...(typeof e.input === "string" && { input: text(e.input, 220, "input") }),
      ...(typeof e.asked === "string" && { asked: text(e.asked, 220, "question") }),
      ...(e.size === "phone" && { size: "phone" as const }),
      ...(box && { box: { x: number(box.x, "box"), y: number(box.y, "box"), w: number(box.w, "box"), h: number(box.h, "box") } }),
    };
  });
  return {
    ...ours,
    kind: r.kind as Kind,
    detail: text(r.detail, 220, "detail"),
    checks: Object.fromEntries(CHECKS.map((c) => {
      need(STATUSES.includes(checks[c] as Status), "an unknown status");
      return [c, checks[c]];
    })) as RunResult["checks"],
    notes: Object.fromEntries(CHECKS.filter((c) => notes[c] !== undefined).map((c) => [c, text(notes[c], 220, "note")])),
    evidence,
    steps: list(r.steps, 60, "steps").map(readStep),
    visited: list(r.visited, 10, "visits").map((v) => shownUrl(text(v, 500, "visit"))),
    demo_links: list(r.demo_links, 3, "demo links").map((v) => {
      const link = text(v, 500, "demo link");
      try {
        checkUrl(link);
      } catch {
        throw new BadReply("the runner sent a demo link that is not public");
      }
      return shownUrl(link);
    }),
    waited_ms: number(r.waited_ms, "wait"),
    duration_ms: number(r.duration_ms, "duration"),
    cut_short: r.cut_short === true,
    ...(r.page !== undefined && { page: readPage(r.page) }),
  };
}
