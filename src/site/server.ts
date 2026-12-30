// The site: a form, a waiting page fed by real step events, the letters and the cabinet.
// npm start   (PORT 8080, HOST 127.0.0.1)
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkUrl } from "../address.ts";
import { linkKey } from "../memory.ts";
import { modelFromEnv } from "../model.ts";
import type { Model } from "../model.ts";
import { LIMITS, newRunId } from "../runner.ts";
import { cabinet, ID, readFiled, review } from "../store.ts";
import type { TestHooks } from "../test-allowance.ts";
import type { Mode } from "../types.ts";
import { createJobs, createLimit } from "./jobs.ts";
import type { Event } from "./jobs.ts";
import { cabinetPage, homePage, letterPage, noticePage, waitingPage } from "./views.ts";

export interface SiteOptions {
  dataDir: string;
  publicDir?: string;
  model?: Model | null;
  /** Our own entry's public address: only letters about it can be filed in the cabinet. */
  ownEntry?: string;
  rate?: { max: number; windowMs: number };
  judgeTimeoutMs?: number;
  /** Behind a proxy that sets fly-client-ip. Off unless the proxy is really there. */
  trustProxy?: boolean;
  limits?: Partial<typeof LIMITS>;
  test?: TestHooks;
}

export const MAX_LINK = 2000;

export type Typed = { ok: true; url: string } | { ok: false; error: string };

/** What was put in the blank, before the engine's own checks. */
export function readBlank(input: string): Typed {
  const text = input.trim();
  if (!text) return { ok: false, error: "The blank is still blank. Paste the public link to your project." };
  if (text.length > MAX_LINK) return { ok: false, error: `That link is longer than the Department's forms (${MAX_LINK} characters). Send a shorter one.` };
  const notALink = { ok: false as const, error: "That is not a link. It should look like https://your-project.example" };
  if (/\s/.test(text)) return notALink;
  // "site.com:443/x" has a colon but no scheme.
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) {
    try {
      new URL(text);
    } catch {
      return notALink;
    }
    return { ok: true, url: text };
  }
  if (!/^(localhost|\[[0-9a-f:.]+\]|[^/?#]*\.[^/?#]+)([:/?#]|$)/i.test(text)) return notALink;
  try {
    return { ok: true, url: new URL(`https://${text}`).href };
  } catch {
    return notALink;
  }
}

const TYPES: Record<string, string> = {
  css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", svg: "image/svg+xml",
  ttf: "font/ttf", txt: "text/plain; charset=utf-8", png: "image/png", jpg: "image/jpeg",
};

const HEADERS = {
  "content-security-policy":
    "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  // A letter's address is its only lock, so it is never passed on.
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

async function readForm(req: IncomingMessage, cap = 16 * 1024): Promise<URLSearchParams | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= cap) chunks.push(chunk as Buffer);
  }
  return size > cap ? null : new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

export function createSite(options: SiteOptions) {
  const publicDir = options.publicDir ?? fileURLToPath(new URL("../../public/", import.meta.url));
  const dataDir = resolve(options.dataDir);
  const jobs = createJobs();
  const allow = createLimit(options.rate?.max ?? 8, options.rate?.windowMs ?? 10 * 60_000);

  const originOf = (req: IncomingMessage) => {
    const host = /^[a-z0-9.\-:[\]]+$/i.test(req.headers.host ?? "") ? req.headers.host! : "localhost";
    const secure = options.trustProxy && req.headers["x-forwarded-proto"] === "https";
    return `${secure ? "https" : "http"}://${host}`;
  };
  const who = (req: IncomingMessage) =>
    (options.trustProxy && String(req.headers["fly-client-ip"] ?? "")) || req.socket.remoteAddress || "unknown";

  function html(res: ServerResponse, status: number, body: string, more: Record<string, string> = {}): void {
    res.writeHead(status, {
      ...HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...more,
    }).end(body);
  }

  async function file(res: ServerResponse, path: string, cache = "public, max-age=3600"): Promise<boolean> {
    const type = TYPES[path.split(".").pop()!];
    const body = type ? await readFile(path).catch(() => null) : null;
    if (!body) return false;
    res.writeHead(200, { ...HEADERS, "content-type": type!, "cache-control": cache }).end(body);
    return true;
  }

  const notFound = (req: IncomingMessage, res: ServerResponse) =>
    html(res, 404, noticePage(originOf(req), "No such letter", [
      "The Department has nothing filed at this address. It may have been a typing mistake, or an old letter that was cleared out to make room.",
    ]));

  async function submit(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = originOf(req);
    if (req.headers["sec-fetch-site"] === "cross-site") {
      return html(res, 403, noticePage(origin, "Not from here", ["Links are submitted from this office's own form."]));
    }
    const form = await readForm(req);
    const press = form?.get("press") === "on";
    const typed = form ? readBlank(form.get("link") ?? "") : { ok: false as const, error: "That was far too much to fit in one blank." };
    if (!typed.ok) {
      return html(res, 400, homePage(origin, { error: typed.error, value: (form?.get("link") ?? "").slice(0, MAX_LINK), press }));
    }

    // A second press of the button, or a resent form, joins the run already going.
    const mode: Mode = press ? "press" : "look";
    const key = `${who(req)} ${mode} ${linkKey(typed.url)}`;
    const going = jobs.find(key);
    if (going) return void res.writeHead(303, { location: `/letter/${going.id}` }).end();

    if (!allow(who(req))) {
      return html(res, 429, noticePage(origin, "One moment", [
        "You have sent the Department several links in the last few minutes. The clerk is only one clerk. Try again in a little while.",
      ]));
    }

    const base = {
      url: typed.url, mode, origin: "visitor" as const, dataDir, model: options.model ?? null,
      ownEntry: options.ownEntry, judgeTimeoutMs: options.judgeTimeoutMs, limits: options.limits, test: options.test,
    };
    let refused = false;
    try {
      checkUrl(typed.url);
    } catch {
      refused = true;
    }
    // An address we will not open needs no browser, so it does not wait in line.
    if (refused) {
      const filed = await review({ ...base, runId: newRunId() });
      return void res.writeHead(303, { location: `/letter/${filed.id}` }).end();
    }
    if (jobs.full()) {
      return html(res, 503, noticePage(origin, "The tray is full", [
        "Five links are already waiting. Nothing was lost, but yours was not filed. Try again in a few minutes.",
      ]), { "retry-after": "180" });
    }
    const job = jobs.start(key, typed.url, (id, say) =>
      review({
        ...base,
        runId: id,
        onStep: (s) => say(`${s.action.charAt(0).toUpperCase()}${s.action.slice(1)}.`),
        onDesk: () => say("Took what I saw to the opinion desk."),
      }));
    res.writeHead(303, { location: `/letter/${job.id}` }).end();
  }

  function events(req: IncomingMessage, res: ServerResponse, id: string): void {
    const job = jobs.get(id);
    // 204 tells the browser to stop asking.
    if (!job) return void res.writeHead(204, HEADERS).end();
    res.writeHead(200, { ...HEADERS, "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    const send = (event: Event) => {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      if (event.type === "done") res.end();
    };
    send({ type: "queue", ahead: jobs.ahead(job) });
    job.steps.forEach(send);
    job.listeners.add(send);
    req.on("close", () => job.listeners.delete(send));
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://site").pathname;
    if (req.method === "POST" && path === "/review") return submit(req, res);
    if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405, { allow: "GET, HEAD, POST" }).end();
    const origin = originOf(req);

    if (path === "/") return html(res, 200, homePage(origin));
    if (path === "/health") return void res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
    if (path === "/review") return void res.writeHead(303, { location: "/" }).end();
    if (path === "/cabinet") return html(res, 200, cabinetPage(origin, await cabinet(dataDir)));

    if (path === "/example") {
      const filed = await readFiled(join(publicDir, "example"));
      return filed ? html(res, 200, letterPage(origin, filed, { place: "example", shots: "/example/shot" })) : notFound(req, res);
    }
    const sample = /^\/example\/shot\/((?:ev_\d+|first)\.jpg)$/.exec(path);
    if (sample && await file(res, join(publicDir, "example", sample[1]!))) return;

    const letter = /^\/letter\/([^/]+)(?:\/(events|shot\/(?:ev_\d+|first)\.jpg))?$/.exec(path);
    if (letter && ID.test(letter[1]!)) {
      const [, id, rest] = letter as unknown as [string, string, string | undefined];
      if (rest === "events") return events(req, res, id);
      const filedIn = async () => {
        for (const box of ["cabinet", "letters"] as const) {
          const folder = join(dataDir, box, id);
          const filed = await readFiled(folder);
          if (filed) return { box, folder, filed };
        }
        return null;
      };
      const job = jobs.get(id);
      const found = job ? null : await filedIn();
      if (rest) {
        if (found && await file(res, join(found.folder, rest.slice("shot/".length)), "private, max-age=3600")) return;
        return notFound(req, res);
      }
      const hidden = { "x-robots-tag": "noindex, nofollow" };
      if (job) return html(res, 200, waitingPage(origin, job, jobs.ahead(job)), hidden);
      if (found) {
        const place = found.box === "cabinet" ? "cabinet" : "private";
        return html(res, 200, letterPage(origin, found.filed, { place, shots: `/letter/${id}/shot` }), place === "private" ? hidden : {});
      }
      return notFound(req, res);
    }

    if (/^\/((art|fonts)\/[\w-]+\.(svg|ttf|txt)|style\.css|app\.js|share\.png)$/.test(path) && await file(res, join(publicDir, path))) return;
    return notFound(req, res);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(`request failed: ${(error as Error).name}`);
      if (!res.headersSent) html(res, 500, noticePage(originOf(req), "Our own equipment failed", ["This says nothing about your project. Try again."]));
      else res.destroy();
    });
  });
  return { server, idle: jobs.idle };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const model = modelFromEnv();
  const { server } = createSite({
    dataDir: process.env.UF_DATA || fileURLToPath(new URL("../../data/", import.meta.url)),
    model,
    ownEntry: process.env.UF_OWN_ENTRY,
    trustProxy: process.env.UF_TRUST_PROXY === "1",
  });
  const port = Number(process.env.PORT) || 8080;
  const host = process.env.HOST || "127.0.0.1";
  server.listen(port, host, () => {
    console.log(`The Department of Regret is open at http://${host}:${port}`);
    if (!model) console.log("No MODEL_BASE_URL and MODEL_NAME: the opinion desk is closed.");
  });
}
