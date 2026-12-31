// The backup for judging week: a static folder with no server behind it.
// One command, output in loop/backup:
//   node tools/backup/build.mjs
// While the live site is up, save the letters in its filing cabinet as well:
//   node tools/backup/build.mjs --from https://control-casia.sprites.app
// What was saved that way is kept in loop/backup-cabinet and used by later builds.
import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readFiled } from "../../src/store.ts";
import { cabinetPage, homePage, letterPage } from "../../src/site/views.ts";

const LIVE = "https://control-casia.sprites.app";
const repo = fileURLToPath(new URL("../../", import.meta.url));
const { values: args } = parseArgs({ options: { from: { type: "string" }, film: { type: "string" }, out: { type: "string" }, saved: { type: "string" } } });
const out = args.out ?? join(repo, "loop", "backup");
const saved = args.saved ?? join(repo, "loop", "backup-cabinet");
const film = args.film ?? join(repo, "loop", "film", "unfortunately-v1.mp4");
const pub = join(repo, "public");
const exists = (path) => stat(path).then(() => true, () => false);
const put = async (path, body) => {
  await mkdir(dirname(join(out, path)), { recursive: true });
  await writeFile(join(out, path), body);
};

/** The letters about this project, taken from the running site exactly as it serves them. */
async function fetchCabinet(root) {
  const get = async (path) => {
    const res = await fetch(root + path, { redirect: "error", signal: AbortSignal.timeout(90_000) });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  const drawer = (await get("/cabinet")).toString("utf8");
  const ids = [...new Set([...drawer.matchAll(/href="\/letter\/([\w-]{16})"/g)].map((m) => m[1]))];
  if (!ids.length) throw new Error("the cabinet there has no letters, so the copy already saved is left as it is");
  // Gather everything first: a half fetched drawer must not replace a whole one.
  const files = [["cabinet.html", drawer]];
  for (const id of ids) {
    const letter = (await get(`/letter/${id}`)).toString("utf8");
    files.push([`letter-${id}.html`, letter]);
    for (const [, shot] of letter.matchAll(/(?:href|src)="\/(letter\/[\w-]{16}\/shot\/[\w-]+\.jpg)"/g)) files.push([shot, await get(`/${shot}`)]);
  }
  await rm(saved, { recursive: true, force: true });
  for (const [path, body] of files) {
    await mkdir(dirname(join(saved, path)), { recursive: true });
    await writeFile(join(saved, path), body);
  }
  await writeFile(join(saved, "taken.txt"), new Date().toISOString());
}

/** A page of the site, made to stand alone: relative links, no script and nothing to send. */
function standAlone(html, note = "Saved copy. Nothing on this page is live.") {
  return html
    .replace(/<script\b[^>]*><\/script>\n?/g, "")
    .replace(/<noscript>[\s\S]*?<\/noscript>\n?/g, "")
    .replace(/<link rel="preload"[^>]*>\n?/g, "")
    .replace(/<form\b[\s\S]*?<\/form>\n?/g, "")
    .replace(/<button\b[\s\S]*?<\/button>\n?/g, "")
    .replace(/<p>Keep this address\.[\s\S]*?<\/p>\n?/g, "")
    .replace(/(<meta property="og:image" content=")[^"]*"/, '$1share.png"')
    .replace(/>Submit a link</g, ">Front page<")
    .replace(/(href|src)="\/(?:letter\/([\w-]{16}))"/g, '$1="letter-$2.html"')
    .replace(/(href|src)="\/(example|hackathon|cabinet)"/g, '$1="$2.html"')
    .replace(/(href|src)="\/"/g, '$1="index.html"')
    .replace(/(href|src)="\/(?!\/)/g, '$1="')
    .replace(/<\/header>/, `</header>\n<p class="stamped-note">${note}</p>`);
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
let failed = "";
if (args.from) await fetchCabinet(args.from.replace(/\/$/, "")).catch((error) => (failed = error.message));

for (const folder of ["art", "fonts"]) await cp(join(pub, folder), join(out, folder), { recursive: true });
await cp(join(pub, "share.png"), join(out, "share.png"));
await put("style.css", (await readFile(join(pub, "style.css"), "utf8")).replace(/url\("\//g, 'url("'));

for (const place of ["example", "hackathon"]) {
  const filed = await readFiled(join(pub, place));
  if (!filed) throw new Error(`public/${place}/letter.json cannot be read`);
  await put(`${place}.html`, standAlone(letterPage("", filed, { place, shots: `/${place}/shot` })));
  const shots = (await readdir(join(pub, place))).filter((n) => n.endsWith(".jpg"));
  for (const name of shots) await put(`${place}/shot/${name}`, await readFile(join(pub, place, name)));
}

let letters = 0;
if (await exists(join(saved, "cabinet.html"))) {
  const taken = (await readFile(join(saved, "taken.txt"), "utf8")).slice(0, 10);
  const note = `Saved copy, taken on ${taken}. Letters filed after that are not here.`;
  for (const name of await readdir(saved)) {
    if (!name.endsWith(".html")) continue;
    await put(name, standAlone(await readFile(join(saved, name), "utf8"), note));
    if (name.startsWith("letter-")) letters++;
  }
  if (await exists(join(saved, "letter"))) await cp(join(saved, "letter"), join(out, "letter"), { recursive: true });
} else {
  const empty = cabinetPage("", []).replace(/<p class="empty">[\s\S]*?<\/p>/, '<p class="empty">No letter about this project is saved in this copy.</p>')
    .replace("Every letter it has written to itself is in this drawer. ", "");
  await put("cabinet.html", standAlone(empty));
}

const hasFilm = await exists(film);
let poster = "";
if (hasFilm) {
  await cp(film, join(out, "film.mp4"));
  // The first frame is half typed. A frame with the stamp on it says more.
  try {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "4.8", "-i", film, "-frames:v", "1", join(out, "poster.jpg")]);
    poster = ' poster="poster.jpg"';
  } catch {
    console.warn("no ffmpeg: the film has no poster picture");
  }
}
// The front page keeps the letterhead and the note, and drops the form: there is nobody to send it to.
const front = `<div class="desk">
<h1>The live clerk may be asleep.</h1>
<p>Dear Applicant,</p>
<p>The live site runs on a hosting credit that may run out. Try it first: <a href="${LIVE}">${LIVE}</a></p>
<p>If it does not answer, nothing on this page will open your link either. What follows was saved from real runs, to read and to watch.</p>
<p>Each reason in a letter is marked <b class="tag proven">Proven</b>, with a receipt, or <b class="tag arguable">Arguable</b>, which is the clerk's opinion.</p>
${hasFilm ? `<h2>The film</h2>\n<video controls preload="metadata"${poster} src="film.mp4" style="width:100%;height:auto"></video>` : ""}
<h2>Saved letters</h2>
<ul>
<li><a href="example.html">The example, made on our own test page</a></li>
<li><a href="hackathon.html">The letter we wrote to this hackathon</a></li>
<li><a href="cabinet.html">The filing cabinet: letters about this project</a></li>
</ul>
$1
</div>`;
const home = homePage("").replace(/<div class="desk">[\s\S]*?(<aside class="sticky">[\s\S]*?<\/aside>)\n<\/div>/, front);
if (!home.includes("may be asleep")) throw new Error("the home page has changed shape and was not rewritten");
await put("index.html", standAlone(home, "Backup page for judging week."));

console.log(`${out}: example, hackathon letter, ${letters} cabinet letter${letters === 1 ? "" : "s"}, ${hasFilm ? `film from ${film} (${(await stat(film)).mtime.toISOString().slice(0, 16)})` : "NO FILM"}`);
if (failed) {
  console.error(`could not fetch from ${args.from}: ${failed}`);
  process.exitCode = 1;
}
