// npm run letter -- <url> [--press] [--phone]
import { readdir, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { judge } from "./judge.ts";
import { writeLetter } from "./letter.ts";
import { compare, openMemory } from "./memory.ts";
import { modelFromEnv } from "./model.ts";
import { run } from "./runner.ts";

const DATA = fileURLToPath(new URL("../data/", import.meta.url));
const DISK_CAP = 200 * 1024 * 1024;

/** Oldest screenshot folders go first once the cap is passed. */
async function prune(runs: string): Promise<void> {
  const folders = [];
  for (const name of await readdir(runs).catch(() => [])) {
    const path = join(runs, name);
    let size = 0;
    for (const file of await readdir(path)) size += (await stat(join(path, file))).size;
    folders.push({ path, size, at: (await stat(path)).mtimeMs });
  }
  let total = folders.reduce((n, f) => n + f.size, 0);
  for (const folder of folders.sort((a, b) => a.at - b.at)) {
    if (total <= DISK_CAP) break;
    await rm(folder.path, { recursive: true, force: true });
    total -= folder.size;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const link = args.find((a) => !a.startsWith("--"));
  const unknown = args.filter((a) => a.startsWith("--") && a !== "--press" && a !== "--phone");
  if (!link || unknown.length) {
    console.error("usage: npm run letter -- <url> [--press] [--phone]");
    console.error("  --press  this is my project, you may try it");
    process.exitCode = 2;
    return;
  }
  const runs = join(DATA, "runs");
  await prune(runs);
  const result = await run({
    url: link,
    mode: args.includes("--press") ? "press" : "look",
    size: args.includes("--phone") ? "phone" : "laptop",
    origin: "owner",
    outDir: runs,
    onStep: (s) => console.error(`  ${s.n}. ${s.action}`),
  });

  const memory = openMemory(join(DATA, "memory.db"));
  const last = memory.previous(link, result.origin);
  const history = last ? compare(last, result) : undefined;
  memory.save(link, result);
  memory.close();

  const folder = join(runs, result.run_id);
  await mkdir(folder, { recursive: true });
  const verdict = result.page ? await judge(result, folder, modelFromEnv()) : undefined;
  const letter = await writeLetter(result, { history, verdict });
  await writeFile(join(folder, "letter.txt"), letter);
  await writeFile(join(folder, "run.json"), JSON.stringify({ ...result, verdict }, null, 2));
  console.log(letter);
  console.error(`Saved to ${folder} (${(result.duration_ms / 1000).toFixed(1)} s)`);
}

await main();
