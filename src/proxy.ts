// Every byte the browser sends or receives goes through here. The proxy resolves
// the name, refuses anything that is not public, and dials the address it checked.
import { createServer, request as httpRequest } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { connect } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { Refused, resolvePublic } from "./address.ts";
import { isIssued } from "./test-allowance.ts";
import type { TestHooks } from "./test-allowance.ts";

export interface ProxyOptions {
  maxBytes?: number;
  maxRequests?: number;
  /** Fixed port to listen on; any free one if left out. */
  port?: number;
  test?: TestHooks;
}

export interface Refusal {
  host: string;
  port: number;
  kind: "refused" | "dns" | "unreachable";
  reason: string;
}

export interface CheckingProxy {
  url: string;
  refusals: Refusal[];
  stats: { bytes: number; requests: number; capped: boolean };
  close(): Promise<void>;
}

const CONNECT_TIMEOUT_MS = 10_000;

export async function startProxy(options: ProxyOptions = {}): Promise<CheckingProxy> {
  const test = options.test;
  if (test && !isIssued(test)) throw new Error("unknown test allowance");
  const maxBytes = options.maxBytes ?? 25 * 1024 * 1024;
  const maxRequests = options.maxRequests ?? 600;
  const refusals: Refusal[] = [];
  const stats = { bytes: 0, requests: 0, capped: false };
  const sockets = new Set<Socket>();

  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    return socket;
  };

  /** Either limit ends the run: nothing already open keeps flowing. */
  const cutOff = () => {
    stats.capped = true;
    for (const s of sockets) s.destroy();
  };

  const count = (bytes: number) => {
    stats.bytes += bytes;
    if (stats.bytes > maxBytes && !stats.capped) cutOff();
  };

  async function open(host: string, port: number): Promise<Socket> {
    stats.requests += 1;
    if (!stats.capped && stats.requests > maxRequests) cutOff();
    if (stats.capped) {
      throw new Refused("the run reached its download limit");
    }
    if (port !== 80 && port !== 443) throw new Refused("only ports 80 and 443 are opened");

    const local = test?.hosts?.[host.toLowerCase()];
    const addresses = local === undefined ? await resolvePublic(host, test?.resolve) : ["127.0.0.1"];
    const dialPort = local ?? port;
    let last: Error = new Error("unreachable");
    for (const address of addresses) {
      try {
        return await dial(address, dialPort);
      } catch (error) {
        last = error as Error;
      }
    }
    throw last;
  }

  function dial(address: string, port: number): Promise<Socket> {
    return new Promise((done, fail) => {
      const socket = track(test?.dial ? test.dial(address, port) : connect({ host: address, port }));
      const timer = setTimeout(() => socket.destroy(new Error("connect timed out")), CONNECT_TIMEOUT_MS);
      socket.once("connect", () => { clearTimeout(timer); done(socket); });
      socket.once("error", (error) => { clearTimeout(timer); fail(error); });
    });
  }

  function note(host: string, port: number, error: unknown): Refusal {
    const refusal: Refusal = error instanceof Refused
      ? { host, port, kind: error.kind, reason: error.message }
      : { host, port, kind: "unreachable", reason: "the server could not be reached" };
    if (refusals.length < 100) refusals.push(refusal);
    return refusal;
  }

  async function forward(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let target: URL;
    try {
      target = new URL(req.url ?? "");
      if (target.protocol !== "http:") throw new Error("not http");
    } catch {
      res.writeHead(400).end();
      return;
    }
    const port = Number(target.port || 80);
    let upstream: Socket;
    try {
      upstream = await open(target.hostname, port);
    } catch (error) {
      const refusal = note(target.hostname, port, error);
      res.writeHead(refusal.kind === "refused" ? 403 : 502, {
        "content-type": "text/plain",
        "x-uf-refused": refusal.kind,
      });
      res.end(refusal.reason);
      return;
    }
    const headers: Record<string, string | string[] | undefined> = { ...req.headers, host: target.host };
    delete headers["proxy-connection"];
    headers.connection = "close";
    const out = httpRequest(
      { method: req.method, path: target.pathname + target.search, headers, createConnection: () => upstream },
      (incoming) => {
        res.writeHead(incoming.statusCode ?? 502, incoming.headers);
        incoming.on("data", (chunk: Buffer) => count(chunk.length));
        incoming.pipe(res);
      },
    );
    out.on("error", () => res.destroy());
    res.on("close", () => upstream.destroy());
    req.pipe(out);
  }

  const server = createServer((req, res) => {
    forward(req, res).catch(() => res.destroy());
  });

  server.on("connection", track);
  server.on("upgrade", (_req, socket) => socket.destroy());
  server.on("connect", (req: IncomingMessage, client: Socket, head: Buffer) => {
    client.on("error", () => client.destroy());
    const match = /^(\[[0-9a-fA-F:.]+\]|[^:]+):(\d+)$/.exec(req.url ?? "");
    if (!match) {
      client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
      return;
    }
    const host = match[1]!;
    const port = Number(match[2]);
    open(host, port).then(
      (upstream) => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        upstream.on("data", (chunk: Buffer) => count(chunk.length));
        upstream.pipe(client);
        client.pipe(upstream);
        upstream.on("close", () => client.destroy());
        client.on("close", () => upstream.destroy());
      },
      (error) => {
        const refusal = note(host, port, error);
        const status = refusal.kind === "refused" ? "403 Forbidden" : "502 Bad Gateway";
        client.end(`HTTP/1.1 ${status}\r\nx-uf-refused: ${refusal.kind}\r\n\r\n`);
      },
    );
  });

  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? 0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    refusals,
    stats,
    close: () =>
      new Promise<void>((done) => {
        for (const s of sockets) s.destroy();
        server.close(() => done());
      }),
  };
}
