import { CHECKS } from "../src/types.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";
import { createRemote } from "../src/remote.ts";
import { readCheckpoints } from "../src/runner-service.ts";
import type { RemoteOptions } from "../src/remote.ts";
import { createSite } from "../src/site/server.ts";
import type { SiteOptions } from "../src/site/server.ts";
import { BadReply, readImages, readResult } from "../src/wire.ts";

let fixtures: Fixtures;
const children = new Set<ChildProcess>();
const servers = new Set<Server>();
const made: string[] = [];

before(async () => { fixtures = await startFixtures(); });
after(async () => {
  for (const c of children) c.kill();
  for (const s of servers) { s.closeAllConnections(); s.close(); }
  await fixtures.close();
  for (const dir of made) await rm(dir, { recursive: true, force: true });
});

const listen = async (server: Server) => {
  servers.add(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

/** One connection per request, so that any still open afterwards is the server's doing. */
function once(url: string, form?: Record<string, string>): Promise<{ status: number; location: string; body: string }> {
  return new Promise((done, fail) => {
    const req = request(url, { agent: false, method: form ? "POST" : "GET", headers: form ? { "content-type": "application/x-www-form-urlencoded" } : {} }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => done({ status: res.statusCode!, location: String(res.headers.location ?? ""), body }));
    });
    req.on("error", fail);
    req.end(form ? new URLSearchParams(form).toString() : undefined);
  });
}

/** A real second process. */
function startRunner(port: number, rule: "yes" | "no", markFile: string, onRestore: (id: string) => void = () => {}): Promise<{ child: ChildProcess; port: number }> {
  const script = fileURLToPath(new URL("./runner-child.ts", import.meta.url));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", script, String(fixtures.port), String(port), rule, markFile], { stdio: ["ignore", "pipe", "inherit"] });
  children.add(child);
  return new Promise((done, fail) => {
    child.once("exit", (code) => fail(new Error(`runner exited ${code}`)));
    child.stdout!.on("data", (d) => {
      for (const line of String(d).trim().split("\n")) {
        const id = /^restore (\S+)/.exec(line)?.[1];
        if (id) onRestore(id);
        else if (/^\d+$/.test(line)) done({ child, port: Number(line) });
      }
    });
  });
}
const stop = (child: ChildProcess) => new Promise<void>((done) => {
  children.delete(child);
  child.once("exit", () => done());
  child.kill();
});

/** A marker file standing in for the runner's disk. */
async function disk(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "uf-disk-"));
  made.push(dir);
  return join(dir, "uf-mark");
}

type Fault = "" | "no restart" | "disk kept";

/** Two processes. The test plays the Sprite: a restore rolls the disk back and restarts the runner. */
async function split(rule: "yes" | "no" = "yes", more: Partial<RemoteOptions> = {}, extra: Partial<SiteOptions> = {}) {
  const markFile = await disk();
  const restores: string[] = [];
  const state: { fault: Fault } = { fault: "" };
  const onRestore = async (id: string) => {
    restores.push(id);
    if (state.fault === "no restart") return;
    await stop(runner.child);
    if (state.fault !== "disk kept") await rm(markFile, { force: true });
    runner = await startRunner(port, rule, markFile, onRestore);
  };
  let runner = await startRunner(0, rule, markFile, onRestore);
  const port = runner.port;
  const remote = createRemote({ runnerUrl: `http://127.0.0.1:${port}`, checkpoint: "v7", resetTimeoutMs: 15_000, ...more });
  const dataDir = await mkdtemp(join(tmpdir(), "uf-split-"));
  made.push(dataDir);
  const site = createSite({ dataDir, remote, rate: { max: 100, windowMs: 60_000 }, ...extra });
  const base = await listen(site.server);
  const post = (link: string) => fetch(`${base}/review`, { method: "POST", redirect: "manual", body: new URLSearchParams({ link }) });
  const close = async () => {
    await site.idle();
    site.server.closeAllConnections();
    site.server.close();
    await stop(runner.child);
  };
  return { site, base, post, dataDir, restores, state, remote, port, markFile, close };
}

test("control and runner as two processes: steps, letter, screenshot, restore, then silence", { timeout: 180_000 }, async () => {
  const s = await split();
  // The control's own process may not open the test pages at all: only the runner can.
  const where = (await once(`${s.base}/review`, { link: "http://fixtures.test/leftovers-bad" })).location;
  const stream = (await once(`${s.base}${where}/events`)).body;
  assert.match(stream, /Opened http:\/\/fixtures\.test\/leftovers-bad/);
  assert.match(stream, /event: done/);
  await s.site.idle();
  const letter = (await once(s.base + where)).body;
  assert.match(letter, /class="tag proven"/);
  const shot = /href="([^"]+\.jpg)"/.exec(letter)![1]!;
  assert.equal((await once(s.base + shot)).status, 200);
  // Restored before the first visitor, and again after the run.
  assert.equal(s.restores.length, 2);
  assert.deepEqual(s.restores, ["v7", "v7"]);
  // The marker written before the visit went with the restore.
  await assert.rejects(readFile(s.markFile, "utf8"));

  // Idle: no timer, no stream, no connection left between the two or to us.
  await new Promise((done) => setTimeout(done, 1500));
  const connections = await new Promise<number>((done) => s.site.server.getConnections((_, n) => done(n)));
  assert.equal(connections, 0, "connections still open to the site");
  const left = process.getActiveResourcesInfo().filter((r) => r === "Timeout");
  assert.equal(left.length, 0, String(process.getActiveResourcesInfo()));
  assert.doesNotMatch(await readFile(new URL("../public/app.js", import.meta.url), "utf8"), /setInterval|setTimeout/);
  await s.close();
});

for (const [name, rule, more, fault, why] of [
  ["without the network rule", "no", {}, "", /network rule on the second machine is missing/],
  ["when no new boot name appears", "yes", { resetTimeoutMs: 3000 }, "no restart", /cannot be reset between visitors/],
  ["when the marker survives the restart", "yes", {}, "disk kept", /cannot be reset between visitors/],
  ["when the named checkpoint is not clean", "yes", { checkpoint: "v6" }, "", /cannot be reset between visitors/],
  ["with no clean checkpoint named", "yes", { checkpoint: undefined }, "", /cannot be reset between visitors/],
  ["when the runner is not there", "yes", { runnerUrl: "http://127.0.0.1:1" }, "", /did not answer/],
] as const) {
  test(`visitor links are refused ${name}, and the page says so`, { timeout: 120_000 }, async () => {
    const s = await split(rule, more);
    s.state.fault = fault;
    const breakRestore = fault !== "" || ("checkpoint" in more && more.checkpoint !== undefined);
    const hits = fixtures.hits.length;
    let r = await s.post("http://fixtures.test/plain-clean");
    // A restore that fails is only found out once it is tried, so the first link gets a letter.
    if (breakRestore) {
      assert.equal(r.status, 303);
      const where = r.headers.get("location")!;
      await s.site.idle();
      assert.match(await (await fetch(s.base + where)).text(), /Not open for visitors/);
      r = await s.post("http://fixtures.test/plain-clean?again=1");
    }
    assert.equal(r.status, 503);
    assert.match(await r.text(), why);
    assert.equal(fixtures.hits.length, hits, "the link was not opened");
    assert.match(await (await fetch(s.base)).text(), why);
    await s.close();
  });
}

test("the runner restores only its own clean checkpoint, and never during a visit", { timeout: 120_000 }, async () => {
  const asked: string[] = [];
  const { child, port } = await startRunner(0, "yes", await disk(), (id) => asked.push(id));
  const send = (path: string, body: object) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: JSON.stringify(body) });
  for (const id of ["v7; rm -rf /", "../v7", "--help", 7, undefined]) assert.equal((await send("/restore", { id })).status, 400);
  assert.equal((await send("/restore", { id: "v6" })).status, 403);
  assert.equal((await send("/restore", { id: "v99" })).status, 403);
  assert.equal((await send("/mark", { mark: "../../etc" })).status, 400);
  const mark = "A".repeat(22);
  assert.equal((await send("/mark", { mark })).status, 200);
  const health = async () => (await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as { mark: string | null };
  assert.equal((await health()).mark, mark);
  const visit = await send("/run", { url: "http://fixtures.test/plain-clean", mode: "look", size: "laptop", run_id: "B".repeat(16) });
  assert.equal((await send("/restore", { id: "v7" })).status, 409);
  assert.equal((await send("/mark", { mark })).status, 409);
  await visit.text();
  assert.deepEqual(asked, []);
  assert.equal((await send("/restore", { id: "v7" })).status, 202);
  // Taken: no visit starts on a machine about to be rolled back.
  assert.equal((await send("/run", { url: "http://fixtures.test/plain-clean", mode: "look", size: "laptop", run_id: "C".repeat(16) })).status, 409);
  await new Promise((done) => setTimeout(done, 500));
  assert.deepEqual(asked, ["v7"]);
  await stop(child);
});

test("the checkpoint list is read as a Sprite gives it", () => {
  const given = '{"checkpoints":[{"id":"cp:x:v7","local_id":"v7","name":"clean"},{"id":"cp:x:v6","local_id":"v6","name":""}]}';
  assert.deepEqual(readCheckpoints(given), [{ id: "v7", comment: "clean" }, { id: "v6", comment: "" }]);
  assert.deepEqual(readCheckpoints('[{"id":"v1","comment":"clean"}]'), [{ id: "v1", comment: "clean" }]);
  assert.deepEqual(readCheckpoints("{}"), []);
});

test("the runner takes one well formed link and nothing else", { timeout: 60_000 }, async () => {
  const { child, port } = await startRunner(0, "yes", await disk());
  const send = (body: string) => fetch(`http://127.0.0.1:${port}/run`, { method: "POST", body });
  assert.equal((await send("x".repeat(10_000))).status, 400);
  assert.equal((await send("{}")).status, 400);
  assert.equal((await send(JSON.stringify({ url: "https://a.example", mode: "look", size: "laptop", run_id: "../../../../etc" }))).status, 400);
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 404);
  await stop(child);
});

test("what the runner sends is rebuilt and checked, never passed on", () => {
  const ours = { run_id: "AAAAAAAAAAAAAAAA", url: "https://example.org/", origin: "visitor" as const, mode: "look" as const, size: "laptop" as const, at: "2026-12-30T10:00:00.000Z" };
  const good = {
    kind: "page", detail: "", checks: { ...Object.fromEntries(CHECKS.map((c) => [c, "not_tested"])), stuck: "not_tested", all_clear: "not_tested", untestable: "not_found", leftovers: "found" }, notes: {},
    evidence: [{ id: "ev_1", check: "leftovers", rule: "todo", step: 1, action: "a", page_url: "https://example.org/?k=1", seen_text: "TODO: x".repeat(200), screenshot: "../../x.jpg" }],
    steps: [], visited: [], demo_links: [], waited_ms: 1, duration_ms: 1,
    run_id: "evil", url: "https://evil.example/", origin: "owner", extra: "<script>",
  };
  const out = readResult(good, ours, new Map());
  assert.equal(out.run_id, ours.run_id);
  assert.equal(out.origin, "visitor");
  assert.equal(out.url, ours.url);
  assert.equal(out.evidence[0]!.screenshot, "");
  assert.equal(out.evidence[0]!.page_url, "https://example.org/");
  assert.ok(out.evidence[0]!.seen_text.length < 320);
  assert.ok(!("extra" in out));
  for (const bad of [
    { ...good, kind: "praise" }, { ...good, checks: {} }, { ...good, evidence: [{ ...good.evidence[0], id: "../x" }] },
    { ...good, evidence: Array(50).fill(good.evidence[0]) }, { ...good, demo_links: ["http://10.0.0.1/"] }, { ...good, waited_ms: "soon" }, null,
  ]) assert.throws(() => readResult(bad, ours, new Map()), BadReply);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString("base64");
  assert.equal(readImages({ "ev_1.jpg": jpeg }).size, 1);
  for (const bad of [{ "letter.json": jpeg }, { "../ev_1.jpg": jpeg }, { "ev_1.jpg": Buffer.from("<svg/>").toString("base64") }]) {
    assert.throws(() => readImages(bad), BadReply);
  }
});

test("the self review is asked for from the machine itself and files one letter", { timeout: 120_000 }, async () => {
  const own = "http://fixtures.test/leftovers-bad";
  const s = await split("yes", {}, { ownEntry: own, triggerKey: "k".repeat(32) });
  const ask = (key: string) => fetch(`${s.base}/self-review`, { method: "POST", headers: { "x-uf-key": key } });
  assert.equal((await ask("")).status, 404);
  assert.equal((await ask("x".repeat(32))).status, 404);
  const done = await ask("k".repeat(32));
  assert.equal(done.status, 200);
  const { id } = await done.json() as { id: string };
  assert.match(await (await fetch(`${s.base}/cabinet`)).text(), new RegExp(`1 letter<[\\s\\S]*${id}`));
  await s.close();
});
