// One command for the demo video.
//
//   On this machine (starts the site and our test page; needs a model):
//     MODEL_BASE_URL=... MODEL_NAME=... node tools/film/build.mjs
//   From a live site, which serves our test page itself at /test-page:
//     node tools/film/build.mjs --base https://site --fix "command that puts the fixed page in place" --live
//     (--link for a test page hosted elsewhere, --page if this machine reaches it at another address
//     than the site does. The cabinet shot needs at least one letter filed on that site.)
//   Frames and sound again from the last take:
//     node tools/film/build.mjs --render-only
//
// --live swaps the "how it works" shots to the wording for a running site. Off by default.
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
    "render-only": { type: "boolean" }, live: { type: "boolean" }, out: { type: "string" },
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
    if (!args.fix) throw new Error("--base needs --fix, a command that puts the fixed test page in place");
    const root = args.base.replace(/\/$/, "");
    const link = args.link ?? `${root}/test-page`;
    const fixturePage = args.page ?? link;
    const unfixed = async () => (await (await fetch(fixturePage)).text()).includes("[recipient name]");
    // Both are cheaper to find out now than after a run.
    if (!await unfixed()) throw new Error(`${fixturePage} does not show the unfixed test page. Remove the test-page-fixed file from the site's data folder first.`);
    const drawer = await (await fetch(`${root}/cabinet`)).text();
    if (!drawer.includes('class="files"')) throw new Error("the filing cabinet on that site is empty. It needs one letter about the project first.");
    if (args.live && !drawer.includes("on schedule")) console.warn("WARNING: no letter in the cabinet was filed on schedule, so the fourth 'how it works' shot is not yet shown to be true.");
    const fix = async () => {
      execFileSync(args.fix, { shell: true, stdio: "inherit" });
      if (await unfixed()) throw new Error("the --fix command ran and the test page is still unfixed");
    };
    await capture({ base: root, link, fixturePage, fix, take });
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
need(before.includes("is-proven"), "the first letter lacks a proven reason");
// Opinions are the model's to give. Without one the film goes on, a shot shorter.
need(!meta.after.steps.some((s) => /failed|did not work/.test(s.text)), "a step failed on the fixed page");
meta.arguable = before.includes("is-arguable");
if (!meta.arguable) console.warn("The first letter has no Arguable reason: that shot is left out.");
if (args.live) Object.assign(words, words.live);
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
// What the camera had to leave out, so that no word is half shown. For checking the frames.
await writeFile(join(film, "hidden.txt"), line.shots.map((s) => `${s.name}: ${[...(s.hidden ?? [])].join(" | ")}`).join("\n"));
await rm(silent);
console.log(`${final}: ${line.seconds.toFixed(1)} s, ${((await stat(final)).size / 1e6).toFixed(1)} MB`);
