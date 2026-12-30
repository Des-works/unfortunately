// Every sound is made here from noise and sines. No samples, no downloads.
import { writeFile } from "node:fs/promises";

const RATE = 48000;

export async function soundtrack(events, seconds, out) {
  const mix = new Float32Array(Math.ceil(seconds * RATE));
  // Seeded, so a rebuild sounds the same.
  let seed = 7;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  const lowpass = (hz) => {
    const a = 1 - Math.exp((-2 * Math.PI * hz) / RATE);
    let y = 0;
    return (x) => (y += a * (x - y));
  };
  const band = (lo, hi) => {
    const low = lowpass(lo);
    const high = lowpass(hi);
    return (x) => high(x) - low(x);
  };
  const add = (at, length, make) => {
    const start = Math.round(at * RATE);
    for (let i = 0; i < length * RATE; i++) {
      const v = make(i / RATE);
      if (start + i >= 0 && start + i < mix.length) mix[start + i] += v;
    }
  };
  const decay = (t, tau) => Math.min(1, t / 0.001) * Math.exp(-t / tau);

  const kinds = {
    key(at, i) {
      const strike = band(900 + (i % 5) * 120, 5200);
      add(at, 0.06, (t) => strike(noise()) * decay(t, 0.006) * 0.55 + Math.sin(2 * Math.PI * 190 * t) * decay(t, 0.012) * 0.16);
    },
    press(at) {
      const strike = band(300, 2600);
      add(at, 0.16, (t) => strike(noise()) * decay(t, 0.018) * 0.7 + Math.sin(2 * Math.PI * 120 * t) * decay(t, 0.03) * 0.35);
    },
    cut(at) {
      const tick = band(1800, 7000);
      add(at, 0.07, (t) => tick(noise()) * decay(t, 0.012) * 0.3);
    },
    paper(at) {
      const sheet = band(700, 6000);
      let grain = 0;
      add(at, 0.34, (t) => {
        if (noise() > 0.995) grain = 1;
        grain *= 0.994;
        return sheet(noise()) * (0.12 + grain * 0.45) * Math.sin(Math.PI * Math.min(1, t / 0.34));
      });
    },
    stamp(at) {
      const body = lowpass(420);
      const slap = band(1200, 6500);
      add(at, 0.45, (t) =>
        Math.sin(2 * Math.PI * (95 - 60 * t) * t) * decay(t, 0.07) * 0.85 + body(noise()) * decay(t, 0.045) * 1.6 + slap(noise()) * decay(t, 0.008) * 0.7);
    },
    drawer(at) {
      const rumble = lowpass(380);
      add(at, 0.7, (t) => rumble(noise()) * Math.min(1, t / 0.05) * (0.9 + 0.5 * Math.sin(2 * Math.PI * 31 * t)) * (t < 0.62 ? 0.75 : 0));
      const thud = lowpass(700);
      add(at + 0.62, 0.25, (t) => thud(noise()) * decay(t, 0.03) * 1.5 + Math.sin(2 * Math.PI * 70 * t) * decay(t, 0.05) * 0.6);
    },
  };
  let n = 0;
  for (const e of events) kinds[e.kind]?.(e.t, n++);

  const wav = Buffer.alloc(44 + mix.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + mix.length * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(mix.length * 2, 40);
  for (let i = 0; i < mix.length; i++) wav.writeInt16LE(Math.round(Math.tanh(mix[i] * 0.75) * 0.89 * 32767), 44 + i * 2);
  await writeFile(out, wav);
}
