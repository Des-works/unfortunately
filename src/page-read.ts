// Reads what a visitor can see. Everything returned is untrusted data.
import type { Page } from "playwright";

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
  codeBlocks: number;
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
    const visible = (el: Element) => {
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
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    let nodes = 0;
    for (let node = walker.nextNode(); node && nodes < 8000; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue?.trim()) continue;
      if (parent.closest("script,style,noscript,template,code,pre,kbd,samp,textarea,select,[contenteditable]")) continue;
      if (!visible(parent)) continue;
      nodes++;
      let block: Element = parent;
      while (block.parentElement && /^(inline|contents)$/.test(getComputedStyle(block).display)) block = block.parentElement;
      blocks.set(block, (blocks.get(block) ?? "") + node.nodeValue);
      const r = parent.getBoundingClientRect();
      if (r.top < innerHeight && r.bottom > 0 && !parent.closest("a,button,nav,[role=button],[role=navigation]")) {
        first.set(block, (first.get(block) ?? "") + node.nodeValue);
      }
    }
    const unique = (m: Map<Element, string>, n: number) =>
      [...new Set([...m.values()].map((s) => clip(s)).filter(Boolean))].slice(0, n);

    const secretSelector =
      "input[type=password],input[type=email],input[type=file],input[type=tel],input[autocomplete^=cc-]";
    const forms = [...document.forms];
    const formIdOf = (el: Element) => {
      const form = (el as HTMLInputElement).form ?? el.closest("form");
      return form ? String(forms.indexOf(form as HTMLFormElement)) : "";
    };
    const fieldEls = [...document.querySelectorAll("input,textarea,select")].slice(0, 60);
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

    const buttonEls = [...document.querySelectorAll("button,input[type=submit],input[type=button],[role=button]")].slice(0, 80);
    const buttons = buttonEls.map((el) => {
      let afterField = "";
      for (const f of fieldEls) {
        if (f.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) afterField = f.getAttribute("data-uf") ?? afterField;
      }
      const form = (el as HTMLButtonElement).form ?? el.closest("form");
      return {
        id: mark(el),
        text: clip((el as HTMLInputElement).value && el.tagName === "INPUT"
          ? (el as HTMLInputElement).value
          : (el as HTMLElement).innerText || el.getAttribute("aria-label"), 80),
        visible: visible(el),
        formId: formIdOf(el),
        afterField,
        formTarget: form ? (form as HTMLFormElement).action : "",
      };
    });

    const links = [...document.querySelectorAll("a[href]")].slice(0, 200).map((el) => ({
      href: (el as HTMLAnchorElement).href.slice(0, 500),
      text: clip((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.textContent, 80),
      visible: visible(el),
    }));

    const bigVisual = [...document.querySelectorAll("canvas,video,img,svg,iframe")].some((el) => {
      const r = el.getBoundingClientRect();
      const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
      const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      return visible(el) && w * h > innerWidth * innerHeight * 0.2;
    });

    const busy =
      [...document.querySelectorAll("progress,[role=progressbar],[aria-busy=true],.spinner,.loader,.loading")].some(visible) ||
      [...blocks.values()].some((s) => /^\W*(loading|please wait|analy[sz]ing|checking|working|thinking|generating)\b.{0,40}$/i.test(clip(s)));

    // A layer that sits over the page, or a banner that talks about cookies.
    let overlay: { text: string; covers: boolean; buttons: { id: string; text: string }[] } | null = null;
    for (const el of [...document.querySelectorAll("body *")].slice(0, 3000)) {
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
      lines: unique(blocks, 1200),
      codeBlocks: document.querySelectorAll("pre").length,
      firstScreen: [
        ...unique(first, 100),
        ...fields.filter((f) => f.visible).map((f) => f.label),
      ],
      bigVisual,
      fields,
      buttons,
      links,
      hasPassword: Boolean(document.querySelector("input[type=password]")),
      media: document.querySelectorAll("img,canvas,video,svg,iframe,table").length,
      busy,
      overlay,
    };
  });
}
