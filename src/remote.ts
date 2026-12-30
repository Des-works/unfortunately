// The control's side of the split: it sends links to the runner, distrusts what
// comes back, and sends the runner to its clean checkpoint after every run.
import { mkdir, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { checkUrl } from "./address.ts";
import type { run, RunOptions } from "./runner.ts";
import { CHECKS, clean, shownUrl } from "./types.ts";
import type { Kind, RunResult } from "./types.ts";
import { BadReply, MAX_REPLY, readImages, readResult, readStep } from "./wire.ts";
import type { Ours } from "./wire.ts";

export interface RemoteOptions {
  /** The runner's service, for example http://run--runner.sprite.internal */
  runnerUrl?: string;
  /** Where to POST to restore the runner. It goes through a gateway that holds the token. */
  resetUrl?: string;
  /** The id of the checkpoint that was saved with the comment "clean". */
  checkpoint?: string;
  resetTimeoutMs?: number;
}

export interface Remote {
  run: typeof run;
  /** Null if visitor links may be taken now, otherwise why not. */
  closed(): Promise<string | null>;
  /** The last reason found, without asking anyone anything. */
  lastClosed(): string | null;
  /** Resolves when no restore is under way. */
  settled(): Promise<void>;
}

const NOT_SET_UP = "the second machine that opens strangers' links is not set up";
const NO_RESET = "the second machine cannot be reset between visitors";
const NO_RULE = "the network rule on the second machine is missing";
const NO_ANSWER = "the second machine did not answer";

/** node:http with no kept-alive sockets, so nothing stays open once a run is over. */
function call(url: string, options: { body?: string; headers?: Record<string, string>; timeoutMs: number }, onLine: (line: string) => void): Promise<number> {
  return new Promise((done, fail) => {
    let size = 0;
    let pending: Buffer[] = [];
    const req = request(url, {
      method: options.body === undefined ? "GET" : "POST",
      agent: false,
      headers: options.headers,
    }, (res) => {
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_REPLY) return void req.destroy(new BadReply("the reply was too large"));
        let from = 0;
        for (let at = chunk.indexOf(10, from); at !== -1; at = chunk.indexOf(10, from)) {
          pending.push(chunk.subarray(from, at));
          const line = Buffer.concat(pending).toString("utf8");
          pending = [];
          from = at + 1;
          try {
            if (line) onLine(line);
          } catch (error) {
            return void req.destroy(error as Error);
          }
        }
        pending.push(chunk.subarray(from));
      });
      res.on("error", fail);
      res.on("end", () => {
        const rest = Buffer.concat(pending).toString("utf8");
        try {
          if (rest) onLine(rest);
          done(res.statusCode ?? 0);
        } catch (error) {
          fail(error);
        }
      });
    });
    const timer = setTimeout(() => req.destroy(new Error("timed out")), options.timeoutMs);
    req.on("close", () => clearTimeout(timer));
    req.on("error", fail);
    req.end(options.body);
  });
}

export function createRemote(options: RemoteOptions): Remote {
  const base = options.runnerUrl?.replace(/\/+$/, "");
  const configured = Boolean(base && options.resetUrl && options.checkpoint);
  /** Unknown counts as dirty: after a restart we cannot tell what the runner has seen. */
  let dirty = true;
  let resetting: Promise<boolean> | null = null;
  /** A restore would pull the runner out from under a run. */
  let running = false;
  let last: string | null = !base ? NOT_SET_UP : configured ? null : NO_RESET;

  async function health(): Promise<{ boot: string; networkRule: boolean } | null> {
    let body = "";
    try {
      // A sleeping runner takes a while to wake.
      const status = await call(`${base}/health`, { timeoutMs: 70_000 }, (line) => { body += line; });
      const parsed = JSON.parse(body) as { boot?: unknown; networkRule?: unknown };
      return status === 200 && typeof parsed.boot === "string" ? { boot: parsed.boot.slice(0, 40), networkRule: parsed.networkRule === true } : null;
    } catch {
      return null;
    }
  }

  async function restore(): Promise<boolean> {
    const before = await health();
    let failed = false;
    let finished = false;
    try {
      const status = await call(options.resetUrl!, {
        body: JSON.stringify({ id: options.checkpoint }),
        headers: { "content-type": "application/json", "sprites-api-version": "2026-12-01" },
        timeoutMs: options.resetTimeoutMs ?? 120_000,
      }, (line) => {
        // An error can arrive with a 200, as one of the lines.
        const type = (JSON.parse(line) as { type?: unknown }).type;
        if (type === "error") failed = true;
        if (type === "restore" || type === "complete") finished = true;
      });
      if (status !== 200 || failed || !finished) {
        console.error(`restore: answered ${status}`);
        return false;
      }
    } catch (error) {
      console.error(`restore: ${clean((error as Error).message, 120)}`);
      return false;
    }
    // A restored runner restarts, so it must come back with a new boot name.
    for (let i = 0; i < 20; i++) {
      const now = await health();
      if (now && now.boot !== before?.boot) return true;
      await sleep(1000);
    }
    return false;
  }

  function reset(): Promise<boolean> {
    if (!configured) return Promise.resolve(false);
    if (!dirty) return Promise.resolve(true);
    resetting ??= restore().then((ok) => {
      dirty = !ok;
      last = ok ? null : NO_RESET;
      resetting = null;
      return ok;
    });
    return resetting;
  }

  async function closed(): Promise<string | null> {
    if (!configured) return last;
    // A restoring runner does not answer, and that is not a fault.
    await resetting;
    const now = await health();
    if (!now) return (last = NO_ANSWER);
    if (!now.networkRule) return (last = NO_RULE);
    // A failed restore is tried again each time somebody asks.
    if (last === NO_RESET && !running && !await reset()) return last;
    return (last = null);
  }

  const remoteRun = async (given: RunOptions): Promise<RunResult> => {
    const ours: Ours = {
      run_id: given.runId!,
      url: shownUrl(given.url),
      origin: given.origin ?? "visitor",
      mode: given.mode,
      size: given.size ?? "laptop",
      at: new Date().toISOString(),
    };
    const nothing = (kind: Kind, detail: string): RunResult => ({
      ...ours, kind, detail,
      checks: Object.fromEntries(CHECKS.map((c) => [c, "not_tested"])) as RunResult["checks"],
      notes: {}, evidence: [], steps: [], visited: [], demo_links: [], waited_ms: 0, duration_ms: 0, cut_short: false,
    });
    try {
      checkUrl(given.url);
    } catch (error) {
      return nothing("refused", (error as Error).message);
    }
    if (!base) return nothing("closed", NOT_SET_UP);
    // Our own entry may be reviewed whatever state the runner is in; a stranger's link may not.
    if (ours.origin === "visitor") {
      const why = await closed() ?? (await reset() ? null : NO_RESET);
      if (why) return nothing("closed", why);
    } else await reset();

    let reply: { result: unknown; files: unknown } | undefined;
    let steps = 0;
    const began = Date.now();
    dirty = true;
    running = true;
    try {
      const status = await call(`${base}/run`, {
        body: JSON.stringify({ url: given.url, mode: ours.mode, size: ours.size, run_id: ours.run_id }),
        headers: { "content-type": "application/json" },
        timeoutMs: 150_000,
      }, (line) => {
        const message = JSON.parse(line) as { type?: unknown; step?: unknown; result?: unknown; files?: unknown };
        if (message.type === "step" && ++steps <= 60) given.onStep?.(readStep(message.step));
        if (message.type === "result") reply = message as { result: unknown; files: unknown };
      });
      if (status !== 200 || !reply) throw new BadReply("no result");
      const images = readImages(reply.files);
      const result = readResult(reply.result, ours, images);
      const folder = join(given.outDir, ours.run_id);
      await mkdir(folder, { recursive: true });
      for (const [name, bytes] of images) await writeFile(join(folder, name), bytes);
      return result;
    } catch (error) {
      console.error(`runner: ${clean((error as Error).message, 120)}`);
      return { ...nothing("crashed", "the second machine did not finish"), duration_ms: Date.now() - began };
    } finally {
      running = false;
      // Not waited for: the letter need not wait, the next run will.
      if (configured) void reset();
    }
  };

  return {
    run: remoteRun,
    closed,
    lastClosed: () => last,
    settled: async () => { await resetting; },
  };
}

/** Set on the control Sprite. Without any of these the site does the looking itself, as on a laptop. */
export function remoteFromEnv(env: NodeJS.ProcessEnv = process.env): Remote | null {
  if (!env.UF_RUNNER_URL && env.UF_ROLE !== "control") return null;
  return createRemote({ runnerUrl: env.UF_RUNNER_URL, resetUrl: env.UF_RESET_URL, checkpoint: env.UF_CHECKPOINT });
}
