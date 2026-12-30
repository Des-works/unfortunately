import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as runner from "../src/runner.ts";
import * as types from "../src/types.ts";
import { openMemory } from "../src/memory.ts";
import { startProxy } from "../src/proxy.ts";
import { testAllowance } from "../src/test-allowance.ts";
import type { TestHooks } from "../src/test-allowance.ts";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";
import type { Mode, RunResult } from "../src/types.ts";

let fixtures: Fixtures;
let hooks: TestHooks;
let outDir: string;

before(async () => {
  fixtures = await startFixtures();
  hooks = testAllowance({ hosts: { "fixtures.test": fixtures.port, "elsewhere.test": fixtures.port } });
  outDir = await mkdtemp(join(tmpdir(), "uf-"));
});
after(async () => {
  await fixtures.close();
  await rm(outDir, { recursive: true, force: true });
});

const go = (path: string, mode: Mode = "look") => runner.run({ url: `http://fixtures.test/${path}`, mode, outDir, test: hooks });
const actions = (r: RunResult) => r.steps.map((s) => s.action);
const why = (r: RunResult) => JSON.stringify({ kind: r.kind, detail: r.detail, notes: r.notes, checks: r.checks, steps: actions(r) });

test("the proxy can listen on a fixed port, so an outbound rule can name it", async () => {
  const spare = createServer();
  await new Promise<void>((done) => spare.listen(0, "127.0.0.1", done));
  const { port } = spare.address() as AddressInfo;
  await new Promise<void>((done) => spare.close(() => done()));
  const proxy = await startProxy({ port });
  assert.equal(proxy.url, `http://127.0.0.1:${port}`);
  await assert.rejects(startProxy({ port }), /EADDRINUSE/);
  await proxy.close();
});

test("only a label that plainly rejects cookies counts", () => {
  for (const yes of ["Reject all", "Decline", "Reject non-essential", "Only necessary cookies", "Essential only", "Accept essential cookies only", "Continue without accepting"]) {
    assert.ok(runner.isRefusal(yes), yes);
  }
  for (const no of ["Allow necessary and optional cookies", "Accept all", "Essential cookies", "Why are these necessary?", "Reject or accept all", "Accept essential and marketing"]) {
    assert.ok(!runner.isRefusal(no), no);
  }
});

test("a button that allows more than the essentials is never pressed", async () => {
  const r = await go("cookie-mixed");
  assert.equal(r.kind, "cookie_wall", why(r));
  assert.ok(!fixtures.hits.some((h) => h.includes("cookies-accepted")));
});

test("a banner that stays is not reported as closed", async () => {
  const r = await go("cookie-stuck");
  assert.equal(r.kind, "cookie_wall", why(r));
  assert.ok(!actions(r).some((a) => a.startsWith("closed the cookie banner")), why(r));
});

test("the second look for the button keeps the form checks", async () => {
  const r = await go("press-twins", "press");
  assert.ok(actions(r).some((a) => a.startsWith("typed")), why(r));
  assert.ok(!fixtures.hits.some((h) => h.includes("pressed-wrong")), "pressed the button of the email form");
});

test("a button that sends elsewhere is left alone, even if it changes while typing", async () => {
  for (const page of ["press-formaction", "press-swap"]) {
    const r = await go(page, "press");
    assert.equal(r.checks.stuck, "not_tested", why(r));
    assert.ok(!fixtures.hits.some((h) => h.includes("collected")), `${page} sent to another site`);
  }
});

test("a navigation without a frame yet does not throw", () => {
  const early = { isNavigationRequest: () => true, frame: () => { throw new Error("no frame yet"); } };
  assert.equal(runner.isMainNavigation(early, {}), false);
  const main = {};
  assert.equal(runner.isMainNavigation({ isNavigationRequest: () => true, frame: () => main }, main), true);
});

test("the request limit also cuts off connections already open", async () => {
  const proxy = await startProxy({ maxRequests: 1, test: hooks });
  const at = new URL(proxy.url);
  const get = (path: string) => new Promise<string>((done) => {
    const req = request({ host: at.hostname, port: at.port, path: `http://fixtures.test${path}` }, (res) => {
      res.resume();
      res.on("end", () => done(`status ${res.statusCode}`));
    });
    req.on("error", () => done("cut"));
    req.end();
  });
  const hanging = get("/never");
  await new Promise((r) => setTimeout(r, 200));
  await get("/plain-clean"); // the request over the limit
  let timer: NodeJS.Timeout | undefined;
  const open = new Promise<string>((done) => { timer = setTimeout(() => done("still open"), 2000); });
  const outcome = await Promise.race([hanging, open]);
  clearTimeout(timer);
  await proxy.close();
  assert.notEqual(outcome, "still open");
});

test("queries and fragments are stripped from any text", () => {
  assert.equal(types.scrub("see https://a.test/r?token=abc#x now"), "see https://a.test/r now");
  assert.equal(types.scrub("GET /reset?code=1 and a.test/#/me?x=2"), "GET /reset and a.test/");
  assert.equal(types.scrub("https://a.test?key=1"), "https://a.test");
  assert.equal(types.scrub("Is it and/or? C# is fine."), "Is it and/or? C# is fine.");
});

test("errors are logged as a category, never as their own words", () => {
  const error = new Error('Timeout 5000ms exceeded.\n  - fill("hunter2") at http://a.test/?token=1');
  error.name = "TimeoutError";
  assert.equal(runner.errorKind(error), "timed out");
  assert.equal(runner.errorKind(new Error("page.goto: net::ERR_CONNECTION_RESET at http://a.test/?t=1")), "network error");
  assert.equal(runner.errorKind(new Error("hunter2")), "unexpected error");
});

test("a saved run holds no query or fragment, and filled boxes are blacked out", async () => {
  const one = await go("secrets?v=hunter2", "look");
  const two = await go("secrets?v=correct-horse-battery-staple", "look");
  assert.equal(one.evidence.length, 1, why(one));
  assert.doesNotMatch(JSON.stringify(one), /hunter2|token=|#part/);
  assert.ok(one.evidence[0]!.sha256);
  assert.equal(one.evidence[0]!.sha256, two.evidence[0]!.sha256, "the box value shows in the screenshot");
});

test("a failed press records the stage and the time, and claims no press", async () => {
  const r = await go("press-readonly", "press");
  assert.ok(actions(r).some((a) => /failed while typing into the box after \d+ ms \(timed out\)/.test(a)), why(r));
  assert.ok(!actions(r).some((a) => a.startsWith("typed")), why(r));
});

test("a form that only empties itself is not called stuck", async () => {
  const r = await go("press-reset", "press");
  assert.equal(r.checks.stuck, "not_tested", why(r));
});

test("memory offers no listing by site", () => {
  const memory = openMemory(":memory:");
  assert.ok(!("bySite" in memory));
  memory.close();
});
