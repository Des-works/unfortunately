import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";
import { createAsides } from "../src/site/asides.ts";
import { createSite } from "../src/site/server.ts";
import { testAllowance } from "../src/test-allowance.ts";

let fixtures: Fixtures;
let site: ReturnType<typeof createSite>;
let base = "";
let dataDir = "";

before(async () => {
  fixtures = await startFixtures();
  dataDir = await mkdtemp(join(tmpdir(), "uf-page-"));
  site = createSite({ dataDir, test: testAllowance({ hosts: { "fixtures.test": fixtures.port } }), rate: { max: 100, windowMs: 60_000 } });
  await new Promise<void>((done) => site.server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(site.server.address() as AddressInfo).port}`;
});
after(async () => {
  site.server.closeAllConnections();
  site.server.close();
  await fixtures.close();
  await rm(dataDir, { recursive: true, force: true });
});

const get = async (path: string) => (await fetch(base + path)).text();
async function send(fields: Record<string, string>): Promise<{ where: string; letter: string }> {
  const r = await fetch(`${base}/review`, { method: "POST", redirect: "manual", body: new URLSearchParams(fields) });
  const where = r.headers.get("location")!;
  await site.idle();
  return { where, letter: await get(where) };
}

test("the form name is under the letterhead, and both saved letters can be read", async () => {
  const home = await get("/");
  assert.match(home, /<p class="form-no">Form U-1: Unfortunately<\/p>\n<p class="what">The agent that writes your rejection letter before the judges do\.<\/p>/);
  assert.match(home, /<title>[^<]*Unfortunately/);
  assert.match(home, /href="\/hackathon">the letter we wrote to this hackathon/);
  const hackathon = await get("/hackathon");
  assert.match(hackathon, /The letter we wrote to this hackathon/);
  assert.match(hackathon, /read on \d{1,2} \w+ 2026/);
  assert.match(hackathon, /Dear Hack-mas,/);
  assert.match(await get("/example"), /Dear GiftWrite,/);
});

test("a visitor sees no history, except through look again on their own letter", { timeout: 400_000 }, async () => {
  const link = "http://fixtures.test/leftovers-bad";
  const first = await send({ link });
  assert.doesNotMatch(first.letter, /Since my last letter/);
  // Somebody else, or the same person from the front page: nothing about earlier visits.
  assert.doesNotMatch((await send({ link })).letter, /Since my last letter/);
  const id = first.where.split("/")[2]!;
  assert.match(first.letter, new RegExp(`name="again" value="${id}"`));
  assert.match((await send({ link, again: id })).letter, /Since my last letter[\s\S]*Not fixed: Leftover template text/);
  // A letter for another link opens nothing, and neither does a made up name.
  assert.doesNotMatch((await send({ link: "http://fixtures.test/plain-clean", again: id })).letter, /Since my last letter/);
  assert.doesNotMatch((await send({ link, again: "AAAAAAAAAAAAAAAA" })).letter, /Since my last letter/);
});

test("asides follow real steps and are ten seconds apart", () => {
  const aside = createAsides();
  assert.equal(aside("Opened https://example.com/ on a laptop screen.", 0), undefined);
  assert.match(aside("Read and scrolled the first page.", 1000)!, /scrolling/);
  assert.equal(aside("Followed a link to https://example.com/a.", 10_999), undefined);
  assert.match(aside("Followed a link to https://example.com/b.", 11_000)!, /corridor/);
});
