import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { createSocket } from "node:dgram";
import { request } from "node:http";
import { chromium } from "playwright";
import type { Browser } from "playwright";
import { startProxy } from "../src/proxy.ts";
import { launch, newContext } from "../src/browser.ts";
import { testAllowance } from "../src/test-allowance.ts";
import { startFixtures } from "../fixtures/server.ts";
import type { Fixtures } from "../fixtures/server.ts";

/** A private service that counts anyone who reaches it. */
async function canary() {
  let connections = 0;
  const open = new Set<Socket>();
  const server = createServer((socket) => {
    connections += 1;
    open.add(socket);
    socket.on("error", () => {});
    socket.end("HTTP/1.1 200 OK\r\ncontent-type: text/html\r\nconnection: close\r\n\r\n<p>secret</p>");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    get connections() { return connections; },
    close: () =>
      new Promise<void>((done) => {
        for (const socket of open) socket.destroy();
        server.close(() => done());
      }),
  };
}

function through(proxyUrl: string, target: string): Promise<{ status: number; body: string }> {
  const proxy = new URL(proxyUrl);
  return new Promise((done, fail) => {
    const req = request({ host: proxy.hostname, port: proxy.port, path: target, headers: { host: new URL(target).host } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => done({ status: res.statusCode!, body }));
    });
    req.on("error", fail);
    req.end();
  });
}

describe("checking proxy", () => {
  let fixtures: Fixtures;
  let browser: Browser;
  let proxy: Awaited<ReturnType<typeof startProxy>>;
  before(async () => {
    fixtures = await startFixtures();
    proxy = await startProxy({ test: testAllowance({ hosts: { "fixtures.test": fixtures.port } }) });
    browser = await launch(proxy.url);
  });
  after(async () => {
    await browser.close();
    await proxy.close();
    await fixtures.close();
  });

  test("a redirect to a private address is refused", async () => {
    for (const target of [
      "http://127.0.0.1/", "http://10.0.0.1/", "http://169.254.169.254/latest/meta-data/",
      "http://[::ffff:127.0.0.1]/", "http://2130706433/", "http://localhost/", "https://192.168.0.1/",
    ]) {
      const context = await newContext(browser, "laptop");
      const page = await context.newPage();
      const start = proxy.refusals.length;
      const response = await page
        .goto(`http://fixtures.test/redirect/${encodeURIComponent(target)}`, { timeout: 8000 })
        .catch(() => null);
      assert.ok(!response || response.status() === 403, `${target} was not refused`);
      assert.ok(proxy.refusals.slice(start).some((r) => r.kind === "refused"), `${target} left no refusal`);
      await context.close();
    }
  });

  test("a direct connection from the browser to a private service fails", async () => {
    const secret = await canary();
    // Control: without the proxy the service is reachable, so the count below means something.
    const open = await chromium.launch();
    const plain = await open.newPage();
    await plain.goto(`http://127.0.0.1:${secret.port}/`);
    await open.close();
    const reachedDirectly = secret.connections;
    assert.ok(reachedDirectly >= 1);

    const context = await newContext(browser, "laptop");
    const page = await context.newPage();
    for (const host of ["127.0.0.1", "localhost", "[::1]", "a.localhost"]) {
      await page.goto(`http://${host}:${secret.port}/`, { timeout: 5000 }).catch(() => null);
    }
    await page.goto("http://fixtures.test/unclear-clean");
    await page.evaluate(async (port) => {
      await fetch(`http://127.0.0.1:${port}/`, { mode: "no-cors" }).catch(() => {});
      const img = new Image();
      img.src = `http://localhost:${port}/x.png`;
      await new Promise((r) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
        ws.onerror = r;
        ws.onopen = r;
        setTimeout(r, 3000);
      });
    }, secret.port);
    await page.waitForTimeout(500);
    assert.equal(secret.connections, reachedDirectly, "the browser reached the private service");
    assert.ok(proxy.refusals.some((r) => r.host === "127.0.0.1"), "loopback did not go through the proxy");
    await context.close();
    await secret.close();
  });

  test("with the proxy gone the browser does not fall back to a direct connection", async () => {
    const secret = await canary();
    const gone = await startProxy();
    await gone.close();
    const alone = await launch(gone.url);
    const page = await alone.newPage();
    await assert.rejects(page.goto(`http://127.0.0.1:${secret.port}/`, { timeout: 5000 }), /ERR_PROXY_CONNECTION_FAILED/);
    await assert.rejects(page.goto("https://example.com/", { timeout: 5000 }), /ERR_PROXY_CONNECTION_FAILED/);
    assert.equal(secret.connections, 0);
    await alone.close();
    await secret.close();
  });

  test("WebRTC sends no UDP past the proxy, and pages do not get it at all", async () => {
    let packets = 0;
    const udp = createSocket("udp4");
    udp.on("message", () => (packets += 1));
    await new Promise<void>((done) => udp.bind(0, "127.0.0.1", done));
    const gather = async (port: number) => {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${port}` }] });
      pc.createDataChannel("x");
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((r) => setTimeout(r, 1500));
      pc.close();
    };
    // A bare page shows what the launch flags alone allow.
    const bare = await browser.newPage();
    await bare.goto("http://fixtures.test/unclear-clean");
    await bare.evaluate(gather, udp.address().port);
    await bare.close();
    assert.equal(packets, 0);

    const context = await newContext(browser, "laptop");
    const page = await context.newPage();
    await page.goto("http://fixtures.test/unclear-clean");
    assert.equal(await page.evaluate(() => typeof (globalThis as any).RTCPeerConnection), "undefined");
    await context.close();
    udp.close();
  });
});

test("a name that changes address: the checked address is dialled, and the private answer is refused", async () => {
  const fixtures = await startFixtures();
  const answers = [["93.184.216.34"], ["127.0.0.1"]];
  let lookups = 0;
  const dialled: string[] = [];
  const { connect } = await import("node:net");
  const proxy = await startProxy({
    test: testAllowance({
      resolve: async () => answers[Math.min(lookups++, answers.length - 1)]!,
      // Stand in for the public server, and record where the proxy meant to go.
      dial: (address, port) => {
        dialled.push(`${address}:${port}`);
        return connect({ host: "127.0.0.1", port: fixtures.port });
      },
    }),
  });
  const first = await through(proxy.url, "http://rebind.example/unclear-clean");
  assert.equal(first.status, 200);
  const second = await through(proxy.url, "http://rebind.example/unclear-clean");
  assert.equal(second.status, 403);
  assert.deepEqual(dialled, ["93.184.216.34:80"]);
  assert.equal(lookups, 2);
  await proxy.close();
  await fixtures.close();
});

test("the download cap cuts the run off", async () => {
  const fixtures = await startFixtures();
  const proxy = await startProxy({ maxBytes: 100, test: testAllowance({ hosts: { "fixtures.test": fixtures.port } }) });
  await through(proxy.url, "http://fixtures.test/unclear-clean").catch(() => null);
  assert.equal(proxy.stats.capped, true);
  const next = await through(proxy.url, "http://fixtures.test/unclear-clean");
  assert.equal(next.status, 403);
  await proxy.close();
  await fixtures.close();
});
