// Chromium with no way out except the checking proxy.
import { chromium } from "playwright";
import type { Browser, BrowserContext } from "playwright";

export type Size = "phone" | "laptop";

const VIEWPORTS = {
  phone: { width: 390, height: 844 },
  laptop: { width: 1366, height: 768 },
} as const;

export async function launch(proxyUrl: string): Promise<Browser> {
  return chromium.launch({
    // A wrapper here can put the browser under its own outbound rule.
    executablePath: process.env.UF_CHROMIUM || undefined,
    // Strangers' pages: on the runner the renderer is sandboxed as well.
    chromiumSandbox: Boolean(process.env.UF_CHROMIUM),
    proxy: { server: proxyUrl, bypass: "<-loopback>" },
    args: [
      // Loopback goes to the proxy too.
      "--proxy-bypass-list=<-loopback>",
      // Chromium may not look names up itself: only the proxy does.
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-background-networking",
    ],
  });
}

export async function newContext(browser: Browser, size: Size): Promise<BrowserContext> {
  const probe = await browser.newPage();
  const base = await probe.evaluate(() => navigator.userAgent);
  await probe.close();
  const context = await browser.newContext({
    viewport: VIEWPORTS[size],
    isMobile: size === "phone",
    hasTouch: size === "phone",
    userAgent: `${base.replace("HeadlessChrome", "Chrome")} UnfortunatelyBot/1.0`,
    acceptDownloads: false,
    serviceWorkers: "block",
  });
  // 3D is drawn in software here and is very slow. Once __ufStill is set, WebGL
  // stops drawing and the last frame stays. Other animation is left alone.
  await context.addInitScript(() => {
    const state = globalThis as unknown as { __uf3d?: boolean; __ufStill?: boolean };
    const getContext = HTMLCanvasElement.prototype.getContext as (...args: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      if (/webgl/i.test(String(args[0]))) state.__uf3d = true;
      return getContext.apply(this, args);
    } as typeof HTMLCanvasElement.prototype.getContext;
    for (const gl of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) {
      const proto = gl?.prototype as unknown as Record<string, (...args: unknown[]) => unknown> | undefined;
      if (!proto) continue;
      for (const name of ["clear", "drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]) {
        const draw = proto[name];
        if (draw) proto[name] = function (this: unknown, ...args: unknown[]) {
          return state.__ufStill ? undefined : draw.apply(this, args);
        };
      }
    }
  });
  await context.addInitScript(() => {
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "WebTransport"]) {
      try {
        Object.defineProperty(globalThis, name, { value: undefined, configurable: false });
      } catch {
        // already locked
      }
    }
  });
  return context;
}
