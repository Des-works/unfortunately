// The main thing sits behind a login, a payment or an app store, with no way to try it.
import type { Snapshot } from "../page-read.ts";

const GATE =
  /^(sign ?in|log ?in|sign ?up|register)\b|\bcreate (an |your )?(free )?account\b|\b(sign ?in|log ?in|sign ?up) (to|with)\b|\b(buy|subscribe|checkout|purchase)\b|\bpay (now|to)\b|app store|google play|download (the |our )?app|scan (the |this )?qr|join (the )?waitlist/i;
const DEMO =
  /\b(demo|try|guest|sample|examples?|preview|playground|sandbox|live)\b|without (an )?(account|signing)|no sign[- ]?up/i;
const FURNITURE = /menu|theme|dark|light|close|dismiss|accept|reject|cookie|language|toggle|navigation|^\W*$/i;

/** Something on this page can be used without passing a gate. */
export function hasWayIn(page: Snapshot): boolean {
  const demo =
    page.links.some((l) => DEMO.test(l.text) || DEMO.test(new URL(l.href, "http://x.invalid").pathname)) ||
    page.buttons.some((b) => DEMO.test(b.text));
  const field = !page.hasPassword && page.fields.some((f) => f.visible && !f.sensitive);
  const button = !page.hasPassword && page.buttons.some((b) => b.visible && !GATE.test(b.text) && !FURNITURE.test(b.text));
  return demo || field || button;
}

/** The gate a visitor meets, as words seen on the page, or null. */
export function gateOn(page: Snapshot): string | null {
  const texts = [...page.links, ...page.buttons]
    .filter((c) => c.visible && GATE.test(c.text))
    .map((c) => c.text);
  if (page.hasPassword) texts.unshift("a password box");
  if (texts.length === 0) return null;
  return [...new Set(texts)].slice(0, 3).join(" / ");
}
