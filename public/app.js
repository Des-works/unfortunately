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

  /** The clerk types the line. The words are all there for a screen reader at once. */
  function type(node, text) {
    if (still) return void (node.textContent = text);
    node.setAttribute("aria-label", text);
    let i = 0;
    const next = () => {
      i += 2;
      node.textContent = text.slice(0, i);
      if (i < text.length) requestAnimationFrame(next);
    };
    next();
  }

  const finish = () => {
    source.close();
    location.reload();
  };
  source.addEventListener("step", (event) => {
    const step = JSON.parse(event.data);
    if (list.querySelector(`[data-n="${step.n}"]`)) return;
    const item = document.createElement("li");
    item.dataset.n = step.n;
    const time = document.createElement("time");
    time.textContent = `${step.seconds.toFixed(1)} s`;
    const words = document.createElement("code");
    item.append(time, " ", words);
    list.append(item);
    type(words, step.text);
    item.scrollIntoView({ block: "nearest" });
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
