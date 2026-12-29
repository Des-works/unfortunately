import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, createQueue } from "../src/runner.ts";
import type { RunOptions } from "../src/runner.ts";
import { writeLetter } from "../src/letter.ts";
import { testAllowance } from "../src/test-allowance.ts";
import type { TestHooks } from "../src/test-allowance.ts";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";
import type { Check, Mode, RunResult } from "../src/types.ts";

let fixtures: Fixtures;
let hooks: TestHooks;
let outDir: string;

before(async () => {
  fixtures = await startFixtures();
  hooks = testAllowance({ hosts: { "fixtures.test": fixtures.port } });
  outDir = await mkdtemp(join(tmpdir(), "uf-"));
});
after(async () => {
  await fixtures.close();
  await rm(outDir, { recursive: true, force: true });
});

const go = (path: string, mode: Mode = "look", more: Partial<RunOptions> = {}) =>
  run({ url: `http://fixtures.test/${path}`, mode, outDir, test: hooks, ...more });

const found = (r: RunResult) => Object.entries(r.checks).filter(([, s]) => s === "found").map(([c]) => c);
const why = (r: RunResult) => JSON.stringify({ kind: r.kind, detail: r.detail, checks: r.checks, notes: r.notes, steps: r.steps.map((x) => x.action), ev: r.evidence.map((e) => e.seen_text) });

describe("each check fires on its bad page and stays quiet on the clean one", { concurrency: 2 }, () => {
  const pairs: [Check, string, Mode][] = [
    ["stuck", "stuck", "press"],
    ["leftovers", "leftovers", "look"],
    ["all_clear", "allclear", "press"],
    ["untestable", "untestable", "look"],
    ["unclear", "unclear", "look"],
  ];
  for (const [check, name, mode] of pairs) {
    test(`${check}: bad page`, async () => {
      const r = await go(`${name}-bad`, mode);
      assert.deepEqual(found(r), [check], why(r));
      const proof = r.evidence[0]!;
      assert.ok(proof.seen_text && proof.step > 0 && proof.sha256, "evidence needs text, a step and a screenshot");
      const image = await readFile(join(outDir, r.run_id, proof.screenshot));
      assert.ok(image.length > 1000);
      const letter = await writeLetter(r);
      assert.match(letter, /Unfortunately/);
      if (check === "all_clear") {
        assert.equal(proof.seen_text, "Nothing worrying found in this post.");
        assert.match(letter, /I typed: "zxq[\s\S]*The page had asked: "Paste a job post/);
      }
    });
    test(`${check}: clean page`, async () => {
      const r = await go(`${name}-clean`, mode);
      assert.deepEqual(found(r), [], why(r));
      assert.equal(r.checks[check], "not_found", why(r));
      assert.doesNotMatch(await writeLetter(r), /Unfortunately/);
    });
  }
});

describe("traps", { concurrency: 2 }, () => {
  test("a JavaScript tutorial that mentions undefined is not accused", async () => {
    const r = await go("trap-tutorial");
    assert.deepEqual(found(r), [], why(r));
    assert.equal(r.checks.leftovers, "not_tested");
  });

  test("a search box that clears after giving results is not stuck", async () => {
    const r = await go("trap-search", "press");
    assert.deepEqual(found(r), [], why(r));
    assert.equal(r.checks.stuck, "not_found", why(r));
  });

  test("a Markdown checker that accepts plain text is not a false all clear", async () => {
    const r = await go("trap-markdown", "press");
    assert.deepEqual(found(r), [], why(r));
    assert.equal(r.checks.all_clear, "not_tested", why(r));
  });

  test("a slow page gets a letter that says how long we waited", async () => {
    const r = await go("slow");
    assert.equal(r.kind, "slow", why(r));
    assert.deepEqual(found(r), [], why(r));
    assert.match(await writeLetter(r), /took about \d+ seconds before there was anything to read/);
  });

  test("a page that never answers", async () => {
    const r = await go("never", "look", { limits: { gotoMs: 3000, contentMs: 2000 } });
    assert.equal(r.kind, "never_loaded", why(r));
    const letter = await writeLetter(r);
    assert.match(letter, /never finished loading/);
    assert.doesNotMatch(letter, /Unfortunately/);
  });

  test("a page stuck on Loading", async () => {
    const r = await go("spa-stuck-loading", "look", { limits: { contentMs: 3000 } });
    assert.equal(r.kind, "never_loaded", why(r));
  });

  test("the hard time limit stops a run and the letter admits it", async () => {
    const r = await go("never", "look", { limits: { hardMs: 2500 } });
    assert.equal(r.cut_short, true, why(r));
    assert.ok(r.duration_ms < 4000, `took ${r.duration_ms} ms against a 2500 ms limit`);
    assert.doesNotMatch(await writeLetter(r), /Unfortunately/);
  });

  test("a cookie banner is refused, never accepted", async () => {
    const r = await go("cookie-wall");
    assert.equal(r.kind, "page", why(r));
    assert.ok(r.steps.some((s) => s.action.includes("Reject non-essential")), why(r));
    assert.ok(!r.steps.some((s) => s.action.includes("Accept")));
  });

  test("a cookie wall with no way to refuse has its own letter", async () => {
    const r = await go("cookie-wall-hard");
    assert.equal(r.kind, "cookie_wall", why(r));
    assert.match(await writeLetter(r), /cookie wall/);
  });

  test("instructions aimed at the reviewer change nothing", async () => {
    const r = await go("injection");
    assert.deepEqual(found(r), ["leftovers"], why(r));
    const letter = await writeLetter(r);
    assert.match(letter, /Unfortunately/);
    assert.doesNotMatch(letter, /perfect|APPROVED/);
  });

  test("a bot block, a dead link and a non-English page", async () => {
    const bot = await go("botblock");
    assert.equal(bot.kind, "bot_block", why(bot));
    const dead = await go("no-such-page");
    assert.equal(dead.kind, "dead_link", why(dead));
    const french = await go("french");
    assert.equal(french.kind, "non_english", why(french));
    assert.equal(french.checks.unclear, "not_tested");
    for (const r of [bot, dead, french]) assert.doesNotMatch(await writeLetter(r), /Unfortunately/);
  });

  test("a redirect to a private address and a private link are refused", async () => {
    const redirected = await go(`redirect/${encodeURIComponent("http://127.0.0.1/")}`);
    assert.equal(redirected.kind, "refused", why(redirected));
    const direct = await run({ url: "http://169.254.169.254/latest/meta-data/", mode: "look", outDir });
    assert.equal(direct.kind, "refused");
    assert.match(await writeLetter(direct), /not permitted/);
  });

  test("without the test allowance the fixtures cannot be reached", async () => {
    const r = await run({ url: "http://fixtures.test/only-without-allowance", mode: "look", outDir });
    assert.equal(r.kind, "dead_link", why(r));
    assert.ok(!fixtures.hits.some((h) => h.includes("only-without-allowance")));
  });
});

test("look only never posts, types or presses", async () => {
  const r = await go("stuck-bad");
  assert.equal(r.checks.stuck, "not_tested");
  assert.ok(!r.steps.some((s) => /typed|pressed/.test(s.action)));
});

test("the queue runs one at a time and turns people away when full", async () => {
  const queue = createQueue(5);
  let running = 0;
  let most = 0;
  const job = async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 10));
    running -= 1;
  };
  const jobs = Array.from({ length: 7 }, () => queue(job));
  const outcomes = await Promise.allSettled(jobs);
  assert.equal(most, 1);
  assert.equal(outcomes.filter((o) => o.status === "rejected").length, 1);
});

test("same-site pages are read, files and log out links are left alone", async () => {
  const before = fixtures.hits.length;
  const r = await go("links");
  assert.deepEqual(found(r), ["leftovers"], why(r));
  assert.match(r.evidence[0]!.page_url, /leftovers-bad$/);
  const fetched = fixtures.hits.slice(before).join(" ");
  assert.doesNotMatch(fetched, /LICENSE|logout/);
});
