import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findTarget } from "../src/checks/press.ts";
import { run } from "../src/runner.ts";
import { testAllowance } from "../src/test-allowance.ts";
import type { TestHooks } from "../src/test-allowance.ts";
import type { Control, Field, Snapshot } from "../src/page-read.ts";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";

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

test("same-site frames and open shadow roots are read; hidden and foreign ones are not", async () => {
  const r = await run({ url: "http://fixtures.test/frames", mode: "look", outDir, test: hooks });
  const text = r.page!.lines.join("\n");
  assert.match(text, /Words from inside the frame/);
  assert.match(text, /Our partner is \[your similar project\] this season\./);
  assert.ok(r.page!.headings.includes("From inside a shadow root"));
  assert.ok(r.page!.controls.some((c) => c.type === "button" && c.text === "Try the demo"));
  assert.doesNotMatch(text, /Hidden|never drawn/);
  // The frame from another site is left alone: its words appear once, from our own frame.
  assert.equal(text.match(/Words from inside the frame/g)!.length, 1);
  assert.deepEqual(r.evidence.map((e) => e.rule).sort(), ["bracket", "lorem"]);
});

test("3D draws for the first screenshot and then stops, without stopping other animation", async () => {
  const r = await run({ url: "http://fixtures.test/webgl", mode: "look", outDir, test: hooks });
  assert.ok(r.steps.some((s) => s.action === "stopped the 3D drawing after the first screenshot"), JSON.stringify(r.steps));
  const text = r.page!.lines.join("\n");
  assert.match(text, /The 3D drawing has stopped\./);
  assert.match(text, /Other animation is still running\./);
  assert.ok((await stat(join(outDir, r.run_id, r.page!.screenshot))).size > 1000);
});

test("Submit is pressed in press mode when a plain text box is the only field", async () => {
  const r = await run({ url: "http://fixtures.test/submit-stuck", mode: "press", outDir, test: hooks });
  assert.equal(r.checks.stuck, "found", JSON.stringify({ notes: r.notes, steps: r.steps.map((s) => s.action) }));
});

test("Submit is left alone when there is anything else to fill in", () => {
  const box: Field = { id: "f", tag: "textarea", type: "textarea", label: "Your idea", value: "", required: true, visible: true, valid: true, sensitive: false, formId: "0" };
  const submit: Control = { id: "b", text: "Submit", visible: true, formId: "0", afterField: "f", formTarget: "" };
  const page = (fields: Field[]) => ({ fields, buttons: [submit] }) as unknown as Snapshot;
  assert.equal(typeof findTarget(page([box]), "http://x.test/"), "object");
  assert.equal(typeof findTarget(page([box, { ...box, id: "n", tag: "input", type: "text" }]), "http://x.test/"), "string");
  assert.equal(typeof findTarget(page([{ ...box, tag: "input", type: "url" }]), "http://x.test/"), "string");
  assert.equal(typeof findTarget(page([{ ...box, sensitive: true }]), "http://x.test/"), "string");
});

test("a demo that types a blank after load is caught, and inline code is read but not accused", async () => {
  const r = await run({ url: "http://fixtures.test/late-demo", mode: "look", outDir, test: hooks });
  assert.ok(r.page!.lines.includes("Text the job."), JSON.stringify(r.page!.lines));
  assert.equal(r.page!.lines[0], "(picture: Partner: Acme)");
  assert.ok(r.page!.lines.includes("Replies are written by small-model-1, with others as backup."));
  assert.equal(r.evidence.length, 1, JSON.stringify(r.evidence.map((e) => e.seen_text)));
  assert.match(r.evidence[0]!.seen_text, /\[your similar project\]/);
  assert.ok(r.evidence[0]!.screenshot);
});

test("a line still being typed is not handed to the judge", async () => {
  const r = await run({ url: "http://fixtures.test/typing", mode: "look", outDir, test: hooks });
  const typed = r.page!.lines.filter((l) => l.startsWith("For a"));
  const whole = "For a fair price I can fix the slow checkout by Friday afternoon and show you the numbers before and after the change";
  assert.ok(typed.every((l) => l === whole), JSON.stringify(typed));
});

test("repeated values in a list are all read, so nothing is miscounted", async () => {
  const r = await run({ url: "http://fixtures.test/rounds", mode: "look", outDir, test: hooks });
  assert.equal(r.page!.lines.filter((l) => l === "8 lots").length, 3, JSON.stringify(r.page!.lines));
});
