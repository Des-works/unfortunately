// Letters on disk, one folder each: letter.json and its screenshots.
// Visitors' letters are pruned by size. Letters about our own entry are kept.
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { judge } from "./judge.ts";
import { composeLetter, lookedAt } from "./letter.ts";
import type { Letter } from "./letter.ts";
import { compare, openMemory } from "./memory.ts";
import type { Model } from "./model.ts";
import { newRunId, run } from "./runner.ts";
import type { RunOptions } from "./runner.ts";
import type { Size } from "./browser.ts";
import type { Kind, Mode, Origin } from "./types.ts";

export const DISK_CAP = 200 * 1024 * 1024;
/** The whole letter, looking and judging, is meant to be done inside a minute. */
export const LETTER_MS = 57_000;
export const ID = /^[A-Za-z0-9_-]{16}$/;

export interface Filed {
  id: string;
  at: string;
  origin: Origin;
  url: string;
  mode: Mode;
  size: Size;
  kind: Kind;
  cut_short: boolean;
  looked: string;
  demo_links: string[];
  duration_ms: number;
  letter: Letter;
}

/** Only the schedule and the owner, and only about our own entry, go in the cabinet. */
export function forCabinet(url: string, origin: Origin, ownEntry: string | undefined): boolean {
  if (!ownEntry || origin === "visitor") return false;
  try {
    return new URL(url).host === new URL(ownEntry).host;
  } catch {
    return false;
  }
}

/** Oldest folders go first once the cap is passed. */
export async function prune(folder: string, cap = DISK_CAP): Promise<void> {
  const folders = [];
  for (const name of await readdir(folder).catch(() => [])) {
    const path = join(folder, name);
    let size = 0;
    for (const file of await readdir(path).catch(() => [])) size += (await stat(join(path, file))).size;
    folders.push({ path, size, at: (await stat(path)).mtimeMs });
  }
  let total = folders.reduce((n, f) => n + f.size, 0);
  for (const f of folders.sort((a, b) => a.at - b.at)) {
    if (total <= cap) break;
    await rm(f.path, { recursive: true, force: true });
    total -= f.size;
  }
}

export interface Review extends Omit<RunOptions, "outDir"> {
  dataDir: string;
  model: Model | null;
  ownEntry?: string;
  judgeTimeoutMs?: number;
  onDesk?: () => void;
  /** A visitor asking to have their own letter's link looked at again: that letter's name. */
  again?: string;
  /** Who does the looking. The control Sprite hands this to the runner. */
  runner?: typeof run;
}

/** Looks, remembers, asks the opinion desk, writes the letter and files it. */
export async function review(options: Review): Promise<Filed> {
  const began = Date.now();
  const letters = join(options.dataDir, "letters");
  await prune(letters);
  const own = forCabinet(options.url, options.origin ?? "visitor", options.ownEntry);
  const outDir = own ? join(options.dataDir, "cabinet") : letters;
  const result = await (options.runner ?? run)({ ...options, runId: options.runId ?? newRunId(), outDir });

  const memory = openMemory(join(options.dataDir, "memory.db"));
  let history;
  try {
    // A stranger is told nothing about earlier visits, except to their own letter.
    const last = result.origin !== "visitor" ? memory.previous(options.url, result.origin)
      : options.again ? memory.earlier(options.again, options.url, result.origin)
      : null;
    history = last ? compare(last, result) : undefined;
    memory.save(options.url, result);
  } finally {
    memory.close();
  }

  // The cabinet holds letters, not mishaps of our own.
  const mishap = result.kind === "closed" || result.kind === "crashed";
  const folder = join(mishap ? letters : outDir, result.run_id);
  await mkdir(folder, { recursive: true });
  // Our own letters are code checks only: they spend no model calls.
  if (result.page && options.model && !own) options.onDesk?.();
  const verdict = result.page && !own
    ? await judge(result, folder, options.model, { timeoutMs: options.judgeTimeoutMs, deadline: began + LETTER_MS })
    : undefined;
  // The letter only says the desk closed, so the reason is kept in the log.
  if (verdict?.status === "closed") console.error(`opinion desk closed: ${verdict.why}`);
  const filed: Filed = {
    id: result.run_id,
    at: result.at,
    origin: result.origin,
    url: result.url,
    mode: result.mode,
    size: result.size,
    kind: result.kind,
    cut_short: result.cut_short,
    looked: lookedAt(result),
    demo_links: result.demo_links,
    duration_ms: result.duration_ms,
    letter: await composeLetter(result, { history, verdict, codeOnly: own && Boolean(result.page) }),
  };
  await writeFile(join(folder, "letter.json"), JSON.stringify(filed, null, 2));
  return filed;
}

export async function readFiled(folder: string): Promise<Filed | null> {
  try {
    return JSON.parse(await readFile(join(folder, "letter.json"), "utf8")) as Filed;
  } catch {
    return null;
  }
}

/** Newest first. */
export async function cabinet(dataDir: string): Promise<Filed[]> {
  const root = join(dataDir, "cabinet");
  const names = (await readdir(root).catch(() => [])).filter((n) => ID.test(n));
  const all = await Promise.all(names.map((n) => readFiled(join(root, n))));
  return all.filter((f): f is Filed => f !== null && f.origin !== "visitor").sort((a, b) => b.at.localeCompare(a.at));
}
