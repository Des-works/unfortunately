// One command for the demo video.
//
//   On this machine (starts the site and our test page; needs a model):
//     MODEL_BASE_URL=... MODEL_NAME=... node tools/film/build.mjs
//   From a live site, with our test page hosted somewhere public:
//     node tools/film/build.mjs --base https://site --link https://page --fix "command that fixes the page"
//     (--page https://page if this machine reaches the test page at another address than the site does.
//     The cabinet shot needs at least one letter filed on that site.)
//   Frames and sound again from the last take:
//     node tools/film/build.mjs --render-only
//
// Output goes to loop/film.
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { capture } from "./capture.mjs";
import { FPS, render } from "./render.mjs";
import { soundtrack } from "./sound.mjs";

const { values: args } = parseArgs({
  options: {
    base: { type: "string" }, link: { type: "string" }, page: { type: "string" }, fix: { type: "string" },
    "render-only": { type: "boolean" }, out: { type: "string" },
  },
});
const repo = fileURLToPath(new URL("../../", import.meta.url));
const film = args.out ?? join(repo, "loop", "film");
const take = join(film, "take");
const words = JSON.parse(await readFile(new URL("./words.json", import.meta.url), "utf8"));

async function localStack() {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--test", "--test-reporter=spec", fileURLToPath(new URL("./local.mjs", import.meta.url))], {
    env: { ...process.env, FILM_TAKE: take }, stdio: "inherit",
  });
  const exited = new Promise((done) => child.on("exit", done));
  let gone = false;
  exited.then(() => (gone = true));
  for (;;) {
    const ready = await readFile(join(take, "ready.json"), "utf8").catch(() => null);
    if (ready) return { ...JSON.parse(ready), exited };
    if (gone) throw new Error("the local stack stopped before it was ready");
    await new Promise((r) => setTimeout(r, 1000));
  }
}

if (!args["render-only"]) {
  await rm(take, { recursive: true, force: true });
  await mkdir(take, { recursive: true });
  if (args.base) {
    if (!args.link) throw new Error("--base needs --link, the public address of our test page");
    const fix = args.fix ? async () => void execFileSync(args.fix, { shell: true, stdio: "inherit" }) : undefined;
    if (!fix) throw new Error("--base needs --fix, a command that puts the fixed test page in place");
    await capture({ base: args.base, link: args.link, fixturePage: args.page ?? args.link, fix, take });
  } else {
    const local = await localStack();
    try {
      await capture({ ...local, fix: async () => void (await fetch(local.fix)), take });
    } finally {
      await fetch(local.stop).catch(() => {});
      await local.exited;
    }
  }
}
const meta = JSON.parse(await readFile(join(take, "meta.json"), "utf8"));

// The story must be what really happened. If a run came out otherwise, stop.
const page = (name) => readFile(join(take, "site", `${name}.html`), "utf8");
const [before, after] = [await page("before"), await page("after")];
const need = (ok, what) => {
  if (!ok) throw new Error(`this take cannot be used: ${what}. Run the build again.`);
};
need(before.includes("stamp-declined") && before.includes('class="opening">Unfortunately'), "the first letter does not open with Unfortunately");
need(before.includes("is-proven") && before.includes("is-arguable"), "the first letter lacks a proven or an arguable reason");
need(!after.includes('class="opening">Unfortunately'), "the second letter still opens with Unfortunately");
need(/<li>Fixed \(I ran the same check again/.test(after), "the second letter does not say anything was fixed");
need((await page("hackathon")).includes("Regrettably, we are still arguing about this one."), "the hackathon letter has changed");

await mkdir(film, { recursive: true });
const silent = join(film, "silent.mp4");
const final = join(film, "unfortunately-v1.mp4");
const line = await render({ take, meta, words, out: silent });
await soundtrack(line.sounds, line.seconds, join(film, "sound.wav"));
const ffmpeg = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a], { stdio: "inherit" });
ffmpeg("-i", silent, "-i", join(film, "sound.wav"), "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", final);

// One frame a second on a contact sheet, six stills, and the frame after each cut.
const rows = Math.ceil(line.seconds / 6);
ffmpeg("-i", final, "-vf", `fps=1,scale=320:180,tile=6x${rows}:padding=4:color=white`, "-frames:v", "1", join(film, "contact.png"));
for (const [i, name] of ["open-back", "circled", "proven-shot", "new-letter", "how-3", "end"].entries()) {
  const shot = line.shots.find((s) => s.name === name);
  ffmpeg("-ss", String(shot.to - 0.2), "-i", final, "-frames:v", "1", join(film, `still-${i + 1}-${name}.png`));
}
const cuts = line.shots.map((s) => `eq(n\\,${Math.round(s.from * FPS) + 1})`).join("+");
ffmpeg("-i", final, "-vf", `select='${cuts}',scale=384:216,tile=6x${Math.ceil(line.shots.length / 6)}:padding=4:color=white`, "-frames:v", "1", join(film, "cuts.png"));

await writeFile(join(film, "credits.txt"), [
  "Sounds: made in code (tools/film/sound.mjs). No samples or downloads. No music, no voice.",
  "Fonts: Anton and Courier Prime, SIL Open Font License 1.1 (public/fonts/OFL-*.txt).",
  "Art: the site's own SVGs (tools/art.ts). Screens: pages served by this program during the take.",
  `Take made ${meta.at} from ${args.base ? meta.base : "this machine"}.`,
  "",
].join("\n"));
await writeFile(join(film, "timeline.txt"), line.shots.map((s) => `${s.from.toFixed(1)}-${s.to.toFixed(1)}  ${s.name}`).join("\n"));
await rm(silent);
console.log(`${final}: ${line.seconds.toFixed(1)} s, ${((await stat(final)).size / 1e6).toFixed(1)} MB`);
