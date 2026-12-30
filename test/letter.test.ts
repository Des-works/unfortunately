import { projectName, untestedLines } from "../src/letter.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeToPress, judgeStuck, judgeAllClear } from "../src/checks/press.ts";
import type { Round } from "../src/checks/press.ts";
import { findLeftovers } from "../src/checks/leftovers.ts";
import { writeLetter } from "../src/letter.ts";
import { compare, linkKey, openMemory } from "../src/memory.ts";
import { allowedRemark, clerkRemark, templateRemark } from "../src/remark.ts";
import { demoLinks, isGithubRepo } from "../src/runner.ts";
import type { Field, Snapshot } from "../src/page-read.ts";
import { CHECKS, shownUrl } from "../src/types.ts";
import type { Check, Evidence, RunResult, Status } from "../src/types.ts";

function result(found: Partial<Record<Check, Status>> = {}, more: Partial<RunResult> = {}): RunResult {
  const checks = Object.fromEntries(CHECKS.map((c) => [c, found[c] ?? "not_found"])) as RunResult["checks"];
  const evidence: Evidence[] = CHECKS.filter((c) => checks[c] === "found").map((check, i) => ({
    id: `ev_${i + 1}`, check, rule: "bracket", step: 1, action: "opened the page", page_url: "https://example.com/",
    seen_text: "[your similar project] \u2014 and \u2013 more\u001b[31m", screenshot: "ev_1.jpg", sha256: "0",
    at: "2026-12-30T10:00:00.000Z", after_press: false,
  }));
  return {
    run_id: Math.random().toString(36), url: "https://example.com/", origin: "owner", mode: "look", size: "laptop",
    at: "2026-12-30T10:00:00.000Z", kind: "page", detail: "", checks, notes: {}, evidence, steps: [],
    visited: ["https://example.com/"], demo_links: [], waited_ms: 100, duration_ms: 1000, cut_short: false, ...more,
  };
}

test("the letter opens with Unfortunately only when there is evidence", async () => {
  assert.match(await writeLetter(result({ leftovers: "found" })), /Unfortunately/);
  assert.match(await writeLetter(result()), /I looked for a reason and could not prove one/);
  assert.doesNotMatch(await writeLetter(result()), /Unfortunately,/);
  // A status with no evidence behind it is not a reason.
  const claimed = result();
  claimed.checks.stuck = "found";
  assert.doesNotMatch(await writeLetter(claimed), /Unfortunately,|Reason 1/);
});

test("the letter carries the receipt and a fix, with no long dashes or control characters", async () => {
  const letter = await writeLetter(result(Object.fromEntries(CHECKS.map((c) => [c, "found"]))));
  assert.equal(letter.match(/To fix:/g)!.length, 3);
  assert.equal(letter.match(/The Department has noted the following\./g)!.length, 3);
  assert.match(letter, /Also proven, and waiting for next time: Leftover template text\./);
  assert.match(letter, /your similar project/);
  assert.doesNotMatch(letter, /[\u2010-\u2015\u2212\u001b]/);
});

test("untested checks are listed with their reason", async () => {
  const letter = await writeLetter(result({ stuck: "not_tested" }, { notes: { stuck: "look only" } }));
  assert.match(letter, /What I could not test[\s\S]*Asking for the same thing again: look only/);
});

test("a remark that states anything about the site is replaced by a template", async () => {
  for (const bad of ["Your page has 3 bugs.", "It is broken.", 'The words "free" appear.', "Seven of 7.", "A thin \u2014 dash.", "See https://x.example"]) {
    assert.equal(allowedRemark(bad), false, bad);
  }
  assert.equal(allowedRemark("The office kettle is in mourning."), true);
  const failing = { remark: async () => { throw new Error("quota"); } };
  assert.equal(await clerkRemark("declined", "seed", failing), templateRemark("declined", "seed"));
  for (const outcome of ["declined", "arguing", "no_grounds", "not_assessed"] as const) {
    for (let i = 0; i < 6; i++) assert.ok(allowedRemark(templateRemark(outcome, String.fromCharCode(65 + i))));
  }
});

test("fixed is only said when the same check ran again and passed", () => {
  const before = result({ leftovers: "found", stuck: "found" }, { mode: "press" });
  const after = result({ leftovers: "not_found", stuck: "not_tested" });
  assert.deepEqual(compare(before, after).fixed, ["leftovers"]);
  assert.deepEqual(compare(before, after).unchecked, ["stuck"]);
  // The page that had the problem was not visited this time.
  assert.deepEqual(compare(before, result({}, { visited: [] })).fixed, []);
  assert.deepEqual(compare(before, result({}, { cut_short: true })).fixed, []);
  assert.deepEqual(compare(before, result({ leftovers: "found" })).still, ["leftovers"]);
});

test("memory keeps runs by link and by who asked, and survives a failed visit", () => {
  const memory = openMemory(":memory:");
  const link = "https://example.com/a?id=1";
  memory.save(link, result({ leftovers: "found" }, { url: "https://example.com/a" }));
  memory.save(link, result(Object.fromEntries(CHECKS.map((c) => [c, "not_tested"])), { kind: "dead_link" }));
  assert.equal(memory.previous(link, "owner")?.checks.leftovers, "found");
  assert.equal(memory.previous(link, "visitor"), null);
  assert.equal(memory.previous("https://example.com/a?id=2", "owner"), null);
  assert.equal(linkKey("https://example.com/#x"), linkKey("https://example.com/"));
  memory.close();
});

test("a run that examined nothing gets no verdict", async () => {
  const nothing = result(Object.fromEntries(CHECKS.map((c) => [c, "not_tested"])), { cut_short: true });
  const letter = await writeLetter(nothing);
  assert.match(letter, /NOT ASSESSED/);
  assert.doesNotMatch(letter, /could not prove one|Unfortunately,/);
});

test("shown addresses lose query strings and fragments", () => {
  assert.equal(shownUrl("https://example.com/r?token=abc#x"), "https://example.com/r");
});

test("leftovers: placeholders yes, prose and instructions no", () => {
  assert.equal(findLeftovers(["NaN"])[0]?.rule, "broken_value");
  assert.equal(findLeftovers(["Total: undefined"])[0]?.rule, "broken_value");
  assert.equal(findLeftovers(["Hello {{ first_name }}"])[0]?.rule, "bracket");
  assert.equal(findLeftovers(["TODO: write this"])[0]?.rule, "todo");
  for (const fine of ["The value is undefined until set.", "Replace [your name] with yours.", "Todo: buy milk", "See note [1]"]) {
    assert.deepEqual(findLeftovers([fine]), [], fine);
  }
});

test("only plainly safe buttons are pressed", () => {
  for (const ok of ["Check this post", "Analyse my message", "Generate", "Search"]) assert.ok(safeToPress(ok), ok);
  for (const no of ["Send", "Post", "Post this", "Sign up", "Buy now", "Create account", "Delete", "Publish", "Submit", "OK"]) {
    assert.equal(safeToPress(no), false, no);
  }
});

const field: Field = { id: "f", tag: "textarea", type: "textarea", label: "About you", value: "", required: true, visible: true, valid: true, sensitive: false, formId: "0" };
const snap = (lines: string[], more: Partial<Snapshot> = {}): Snapshot => ({
  title: "", lang: "en", ogType: "", lines, headings: [], coded: [], outline: [], codeBlocks: 0, firstScreen: [], bigVisual: false, fields: [field],
  buttons: [], links: [], hasPassword: false, media: 0, busy: false, overlay: null, ...more,
});
const round = (before: Snapshot, after: Snapshot, more: Partial<Round> = {}): Round => ({
  before, after, settled: true, samePath: true, dialog: false, ...more,
});

test("stuck: any doubt is not tested", () => {
  const a = snap(["About you"]);
  const asked = snap(["About you", "Tell me more about you"]);
  const twice = snap(["About you", "Tell me more about you", "Tell me more about you"]);
  assert.equal(judgeStuck(field, round(a, asked), round(asked, twice)).status, "found");
  assert.equal(judgeStuck(field, round(a, asked), round(asked, asked)).status, "not_tested");
  assert.equal(judgeStuck(field, round(a, a, { settled: false }), round(a, a)).status, "not_tested");
  assert.equal(judgeStuck(field, round(a, snap(["About you", "Please enter at least 50 words"])), round(a, a)).status, "not_tested");
  assert.equal(judgeStuck(field, round(a, snap(["About you", "Here is your result"])), round(a, a)).status, "not_found");
  assert.equal(judgeStuck(field, round(a, snap(["About you"], { busy: true })), round(a, a)).status, "not_tested");
  assert.equal(judgeStuck({ ...field, required: false }, round(a, a), round(a, a)).status, "not_tested");
});

test("all clear: received or thanks is not a verdict", () => {
  const a = snap(["Paste a job post"]);
  const say = (line: string) => judgeAllClear(round(a, snap(["Paste a job post", line]))).status;
  assert.equal(say("Nothing worrying found."), "found");
  assert.equal(say("Thanks, we received your post."), "not_found");
  assert.equal(say("This does not look like a job post."), "not_found");
  assert.equal(judgeAllClear(round(a, a)).status, "not_tested");
});

test("a GitHub repo link and its live demo", () => {
  assert.equal(isGithubRepo(new URL("https://github.com/someone/thing")), true);
  assert.equal(isGithubRepo(new URL("https://github.com/someone")), false);
  const links = [
    { href: "https://thing.vercel.app/", text: "here", visible: true },
    { href: "https://github.com/someone/thing/issues", text: "Demo", visible: true },
    { href: "http://127.0.0.1/", text: "Live demo", visible: true },
  ];
  assert.deepEqual(demoLinks(links), ["https://thing.vercel.app/"]);
});

test("the applicant is greeted by name only when the title gives a clean one", () => {
  assert.equal(projectName("PitchText: proposals by text", "https://pitchtext.vercel.app/"), "PitchText");
  assert.equal(projectName("Get your pitch | PitchText", "https://pitchtext.vercel.app/"), "PitchText");
  assert.equal(projectName("Hack-mas 2026 | Fly.io \u00b7 Fly", "https://fly.io/hackmas"), "Hack-mas");
  assert.equal(projectName("Ledgerly", "http://fixtures.test/untestable-bad"), "Ledgerly");
  for (const title of ["", "Home", "Just a moment...", "Click here to win a free prize now", "x".repeat(200), "<script>alert(1)</script>", "evil.com", "404"]) {
    assert.equal(projectName(title, "https://a.example/"), undefined, title);
  }
});

test("checks left out for the same reason are said once", () => {
  const why = "I only looked, so I did not type or press anything";
  const checks = { stuck: "not_tested", all_clear: "not_tested", untestable: "found", leftovers: "not_found" } as const;
  assert.deepEqual(untestedLines(checks, { stuck: why, all_clear: why }), [`Asking for the same thing again and passing nonsense: ${why}.`]);
  assert.deepEqual(untestedLines(checks, { stuck: why }), [`Asking for the same thing again: ${why}.`, "Passing nonsense: not tried."]);
});
