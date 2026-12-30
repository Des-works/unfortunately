// Reads what a visitor can see. Everything returned is untrusted data.
import type { Page } from "playwright";
import type { Box } from "./types.ts";

export interface Field {
  id: string;
  tag: string;
  type: string;
  label: string;
  value: string;
  required: boolean;
  visible: boolean;
  valid: boolean;
  /** Its form, or the field itself, asks for a password, email, card, file or phone. */
  sensitive: boolean;
  formId: string;
}

export interface Control {
  id: string;
  text: string;
  visible: boolean;
  formId: string;
  afterField: string;
  formTarget: string;
}

export interface Link {
  href: string;
  text: string;
  visible: boolean;
}

export interface Snapshot {
  title: string;
  lang: string;
  ogType: string;
  lines: string[];
  headings: string[];
  /** Lines with code inside them: read as text, never treated as a leftover. */
  coded: string[];
  codeBlocks: number;
  /** The lines with each labelled picture or logo in its place, for the opinion desk. */
  outline: string[];
  firstScreen: string[];
  bigVisual: boolean;
  fields: Field[];
  buttons: Control[];
  links: Link[];
  hasPassword: boolean;
  media: number;
  busy: boolean;
  overlay: { text: string; covers: boolean; buttons: { id: string; text: string }[] } | null;
}

export async function readPage(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const clip = (s: string | null | undefined, n = 400) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
    /** The page as seen: open shadow roots and same-origin frames included. */
    const nodes: Node[] = [];
    const walk = (root: Node) => {
      for (const child of root.childNodes) {
        if (nodes.length > 40_000) return;
        nodes.push(child);
        if (child.nodeType !== 1) continue;
        const el = child as Element;
        if (el.shadowRoot) walk(el.shadowRoot);
        // A frame from another site gives no document here.
        const inner = el.tagName === "IFRAME" ? (el as HTMLIFrameElement).contentDocument : null;
        if (inner?.body) walk(inner.body);
        walk(el);
      }
    };
    walk(document);
    const elements = nodes.filter((n): n is Element => n.nodeType === 1);
    const all = (selector: string) => elements.filter((el) => el.matches(selector));
    const frameOf = (el: Element) => el.ownerDocument.defaultView?.frameElement ?? null;
    /** Distance from the top of the window, adding the frames around the element. */
    const topOf = (el: Element) => {
      let top = el.getBoundingClientRect().top;
      for (let f = frameOf(el); f; f = frameOf(f)) top += f.getBoundingClientRect().top;
      return top;
    };
    const visible = (el: Element): boolean => {
      const frame = frameOf(el);
      if (frame && !visible(frame)) return false;
      if (!(el as HTMLElement).checkVisibility({ opacityProperty: true, visibilityProperty: true } as never)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    let serial = 0;
    const mark = (el: Element) => {
      let id = el.getAttribute("data-uf");
      if (!id) {
        id = `${Date.now().toString(36)}-${serial++}`;
        el.setAttribute("data-uf", id);
      }
      return id;
    };

    const blocks = new Map<Element, string>();
    const first = new Map<Element, string>();
    const heads = new Set<Element>();
    const coded = new Set<Element>();
    const order = new Set<Element>();
    const pictures = new Map<Element, string>();
    let read = 0;
    // Space that sat in a node of its own, or a line break: without it two words run together.
    let gap = "";
    for (const node of nodes) {
      if (node.nodeType === 1 ? (node as Element).tagName === "BR" : node.nodeType === 3 && !node.nodeValue?.trim()) gap = " ";
      if (node.nodeType === 1 && (node as Element).matches("img,[role=img]") && pictures.size < 40) {
        const el = node as Element;
        const label = clip(el.getAttribute("alt") || el.getAttribute("aria-label"), 100);
        if (label && visible(el)) {
          pictures.set(el, `(picture: ${label})`);
          order.add(el);
        }
      }
      if (node.nodeType !== 3 || read >= 8000 || !node.nodeValue?.trim()) continue;
      const host = (node.parentNode as ShadowRoot | null)?.host;
      const parent = node.parentElement ?? host;
      if (!parent) continue;
      // Text under a shadow host that no slot picks up is never drawn.
      if (node.parentElement?.shadowRoot && !(node as Text).assignedSlot) continue;
      if (parent.closest("head,script,style,noscript,template,pre,textarea,select,[contenteditable]")) continue;
      if (!visible(parent)) continue;
      read++;
      let block: Element = parent;
      // Headlines are often split into one inline-block span per word; those belong together.
      let spaced = "";
      while (block.parentElement) {
        const display = getComputedStyle(block).display;
        const word = block.tagName === "SPAN" && /^inline-(block|flex)$/.test(display);
        if (!word && !/^(inline|contents)$/.test(display)) break;
        if (word) spaced = " ";
        block = block.parentElement;
      }
      if (parent.closest("code,kbd,samp")) coded.add(block);
      order.add(block);
      blocks.set(block, (blocks.get(block) ?? "") + (spaced || gap) + node.nodeValue);
      if (parent.closest("h1,h2,h3,[role=heading]")) heads.add(block);
      const r = parent.getBoundingClientRect();
      const top = topOf(parent);
      if (top < innerHeight && top + r.height > 0 && !parent.closest("a,button,nav,[role=button],[role=navigation]")) {
        first.set(block, (first.get(block) ?? "") + gap + node.nodeValue);
      }
      gap = "";
    }
    const unique = (m: Map<Element, string>, n: number) =>
      [...new Set([...m.values()].map((s) => clip(s, 600)).filter(Boolean))].slice(0, n);

    const secretSelector =
      "input[type=password],input[type=email],input[type=file],input[type=tel],input[autocomplete^=cc-]";
    const forms = all("form") as HTMLFormElement[];
    const formIdOf = (el: Element) => {
      const form = (el as HTMLInputElement).form ?? el.closest("form");
      return form ? String(forms.indexOf(form as HTMLFormElement)) : "";
    };
    const fieldEls = all("input,textarea,select").slice(0, 60);
    const fields = fieldEls
      .filter((el) => !/^(hidden|submit|button|reset|image)$/.test((el as HTMLInputElement).type))
      .map((el) => {
        const f = el as HTMLInputElement;
        const label = clip(
          [...(f.labels ?? [])].map((l) => l.textContent).join(" ") ||
            f.getAttribute("aria-label") || f.placeholder || f.name || "",
          200,
        );
        const full = `${label} ${f.placeholder ?? ""} ${f.name} ${f.autocomplete ?? ""}`;
        const form = f.form;
        return {
          id: mark(el),
          tag: el.tagName.toLowerCase(),
          type: el.tagName === "INPUT" ? f.type : el.tagName.toLowerCase(),
          label: clip(`${label} ${f.placeholder && f.placeholder !== label ? f.placeholder : ""}`, 300),
          value: clip(f.value, 200),
          required: f.required || f.getAttribute("aria-required") === "true",
          visible: visible(el),
          valid: f.validity ? f.validity.valid : true,
          sensitive:
            el.matches(secretSelector) || Boolean(form?.querySelector(secretSelector)) ||
            /password|e-?mail|\bcard\b|card.?number|\bcvv\b|\biban\b|\bphone\b|\bmessage\b|\bcomment\b|\bfeedback\b/i.test(full),
          formId: formIdOf(el),
        };
      });

    const buttonEls = all("button,input[type=submit],input[type=button],[role=button]").slice(0, 80);
    const buttons = buttonEls.map((el) => {
      let afterField = "";
      for (const f of fieldEls) {
        if (f.getRootNode() === el.getRootNode() && f.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) afterField = f.getAttribute("data-uf") ?? afterField;
      }
      const form = (el as HTMLButtonElement).form ?? el.closest("form");
      // Where a press would really send: the button's own formaction wins over the form's.
      const sends = el.getAttribute("formaction") ?? form?.getAttribute("action") ?? "";
      return {
        id: mark(el),
        text: clip((el as HTMLInputElement).value && el.tagName === "INPUT"
          ? (el as HTMLInputElement).value
          : (el as HTMLElement).innerText || el.getAttribute("aria-label"), 80),
        visible: visible(el),
        formId: formIdOf(el),
        afterField,
        formTarget: form ? new URL(sends, el.ownerDocument.baseURI).href : "",
      };
    });

    // A link drawn inside an SVG has no plain address of its own.
    const address = (el: Element): string => {
      const href = (el as HTMLAnchorElement).href as unknown;
      if (typeof href === "string") return href;
      try {
        return new URL(el.getAttribute("href")!, el.baseURI).href;
      } catch {
        return "";
      }
    };

    const links = all("a[href]").slice(0, 200).map((el) => ({
      href: address(el).slice(0, 500),
      text: clip((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.textContent, 80),
      visible: visible(el),
    }));

    const bigVisual = all("canvas,video,img,svg,iframe").some((el) => {
      const r = el.getBoundingClientRect();
      const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
      const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      return visible(el) && w * h > innerWidth * innerHeight * 0.2;
    });

    const busy =
      all("progress,[role=progressbar],[aria-busy=true],.spinner,.loader,.loading").some(visible) ||
      [...blocks.values()].some((s) => /^\W*(loading|please wait|analy[sz]ing|checking|working|thinking|generating)\b.{0,40}$/i.test(clip(s)));

    // A layer that sits over the page, or a banner that talks about cookies.
    let overlay: { text: string; covers: boolean; buttons: { id: string; text: string }[] } | null = null;
    for (const el of elements.slice(0, 3000)) {
      const position = getComputedStyle(el).position;
      const dialog = el.matches("dialog,[role=dialog],[aria-modal=true]");
      if (!(position === "fixed" || position === "sticky" || dialog) || !visible(el)) continue;
      const text = clip((el as HTMLElement).innerText, 600);
      if (!/cookie|consent/i.test(text)) continue;
      const r = el.getBoundingClientRect();
      overlay = {
        text,
        covers: r.width * r.height > innerWidth * innerHeight * 0.5,
        buttons: [...el.querySelectorAll("button,a,[role=button],input[type=button]")].slice(0, 12).map((b) => ({
          id: mark(b),
          text: clip((b as HTMLElement).innerText || (b as HTMLInputElement).value, 80),
        })),
      };
      break;
    }

    return {
      title: clip(document.title, 200),
      lang: clip(document.documentElement.lang, 20),
      ogType: clip(document.querySelector('meta[property="og:type"]')?.getAttribute("content"), 40),
      // Repeats stay: in a table or a list they are real, and dropping them miscounts it.
      lines: [...blocks.values()].map((s) => clip(s, 600)).filter(Boolean).slice(0, 1200),
      headings: [...new Set([...heads].map((h) => clip(blocks.get(h), 600)).filter(Boolean))].slice(0, 60),
      coded: [...new Set([...coded].map((c) => clip(blocks.get(c), 600)))],
      outline: [...order].map((el) => clip(pictures.get(el) ?? blocks.get(el), 600)).filter(Boolean).slice(0, 1200),
      codeBlocks: all("pre").length,
      firstScreen: [
        ...unique(first, 100),
        ...fields.filter((f) => f.visible).map((f) => f.label),
      ],
      bigVisual,
      fields,
      buttons,
      links,
      hasPassword: all("input[type=password]").length > 0,
      media: all("img,canvas,video,svg,iframe,table").length,
      busy,
      overlay,
    };
  });
}

/**
 * Where the words are on the screen now, for the red ring on a receipt.
 * Nothing is returned when they are not in view: no ring is better than a wrong one.
 */
export async function boxOf(page: Page, seen: string): Promise<Box | undefined> {
  // A receipt made of several labels joined by " / " is ringed on the first one found.
  const needles = seen.split(" / ").map((s) => s.replace(/\s+/g, " ").trim().slice(0, 80).toLowerCase()).filter(Boolean);
  const view = page.viewportSize();
  if (!view) return undefined;
  for (const frame of page.frames()) {
    const rect = await frame.evaluate((needles) => {
      const texts: Text[] = [];
      const walk = (root: Node) => {
        for (const node of root.childNodes) {
          if (node instanceof Text) texts.push(node);
          else if (node instanceof Element && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.tagName)) {
            if (node.shadowRoot) walk(node.shadowRoot);
            walk(node);
          }
        }
      };
      walk(document.body ?? document.documentElement);
      // The text as one line, remembering which node and offset each character came from.
      let hay = "";
      const at: [Text, number][] = [];
      for (const node of texts) {
        for (let i = 0; i < node.data.length; i++) {
          const c = /\s/.test(node.data[i]!) ? " " : node.data[i]!.toLowerCase();
          if (c === " " && (hay === "" || hay.endsWith(" "))) continue;
          for (const one of c) {
            hay += one;
            at.push([node, i]);
          }
        }
      }
      for (const needle of needles) {
        for (let from = hay.indexOf(needle); from !== -1; from = hay.indexOf(needle, from + 1)) {
          const range = document.createRange();
          range.setStart(...at[from]!);
          const end = at[from + needle.length - 1]!;
          range.setEnd(end[0], end[1] + 1);
          const r = range.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth) {
            return { x: r.left, y: r.top, w: r.width, h: r.height };
          }
        }
      }
      return null;
    }, needles).catch(() => null);
    if (!rect) continue;
    let { x, y } = rect;
    if (frame !== page.mainFrame()) {
      const outer = await (await frame.frameElement().catch(() => null))?.boundingBox().catch(() => null);
      if (!outer) continue;
      x += outer.x;
      y += outer.y;
    }
    const left = Math.max(0, x / view.width);
    const top = Math.max(0, y / view.height);
    const w = Math.min(1, (x + rect.w) / view.width) - left;
    const h = Math.min(1, (y + rect.h) / view.height) - top;
    if (w > 0 && h > 0) return { x: left, y: top, w, h };
  }
  return undefined;
}
