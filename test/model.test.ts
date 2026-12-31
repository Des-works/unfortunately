// The model client against a local stand-in: the Gemini shape, the fallback
// inside one time limit, and the daily count.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { chatModel, DaySpent } from "../src/model.ts";

type Seen = { url: string; body: Record<string, any> };
/** Status to answer with for each model; "hang" never answers. */
let mood: Record<string, number | "hang"> = {};
let seen: Seen[] = [];
/** The limit a 429 names, if any. */
let dayWord = "";

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  seen.push({ url: req.url!, body });
  const name = /models\/([^:]+):/.exec(req.url!)?.[1] ?? body.model;
  const status = mood[name] ?? 200;
  if (status === "hang") return;
  if (status !== 200) return void res.writeHead(status).end(JSON.stringify({ error: { quotaId: status === 429 ? dayWord : "" } }));
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    candidates: [{ content: { parts: [{ text: "hidden", thought: true }, { text: `{"by":"${name}"}` }] } }],
    usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2, thoughtsTokenCount: 1 },
  }));
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
after(() => {
  server.closeAllConnections();
  server.close();
});
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/gateway/v1beta`;
const ask = { system: "be a judge", text: "the page", timeoutMs: 2000 };
const reset = (moods: typeof mood = {}) => {
  mood = moods;
  seen = [];
};

test("a v1beta base is spoken to as generateContent, with the JPEG and nothing extra", async () => {
  reset();
  const out = await chatModel(base, "a").ask({ ...ask, image: Buffer.from("jpeg") });
  assert.equal(out.text, `{"by":"a"}`);
  assert.deepEqual(out.usage, { prompt_tokens: 7, completion_tokens: 3 });
  assert.equal(seen[0]!.url, "/gateway/v1beta/models/a:generateContent");
  assert.deepEqual(seen[0]!.body, {
    systemInstruction: { parts: [{ text: "be a judge" }] },
    contents: [{ role: "user", parts: [{ text: "the page" }, { inlineData: { mimeType: "image/jpeg", data: Buffer.from("jpeg").toString("base64") } }] }],
    generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: "low" } },
  });
});

test("429, 5xx and a timeout each move on to the next model", async () => {
  for (const bad of [429, 500, 503, "hang"] as const) {
    reset({ a: bad });
    const out = await chatModel(base, "a, b, z").ask({ ...ask, timeoutMs: 1000 });
    assert.equal(out.text, `{"by":"b"}`, String(bad));
    assert.equal(seen.length, 2);
  }
});

test("a refused request is not repeated on another model", async () => {
  reset({ a: 400 });
  await assert.rejects(chatModel(base, "a,b").ask(ask), /answered 400/);
  assert.equal(seen.length, 1);
});

test("when all fail the last failure is told, inside the one time limit", async () => {
  reset({ a: "hang", b: "hang" });
  const started = Date.now();
  await assert.rejects(chatModel(base, "a,b,z").ask({ ...ask, timeoutMs: 500 }), { name: "TimeoutError" });
  assert.equal(seen.length, 2);
  assert.ok(Date.now() - started < 900);
});

test("a model at its daily count is passed over, and the count starts again at Pacific midnight", async () => {
  reset();
  let now = new Date("2026-12-30T07:00:00Z"); // still the 29th in California
  const model = chatModel(base, "a,b,z", { dailyLimit: 1, now: () => now });
  assert.equal((await model.ask(ask)).text, `{"by":"a"}`);
  assert.equal((await model.ask(ask)).text, `{"by":"b"}`);
  await assert.rejects(model.ask(ask), DaySpent);
  assert.equal(seen.length, 2);
  now = new Date("2026-12-30T09:00:00Z");
  assert.equal((await model.ask(ask)).text, `{"by":"a"}`);
});

test("the last model is left time when those ahead of it hang", async () => {
  reset({ a: "hang", b: "hang" });
  const out = await chatModel(base, "a,b,c,z").ask({ ...ask, timeoutMs: 1000 });
  assert.equal(out.text, `{"by":"c"}`);
  assert.deepEqual(seen.map((s) => /models\/([^:]+):/.exec(s.url)![1]), ["a", "c"]);
});

test("the last model takes the second look only and writes nothing", async () => {
  reset();
  assert.equal((await chatModel(base, "a,b,c").ask({ ...ask, spare: true })).text, `{"by":"c"}`);
  reset({ a: 429, b: 503 });
  await assert.rejects(chatModel(base, "a,b,c").ask(ask));
  assert.equal(seen.length, 2);
});

test("a busy model gets one more try after a short wait, inside the time limit", async () => {
  reset({ a: 503, b: 503 });
  const model = chatModel(base, "a,b,z", { retryWaitMs: 50 });
  setTimeout(() => (mood = {}), 20);
  assert.equal((await model.ask({ ...ask, timeoutMs: 20_000 })).text, `{"by":"b"}`);
  assert.equal(seen.length, 3);
  reset({ a: 503, b: 503 });
  await assert.rejects(model.ask({ ...ask, timeoutMs: 20_000 }), { name: "Unwell" });
  assert.equal(seen.length, 3);
});

test("the day is only called spent when the service or our count says so", async () => {
  reset({ a: 429, b: 429 }); // no word of a daily limit: busy, not spent
  await assert.rejects(chatModel(base, "a,b,z").ask(ask), { name: "Unwell" });
  reset({ a: 429, b: 429 });
  dayWord = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
  await assert.rejects(chatModel(base, "a,b,z").ask(ask), DaySpent);
  reset({ a: 429, b: 503 });
  await assert.rejects(chatModel(base, "a,b,z").ask(ask), { name: "Unwell" });
  dayWord = "";
});
