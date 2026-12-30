// Past runs, kept by link and by who asked, in a small SQLite file.
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CHECKS } from "./types.ts";
import type { Check, Origin, RunResult } from "./types.ts";

export interface History {
  since: string;
  fixed: Check[];
  still: Check[];
  unchecked: Check[];
  fresh: Check[];
}

/** A digest of the whole link, so query strings tell pages apart without being stored. */
export function linkKey(link: string): string {
  let normal = link.trim();
  try {
    const u = new URL(normal);
    u.hash = "";
    normal = u.href;
  } catch {
    // keep as typed
  }
  return createHash("sha256").update(normal).digest("hex");
}

export function compare(previous: RunResult, current: RunResult): History {
  const history: History = { since: previous.at, fixed: [], still: [], unchecked: [], fresh: [] };
  for (const check of CHECKS) {
    const before = previous.checks[check];
    const now = current.checks[check];
    if (before !== "found") {
      if (now === "found" && before === "not_found") history.fresh.push(check);
      continue;
    }
    if (now === "found") history.still.push(check);
    else if (now === "not_found" && sameGroundCovered(check, previous, current)) history.fixed.push(check);
    else history.unchecked.push(check);
  }
  return history;
}

/** "Fixed" needs the same check to have looked where the problem was. */
function sameGroundCovered(check: Check, previous: RunResult, current: RunResult): boolean {
  if (current.cut_short) return false;
  return previous.evidence
    .filter((e) => e.check === check)
    .every((e) => current.visited.includes(e.page_url) && (!e.after_press || current.mode === "press"));
}

export function openMemory(file: string) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY, link_key TEXT NOT NULL, site TEXT NOT NULL,
    origin TEXT NOT NULL, at TEXT NOT NULL, result TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS runs_link ON runs (link_key, origin, at);`);
  return {
    save(link: string, result: RunResult): void {
      let site = "";
      try {
        site = new URL(result.url).origin;
      } catch {
        // not a link
      }
      db.prepare("INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?)")
        .run(result.run_id, linkKey(link), site, result.origin, result.at, JSON.stringify({ ...result, page: undefined }));
    },
    /** The last run of this link, by the same kind of asker, that actually opened the page. */
    previous(link: string, origin: Origin): RunResult | null {
      const rows = db.prepare("SELECT result FROM runs WHERE link_key = ? AND origin = ? ORDER BY at DESC, rowid DESC")
        .all(linkKey(link), origin);
      for (const row of rows) {
        const result = JSON.parse(String(row.result)) as RunResult;
        if (CHECKS.some((c) => result.checks[c] !== "not_tested")) return result;
      }
      return null;
    },
    /** One earlier run by its name, only if it was for this same link and the same kind of asker. */
    earlier(runId: string, link: string, origin: Origin): RunResult | null {
      const row = db.prepare("SELECT result FROM runs WHERE run_id = ? AND link_key = ? AND origin = ?")
        .get(runId, linkKey(link), origin);
      if (!row) return null;
      const result = JSON.parse(String(row.result)) as RunResult;
      return CHECKS.some((c) => result.checks[c] !== "not_tested") ? result : null;
    },
    close: () => db.close(),
  };
}
