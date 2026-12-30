// Draws the Department's artwork into public/art. Run once: node tools/art.ts
import { mkdir, writeFile } from "node:fs/promises";

const dir = new URL("../public/art/", import.meta.url);
await mkdir(dir, { recursive: true });
const save = (name: string, body: string, attrs: string) =>
  writeFile(new URL(name, dir), `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>\n`);

// The knitted border, on a grid of stitches: a sad envelope, a crooked stamp and
// a reindeer facing the wrong way, with the Department's green between them.
const COLOURS: Record<string, string> = { r: "#8f2a24", c: "#efe6c8", g: "#2f5d41", y: "#d9a21b" };
const GRID = [
  "ggggggggggg",
  "ryrrryrrryr",
  "rrrrrrrrrrr",
  "rcccccccccr",
  "rccrrrrrccr",
  "rcrcrrrcrcr",
  "rcrrcccrrcr",
  "rcrrrrrrrcr",
  "rcrrcccrrcr",
  "rcrcrrrcrcr",
  "rcccccccccr",
  "rrrrrrrrrrr",
  "yryryryryry",
  "rrrrrrrrrrr",
  "rrrrrcccccr",
  "rrccccccccr",
  "rccccccccrr",
  "rcccycccrrr",
  "rccccccrrrr",
  "rrcccccrrrr",
  "rrrccccrrrr",
  "rrccrrrrrrr",
  "rccrrrrrrrr",
  "rrrrrrrrrrr",
  "yryryryryry",
  "rrrrrrrrrrr",
  "cccrrrrrrrr",
  "crccrrrrrrr",
  "rcrccrrrrrr",
  "cyrccyccrrr",
  "ccccccccccr",
  "cycycccyccr",
  "cycccccccrr",
  "rcccycccrrr",
  "rcccccccrrr",
  "rrcrrrrcrrr",
  "rrcrrrrcrrr",
  "rrrrrrrrrrr",
  "ryrrryrrryr",
  "ggggggggggg",
];
const S = 6;
let stitches = "";
GRID.forEach((row, y) => {
  [...row].forEach((key, x) => {
    stitches += `<g transform="translate(${x * S} ${y * S})" fill="${COLOURS[key]}"><ellipse cx="1.8" cy="3" rx="1.6" ry="3.4" transform="rotate(-28 1.8 3)"/><ellipse cx="4.2" cy="3" rx="1.6" ry="3.4" transform="rotate(28 4.2 3)"/></g>`;
  });
});
const W = GRID[0]!.length * S;
const H = GRID.length * S;
await save("knit.svg", `<rect width="${W}" height="${H}" fill="#5e1b18"/>${stitches}`, `width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"`);

// Uneven toner: faint specks and a couple of blotches, tiled behind the sheet's text.
let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
let specks = "";
for (let i = 0; i < 420; i++) {
  specks += `<circle cx="${(random() * 320).toFixed(1)}" cy="${(random() * 320).toFixed(1)}" r="${(0.3 + random() * 0.9).toFixed(2)}" opacity="${(0.08 + random() * 0.2).toFixed(2)}"/>`;
}
await save("grain.svg", `<g fill="#4a3d1c">${specks}</g>`, `width="320" height="320"`);

// A strip of tired tinsel held up by one staple.
let strands = "";
const colours = ["#2f5d41", "#b9892a", "#7a8c80", "#8f2a24"];
for (let i = 0; i < 260; i++) {
  const x = 6 + random() * 168;
  const sag = 16 + 22 * Math.sin((x / 180) * Math.PI) + (x > 120 ? (x - 120) * 0.25 : 0);
  const angle = random() * Math.PI * 2;
  const long = 4 + random() * 8;
  strands += `<path d="M${x.toFixed(1)} ${sag.toFixed(1)}l${(Math.cos(angle) * long).toFixed(1)} ${(Math.sin(angle) * long).toFixed(1)}" stroke="${colours[i % 4]}"/>`;
}
await save("tinsel.svg", `<g stroke-width="1.3" stroke-linecap="round">${strands}</g><path d="M78 30l30-4M79 30l1 7M107 26l2 7" stroke="#5b5f63" stroke-width="3" fill="none"/>`, `viewBox="0 0 180 66"`);

await save("hole.svg", `<circle cx="11" cy="11" r="10" fill="#56665c"/><path d="M3 8a9 9 0 0 1 14-5" stroke="#000" stroke-opacity=".35" stroke-width="2" fill="none"/>`, `viewBox="0 0 22 22"`);

await save("coffee.svg", `<g fill="none" stroke="#8a5a1e"><path d="M75 12c38-2 66 28 64 66s-32 62-68 60S10 108 12 72 40 13 75 12z" stroke-width="5" opacity=".2"/><path d="M80 18c30 4 54 28 53 60-2 30-28 56-60 54" stroke-width="2" opacity=".28"/><path d="M22 96c6 14 18 26 32 31" stroke-width="7" opacity=".12"/></g>`, `viewBox="0 0 150 150"`);

await save("seal.svg", `<rect width="32" height="32" fill="#efe6c8"/><g fill="none" stroke="#a81c1c" stroke-width="2.5"><rect x="4" y="8" width="24" height="17"/><path d="M4 8l12 10L28 8M11 23c3-3 7-3 10 0"/></g>`, `viewBox="0 0 32 32"`);
