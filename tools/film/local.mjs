// A copy of the site on this machine, for filming, with our test page served by
// the site itself, as on the live one. Only the test runner may open local pages,
// so build.mjs starts this with `node --test`. Everything it writes goes to FILM_TAKE.
import { test } from "node:test";
import { createServer } from "node:http";
import { writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { modelFromEnv } from "../../src/model.ts";
import { createSite } from "../../src/site/server.ts";
import { review } from "../../src/store.ts";
import { testAllowance } from "../../src/test-allowance.ts";

const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));

test("the film's local stack", { timeout: 1_800_000 }, async () => {
  const take = process.env.FILM_TAKE;
  const model = modelFromEnv();
  if (!take || !model) throw new Error("FILM_TAKE, MODEL_BASE_URL and MODEL_NAME are needed");

  const dataDir = join(take, "data");
  let stop;
  const stopped = new Promise((done) => (stop = done));
  // Ours alone, on this machine: put the fixed page in place, or stop.
  const controls = createServer(async (req, res) => {
    if (req.url === "/__fix") await writeFile(join(dataDir, "test-page-fixed"), "");
    else if (req.url === "/__stop") stop();
    else return void res.writeHead(404).end();
    res.end("done");
  });
  const controlsPort = await listen(controls);

  const ownEntry = "http://unfortunately.test";
  const hosts = {};
  const hooks = testAllowance({ hosts });
  // A slow model must not close the desk while we film.
  const judgeTimeoutMs = 150_000;
  const site = createSite({ dataDir, model, ownEntry, test: hooks, judgeTimeoutMs });
  const sitePort = await listen(site.server);
  hosts["unfortunately.test"] = sitePort;

  // Real letters about this project, for the filing cabinet.
  for (let i = 0; i < 3; i++) {
    const filed = await review({ url: ownEntry, ownEntry, mode: "look", origin: "owner", dataDir, model, judgeTimeoutMs, test: hooks });
    console.error(`self review ${i + 1}: ${filed.letter.stamp}`);
  }

  const base = `http://127.0.0.1:${sitePort}`;
  const ready = {
    base,
    link: `${ownEntry}/test-page`,
    fixturePage: `${base}/test-page`,
    fix: `http://127.0.0.1:${controlsPort}/__fix`,
    stop: `http://127.0.0.1:${controlsPort}/__stop`,
  };
  await writeFile(join(take, "ready.tmp"), JSON.stringify(ready));
  await rename(join(take, "ready.tmp"), join(take, "ready.json"));

  await stopped;
  await site.idle();
  for (const server of [site.server, controls]) {
    server.closeAllConnections();
    server.close();
  }
});
