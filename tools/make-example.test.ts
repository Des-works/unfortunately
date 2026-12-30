// Makes the example letter by really running the engine on our own bad test page.
// It runs inside the test runner because only there may the browser open a local page.
//   MODEL_BASE_URL=... MODEL_NAME=... node --test tools/make-example.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startFixtures } from "../fixtures/server.ts";
import { modelFromEnv } from "../src/model.ts";
import { review } from "../src/store.ts";
import { testAllowance } from "../src/test-allowance.ts";

test("make the example letter", { timeout: 300_000 }, async () => {
  const model = modelFromEnv();
  assert.ok(model, "set MODEL_BASE_URL and MODEL_NAME so the example shows both kinds of reason");
  const fixtures = await startFixtures();
  const dataDir = await mkdtemp(join(tmpdir(), "uf-example-"));
  try {
    const filed = await review({
      url: "http://fixtures.test/example",
      mode: "press",
      origin: "owner",
      dataDir,
      model,
      judgeTimeoutMs: 180_000,
      test: testAllowance({ hosts: { "fixtures.test": fixtures.port } }),
    });
    assert.ok(filed.letter.reasons.some((r) => r.proven), "no proven reason");
    assert.ok(filed.letter.reasons.some((r) => !r.proven), "no arguable reason");
    const target = fileURLToPath(new URL("../public/example/", import.meta.url));
    await rm(target, { recursive: true, force: true });
    const from = join(dataDir, "letters", filed.id);
    const used = new Set(filed.letter.reasons.flatMap((r) => r.receipts.map((x) => x.screenshot)).concat("letter.json"));
    for (const name of await readdir(from)) if (used.has(name)) await cp(join(from, name), join(target, name));
    console.log(`example written in ${(filed.duration_ms / 1000).toFixed(1)} s of browser time`);
  } finally {
    await fixtures.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
