// One bad and one good page for each thing a judge meets by only looking.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isErrorPage, linksToTry, templateTitle } from "../src/checks/visit.ts";
import { composeLetter, letterText } from "../src/letter.ts";
import { run } from "../src/runner.ts";
import { testAllowance } from "../src/test-allowance.ts";
import type { TestHooks } from "../src/test-allowance.ts";
import type { Check, RunResult } from "../src/types.ts";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";

let fixtures: Fixtures;
let hooks: TestHooks;
let outDir: string;

before(async () => {
  fixtures = await startFixtures();
  hooks = testAllowance({
    hosts: { "fixtures.test": fixtures.port },
    resolve: async () => { throw new Error("no such name"); },
  });
  outDir = await mkdtemp(join(tmpdir(), "uf-"));
});
after(async () => {
  await fixtures.close();
  await rm(outDir, { recursive: true, force: true });
});

const look = (path: string) => run({ url: `http://fixtures.test/${path}`, mode: "look", outDir, test: hooks });
const seen = (r: RunResult, check: Check) => r.evidence.filter((e) => e.check === check).map((e) => e.seen_text);
const why = (r: RunResult) => JSON.stringify({ notes: r.notes, seen: r.evidence.map((e) => e.seen_text), steps: r.steps.map((s) => s.action) });
const shot = async (r: RunResult, check: Check) => (await stat(join(outDir, r.run_id, r.evidence.find((e) => e.check === check)!.screenshot))).size;

test("links that answer 404, 500 or not at all are reasons, with a screenshot of the error", async () => {
  const r = await look("links-bad");
  const found = seen(r, "broken_link");
  assert.equal(found.length, 3, why(r));
  assert.match(found.join("\n"), /"Live demo" goes to http:\/\/fixtures\.test\/gone which answered 404/);
  assert.match(found.join("\n"), /"Pricing" goes to \S+ which answered 500/);
  assert.match(found.join("\n"), /"Elsewhere" goes to http:\/\/nowhere\.test\/x which did not answer, twice/);
  assert.ok(await shot(r, "broken_link") > 1000);
  const text = letterText(r, await composeLetter(r));
  assert.match(text, /\[ STAMP: DECLINED, WITH REGRET \]/);
  assert.match(text, /To appeal: Point "Live demo" at a page that answers, or remove it\. It now goes to http:\/\/fixtures\.test\/gone/);
});

test("a sign in answer, a rate limit, a bot wall and a working 404 are not broken", async () => {
  const r = await look("links-good");
  assert.equal(r.checks.broken_link, "not_found", why(r));
  assert.equal(r.evidence.length, 0, why(r));
});

test("a picture that did not load is a reason; good, guarded and sizeless ones are not", async () => {
  const bad = await look("picture-bad");
  assert.match(seen(bad, "broken_picture")[0] ?? "", /missing\.png \(labelled "Our stall"\) answered 404/, why(bad));
  assert.ok(bad.evidence[0]!.box && await shot(bad, "broken_picture") > 1000);
  const good = await look("picture-good");
  assert.equal(good.checks.broken_picture, "not_found", why(good));
});

test("too wide for a phone, or cut off on one, is a reason; scrolling boxes and drawers are not", async () => {
  const wide = await look("phone-bad");
  assert.match(seen(wide, "phone_layout")[0] ?? "", /the page is \d{3} px wide on a 390 px phone screen; first past the edge: <div>/, why(wide));
  assert.equal(wide.evidence[0]!.size, "phone");
  const cut = await look("phone-cut");
  assert.match(seen(cut, "phone_layout")[0] ?? "", /"Stock Book for every market trader" runs \d+ px past the edge/, why(cut));
  const good = await look("phone-good");
  assert.equal(good.checks.phone_layout, "not_found", why(good));
});

test("a template's title and no share tags are small things and never earn an Unfortunately", async () => {
  const bad = await look("head-bad");
  assert.deepEqual(seen(bad, "default_name"), ["Vite App"], why(bad));
  assert.deepEqual(seen(bad, "share_preview"), ['tab title "Vite App"; no og:title and no og:image']);
  const letter = await composeLetter(bad);
  assert.equal(letter.outcome, "minor");
  assert.doesNotMatch(letterText(bad, letter), /Unfortunately,/);
  const good = await look("head-good");
  assert.equal(good.evidence.length, 0, why(good));
});

test("a screen still empty after ten seconds, twice, is a reason; a slow start is not", async () => {
  const bad = await look("blank-bad");
  assert.equal(bad.kind, "never_loaded", why(bad));
  assert.equal(seen(bad, "blank_start").length, 1, why(bad));
  assert.equal((await composeLetter(bad)).outcome, "declined");
  const good = await look("blank-good");
  assert.equal(good.checks.blank_start, "not_found", why(good));
});

test("worst first, and three at most", async () => {
  const base = await look("head-bad");
  const e = base.evidence[0]!;
  const many: RunResult = { ...base, evidence: (["share_preview", "broken_picture", "leftovers", "broken_link"] as const).map((check) => ({ ...e, check, rule: "x" })) };
  const letter = await composeLetter(many);
  assert.deepEqual(letter.reasons.map((r) => r.title), ["A link that leads nowhere", "Leftover template text", "A picture that did not load"]);
});

test("which links are opened, and which answers count", () => {
  const link = (href: string, text = "") => ({ href, text, visible: true });
  const picked = linksToTry([
    link("http://site.example/about"), link("http://site.example/#top"), link("http://site.example/logout"),
    link("https://www.linkedin.com/in/x"), link("https://site.example/cdn-cgi/l/email-protection"),
    link("https://github.com/a/b", "Code"), link("https://thing.vercel.app/", "Open"), link("http://127.0.0.1/x"),
  ], "http://site.example/");
  assert.deepEqual(picked.map((p) => p.kind), ["demo", "code", "same"]);
  assert.ok(isErrorPage("Page not found · GitHub"));
  assert.ok(!isErrorPage("Just a moment... checking your browser"));
  assert.ok(templateTitle("Create Next App") && templateTitle("Vite + React + TS"));
  assert.ok(!templateTitle("Document Signer") && !templateTitle("Vite | Next Generation Frontend Tooling"));
});
