// On the runner: the browser opens a page through the wrapper and the proxy, is
// blocked without the proxy, and every one of its processes is really fenced.
//   cd /home/sprite/app && UF_CHROMIUM=/usr/local/bin/uf-chromium node deploy/sprite/prove-browser.mjs
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { launch } from "../../src/browser.ts";
import { startProxy } from "../../src/proxy.ts";

let bad = 0;
const say = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad = 1; };

const proxy = await startProxy({ port: 3128 });
const browser = await launch(proxy.url);
const page = await browser.newPage();
await page.goto("https://example.com/", { timeout: 30_000 });
say((await page.title()) === "Example Domain", `through the wrapper and the proxy: ${await page.title()}`);

const rows = execFileSync("sh", ["-c", `
  for p in $(pgrep -f chrome-headless-shell); do
    [ -r /proc/$p/status ] || continue
    name=$(tr '\\0' '\\n' < /proc/$p/cmdline | grep -o -- '--type=[a-z-]*' | head -1)
    exe=$(readlink /proc/$p/exe 2>/dev/null)
    case "$exe" in *chrome-headless-shell|"") ;; *) continue ;; esac
    echo "$p \${name:---type=browser} $(ps -o egroup= -p $p) nnp=$(awk '/^NoNewPrivs/{print $2}' /proc/$p/status) seccomp=$(awk '/^Seccomp:/{print $2}' /proc/$p/status)"
  done`], { encoding: "utf8" }).trim().split("\n");
rows.forEach((r) => console.log("     " + r));
say(rows.length > 2 && rows.every((r) => / ufnet /.test(r) && /nnp=1/.test(r)), "every browser process is in ufnet with no new privileges");
say(rows.some((r) => /--type=renderer .*seccomp=2/.test(r)), "the renderer is sandboxed");
say(!rows.some((r) => /--no-sandbox/.test(r)), "sandbox not switched off");
await browser.close();
await proxy.close();

const bare = await chromium.launch({ executablePath: process.env.UF_CHROMIUM, chromiumSandbox: true });
const other = await bare.newPage();
for (const url of ["http://1.1.1.1/", "https://example.com/"]) {
  const opened = await other.goto(url, { timeout: 8000 }).then(() => true, () => false);
  say(!opened, `no proxy setting at all, ${url} is blocked`);
}
await bare.close();
process.exit(bad);
