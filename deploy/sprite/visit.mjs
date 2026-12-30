// On the control: one visit through the runner, from the shell. Prints the letter.
// Exits 1 if the runner could not be used or could not be restored afterwards.
//   node deploy/sprite/visit.mjs <link> [visitor|owner] [look|press]
import { modelFromEnv } from "../../src/model.ts";
import { remoteFromEnv } from "../../src/remote.ts";
import { review } from "../../src/store.ts";

const [url, origin = "owner", mode = "look"] = process.argv.slice(2);
const remote = remoteFromEnv();
const started = Date.now();
const filed = await review({ url, origin, mode, dataDir: process.env.UF_DATA, model: modelFromEnv(), runner: remote.run });
const seconds = (Date.now() - started) / 1000;
await remote.settled();
console.log(JSON.stringify(filed.letter, null, 1));
console.log(`kind ${filed.kind}, ${seconds.toFixed(1)} s to the letter, runner looked for ${(filed.duration_ms / 1000).toFixed(1)} s`);
console.log(`restore afterwards: ${remote.lastClosed() ?? "done"}`);
process.exit(filed.kind === "closed" || filed.kind === "crashed" || remote.lastClosed() ? 1 : 0);
