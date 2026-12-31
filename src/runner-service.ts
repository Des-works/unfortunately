// The runner: the only process that opens a stranger's page. It holds no key.
// It takes one link, streams the steps back and then the result and screenshots.
// Between visits the control has it write a marker and then restore this machine
// to its own clean checkpoint. Neither request carries anything from a page.
//   PORT=3000 HOST=0.0.0.0 node src/runner-service.ts
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LIMITS, run } from "./runner.ts";
import type { TestHooks } from "./test-allowance.ts";
import { MAX_REQUEST } from "./wire.ts";

export interface RunnerOptions {
  /** Is the browser fenced off from the network? Asked on every health check. */
  networkRule?: () => Promise<boolean>;
  limits?: Partial<typeof LIMITS>;
  test?: TestHooks;
  /** A file on the disk that a restore rolls back. */
  markFile?: string;
  /** The checkpoints of this machine. */
  checkpoints?: () => Promise<Checkpoint[]>;
  /** Restores this machine. Resolves false if the restore was not taken. */
  restore?: (id: string) => Promise<boolean>;
}

export interface Checkpoint {
  id: string;
  comment: string;
}

/** The Sprite's own tool. It talks to the control socket, so it needs root. */
const SPRITE_ENV = ["-n", "/.sprite/bin/sprite-env", "checkpoints"];

export function readCheckpoints(json: string): Checkpoint[] {
  const parsed = JSON.parse(json) as { checkpoints?: unknown };
  const list = Array.isArray(parsed) ? parsed : parsed.checkpoints;
  // The comment given at creation is listed as "name" inside a Sprite.
  return (Array.isArray(list) ? list as Record<string, unknown>[] : [])
    .map((c) => ({ id: String(c.local_id ?? c.id), comment: String(c.comment ?? c.name ?? "") }));
}

const ownCheckpoints = () => new Promise<Checkpoint[]>((done, fail) =>
  execFile("sudo", [...SPRITE_ENV, "list"], { timeout: 30_000 }, (error, out) => {
    try {
      if (error) throw error;
      done(readCheckpoints(out));
    } catch (failure) {
      fail(failure);
    }
  }));

/** The restore stops this process before the command can answer. */
const ownRestore = (id: string) => succeeds("sudo", [...SPRITE_ENV, "restore", id], 60_000);

const succeeds = (file: string, args: string[], timeout = 8000) =>
  new Promise<boolean>((done) => execFile(file, args, { timeout }, (error) => done(!error)));

/** Any local user may drive the Sprite through this socket. */
const CONTROL_SOCKET = "/.sprite/api.sock";

/**
 * Closed to all but root. The Sprite makes the socket anew now and then, so this
 * is done each time it is asked, not only when the service starts.
 */
async function socketClosed(path = CONTROL_SOCKET): Promise<boolean> {
  if (!existsSync(path)) return true;
  await succeeds("sudo", ["-n", "chmod", "600", path]);
  return !await succeeds("sg", ["ufnet", "-c", `test -w ${path}`]);
}

/**
 * The browser is started through a wrapper that puts it in a group with one way
 * out. Proof: that group cannot reach a public address that we can reach.
 */
export async function probeNetworkRule(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!env.UF_CHROMIUM || !await socketClosed()) return false;
  const connect = "timeout 5 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443'";
  if (!await succeeds("sh", ["-c", connect])) return false;
  return !await succeeds("sg", ["ufnet", "-c", connect]) && await succeeds("sg", ["ufnet", "-c", "true"]);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= MAX_REQUEST) chunks.push(chunk as Buffer);
  }
  if (size > MAX_REQUEST) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

export function createRunnerService(options: RunnerOptions = {}) {
  /** New each time the process starts, so the control can see that a restore happened. */
  const boot = randomBytes(9).toString("base64url");
  const networkRule = options.networkRule ?? (() => probeNetworkRule());
  let busy = false;
  let restoring = false;
  const markFile = options.markFile ?? join(homedir(), "uf-mark");
  const checkpoints = options.checkpoints ?? ownCheckpoints;
  const restore = options.restore ?? ownRestore;
  const mark = () => readFile(markFile, "utf8").catch(() => null);

  const answer = (res: ServerResponse, status: number, body: object) =>
    res.writeHead(status, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(body));

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "GET" && req.url === "/health") {
      return void answer(res, 200, { ok: true, boot, networkRule: await networkRule(), mark: await mark() });
    }
    if (req.method === "POST" && req.url === "/mark") return markDisk(req, res);
    if (req.method === "POST" && req.url === "/restore") return restoreSelf(req, res);
    if (req.method !== "POST" || req.url !== "/run") return void answer(res, 404, { error: "no such thing" });
    const body = await readBody(req) as Record<string, unknown> | undefined;
    const { url, mode, size, run_id } = body ?? {};
    if (typeof url !== "string" || url.length > 2100 || (mode !== "look" && mode !== "press") ||
      (size !== "laptop" && size !== "phone") || typeof run_id !== "string" || !/^[A-Za-z0-9_-]{16}$/.test(run_id)) {
      return void answer(res, 400, { error: "not a run" });
    }
    if (busy || restoring) return void answer(res, 409, { error: "one run at a time" });
    busy = true;
    // Once more, right before the browser starts.
    if (process.env.UF_CHROMIUM && !await socketClosed()) {
      busy = false;
      return void answer(res, 503, { error: "the fence is open" });
    }
    const outDir = await mkdtemp(join(tmpdir(), "uf-run-"));
    try {
      res.writeHead(200, { "content-type": "application/x-ndjson", connection: "close" });
      const line = (value: object) => res.write(`${JSON.stringify(value)}\n`);
      const result = await run({
        url, mode, size, runId: run_id, outDir, limits: options.limits, test: options.test,
        onStep: (step) => line({ type: "step", step }),
      });
      const folder = join(outDir, run_id);
      const files: Record<string, string> = {};
      for (const name of await readdir(folder).catch(() => [])) {
        files[name] = (await readFile(join(folder, name))).toString("base64");
      }
      res.end(`${JSON.stringify({ type: "result", result, files })}\n`);
    } finally {
      busy = false;
      await rm(outDir, { recursive: true, force: true });
    }
  }

  async function markDisk(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const value = (await readBody(req) as Record<string, unknown> | undefined)?.mark;
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(value)) return void answer(res, 400, { error: "not a marker" });
    if (busy || restoring) return void answer(res, 409, { error: "not during a run" });
    await writeFile(markFile, value);
    answer(res, 200, { ok: true });
  }

  async function restoreSelf(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = (await readBody(req) as Record<string, unknown> | undefined)?.id;
    if (typeof id !== "string" || !/^v\d{1,6}$/.test(id)) return void answer(res, 400, { error: "not a checkpoint" });
    if (busy || restoring) return void answer(res, 409, { error: "not during a run" });
    // Held from here, so that no run starts while the list is read.
    restoring = true;
    let clean = false;
    try {
      clean = (await checkpoints()).some((c) => c.id === id && c.comment === "clean");
    } finally {
      if (!clean) restoring = false;
    }
    if (!clean) return void answer(res, 403, { error: "not our clean checkpoint" });
    res.once("close", () => {
      void restore(id).then((taken) => {
        if (!taken) console.error("restore: the command failed");
        // If it was taken and this process is still here much later, serve again:
        // the control only trusts a new boot name.
        if (taken) setTimeout(() => { restoring = false; }, 60_000).unref();
        else restoring = false;
      });
    });
    answer(res, 202, { ok: true });
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(`run failed: ${(error as Error).name}`);
      res.destroy();
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || "127.0.0.1";
  createRunnerService().listen(port, host, () => console.log(`runner listening on ${host}:${port}`));
}
