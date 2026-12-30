// The agent writes to itself. Only these letters go in the filing cabinet.
// UF_OWN_ENTRY=https://our.site npm run self-review [-- --schedule] [-- --press]
import { fileURLToPath } from "node:url";
import { modelFromEnv, spareOnly } from "./model.ts";
import { remoteFromEnv } from "./remote.ts";
import { review } from "./store.ts";

const own = process.env.UF_OWN_ENTRY;
if (!own) {
  console.error("Set UF_OWN_ENTRY to the public address of this project.");
  process.exitCode = 2;
} else {
  const remote = remoteFromEnv();
  const filed = await review({
    runner: remote?.run,
    url: own,
    ownEntry: own,
    mode: process.argv.includes("--press") ? "press" : "look",
    origin: process.argv.includes("--schedule") ? "schedule" : "owner",
    dataDir: process.env.UF_DATA || fileURLToPath(new URL("../data/", import.meta.url)),
    model: spareOnly(modelFromEnv()),
    onStep: (s) => console.error(`  ${s.n}. ${s.action}`),
  });
  console.log(`Filed ${filed.id}: ${filed.letter.stamp}`);
  // Stay until the runner is clean again.
  await remote?.settled();
}
