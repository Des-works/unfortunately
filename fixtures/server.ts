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
    const slow = path === "/slow";
    const name = slow ? "unclear-clean" : path.slice(1);
    if (slow) await new Promise((r) => setTimeout(r, slowMs));
    try {
      if (!/^[a-z0-9-]+$/.test(name)) throw new Error("bad name");
      const body = await readFile(new URL(`./pages/${name}.html`, import.meta.url));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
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
