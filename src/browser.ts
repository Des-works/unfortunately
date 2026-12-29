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
