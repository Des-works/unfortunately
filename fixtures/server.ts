// Serves the test pages on a local port. Only the test runner can reach it.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";

export interface Fixtures {
  port: number;
  hits: string[];
  close(): Promise<void>;
}

export async function startFixtures(slowMs = 6000): Promise<Fixtures> {
  const hits: string[] = [];
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://fixtures.test").pathname;
    hits.push(`${req.method} ${path}`);
    const redirect = /^\/redirect\/(.+)$/.exec(path);
    if (redirect) {
      res.writeHead(302, { location: decodeURIComponent(redirect[1]!) }).end();
      return;
    }
    if (path === "/never") return; // no answer, ever
    if (path === "/botblock") {
      res.writeHead(403, { "content-type": "text/html" });
      res.end("<title>Just a moment...</title><h1>Checking your browser</h1><p>Verify you are human to continue.</p>");
      return;
    }
    const status = /^\/status\/(\d{3})$/.exec(path);
    if (status) {
      res.writeHead(Number(status[1]), { "content-type": "text/html" }).end(`<title>Error</title><h1>${status[1]}</h1><p>Something went wrong.</p>`);
      return;
    }
    // A single page app on a static host: the status says missing, the page works.
    if (path === "/soft404") {
      res.writeHead(404, { "content-type": "text/html" }).end(`<title>Ledger</title><h1>Your ledger</h1><p>${"Rice, two bags, paid in cash at the stall this morning. ".repeat(14)}</p>`);
      return;
    }
    if (path === "/pic.svg" || path === "/sizeless.svg") {
      const size = path === "/pic.svg" ? 'width="40" height="40" ' : "";
      res.writeHead(200, { "content-type": "image/svg+xml" }).end(`<svg xmlns="http://www.w3.org/2000/svg" ${size}viewBox="0 0 40 40"><rect width="40" height="40"/></svg>`);
      return;
    }
    // Places the older test pages link to, so that only links meant to be dead are.
    if (["/login", "/demo", "/store", "/LICENSE.txt"].includes(path)) {
      res.writeHead(200, { "content-type": "text/html" }).end('<meta property="og:title" content="A test page"><h1>A real page</h1><p>Somewhere for a link to go.</p>');
      return;
    }
    const slow = path === "/slow";
    const name = slow ? "plain-clean" : path.slice(1);
    if (slow) await new Promise((r) => setTimeout(r, slowMs));
    try {
      if (!/^[a-z0-9-]+$/.test(name)) throw new Error("bad name");
      const body = await readFile(new URL(`./pages/${name}.html`, import.meta.url));
      // Every test page has a share title, so only the page meant to lack one does.
      const page = name === "head-bad" ? body : body.toString("utf8").replace(/<head>|<meta charset[^>]*>|^<!doctype html>/i, '$&<meta property="og:title" content="A test page">');
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
    } catch {
      res.writeHead(404, { "content-type": "text/html" }).end("<h1>404</h1><p>This page could not be found.</p>");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    hits,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
