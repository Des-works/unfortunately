// Small conveniences. The site works without them.
"use strict";

for (const form of document.querySelectorAll('form[action="/review"]')) {
  const button = form.querySelector("button[type=submit]");
  const label = button.innerHTML;
  form.addEventListener("submit", (event) => {
    if (form.dataset.sent) return event.preventDefault();
    form.dataset.sent = "yes";
    button.setAttribute("aria-disabled", "true");
    button.textContent = "Sending";
  });
  // Coming back with the back button must give a working form again.
  addEventListener("pageshow", () => {
    delete form.dataset.sent;
    button.removeAttribute("aria-disabled");
    button.innerHTML = label;
  });
}

for (const button of document.querySelectorAll("button.print")) {
  button.hidden = false;
  button.addEventListener("click", () => print());
}

const waiting = document.querySelector(".waiting");
if (waiting) {
  const list = waiting.querySelector(".memos");
  const queue = waiting.querySelector(".queue");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const source = new EventSource(waiting.dataset.events);

  // Lines are typed one after another, a frame at a time: no timers.
  const lines = [];
  let typing = false;
  let over = false;

  function type() {
    const line = lines.shift();
    typing = Boolean(line);
    if (!line) return void (over && location.reload());
    const [item, node, text] = line;
    list.append(item);
    let i = 0;
    const next = () => {
      // Faster when lines are waiting, so the memo never falls far behind.
      i = still || document.hidden ? text.length : i + 2 + 2 * lines.length;
      node.textContent = text.slice(0, i);
      item.scrollIntoView({ block: "nearest" });
      if (i < text.length) requestAnimationFrame(next);
      else type();
    };
    next();
  }

  function line(n, seconds, text, aside) {
    const item = document.createElement("li");
    item.dataset.n = n;
    if (aside) item.className = "aside-line";
    const time = document.createElement("time");
    time.textContent = seconds;
    const words = document.createElement(aside ? "em" : "code");
    words.setAttribute("aria-label", text);
    if (aside) words.className = "aside";
    item.append(time, " ", words);
    lines.push([item, words, text]);
  }

  const seen = new Set([...list.children].map((item) => item.dataset.n));
  const finish = () => {
    source.close();
    over = true;
    if (!typing) location.reload();
  };
  source.addEventListener("step", (event) => {
    const step = JSON.parse(event.data);
    if (seen.has(String(step.n))) return;
    seen.add(String(step.n));
    line(step.n, `${step.seconds.toFixed(1)} s`, step.text, false);
    if (step.aside) line(`${step.n}a`, "", step.aside, true);
    if (!typing) type();
  });
  source.addEventListener("queue", (event) => {
    const { ahead } = JSON.parse(event.data);
    queue.textContent = ahead <= 0 ? "The clerk is looking at it now."
      : ahead === 1 ? "One link is ahead of yours. The clerk takes them one at a time."
      : `${ahead} links are ahead of yours. The clerk takes them one at a time.`;
  });
  source.addEventListener("done", finish);
  // The server answers 204 once a run is over, which closes the stream for good.
  source.addEventListener("error", () => {
    if (source.readyState === EventSource.CLOSED) finish();
  });
}
