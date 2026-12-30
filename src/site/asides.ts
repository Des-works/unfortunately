// The clerk's dry asides on the running memo. Each follows a step that really
// happened, says nothing about the site, and they are kept well apart.
export const ASIDE_GAP_MS = 10_000;

const ASIDES: [RegExp, string][] = [
  [/^Closed the cookie banner/, "The Department takes its biscuits elsewhere."],
  [/^Read and scrolled/, "The clerk licked a finger before scrolling, which helps nothing."],
  [/^Watched the first page/, "The clerk waited. Waiting is most of the job."],
  [/^Followed a link/, "Off down the corridor, clipboard first."],
  [/^That page did not open/, "A locked door. The clerk knocked, politely."],
  [/^Stopped the 3D drawing/, "The spinning things have been asked to hold still."],
  [/^Typed /, "Typed with two fingers, as is departmental custom."],
  [/^Looked for a way in/, "The clerk also tried the side entrance."],
  [/^Took what I saw/, "The opinion desk has been woken. Nobody enjoys this."],
];

/** One per run for each new step; nothing if the last one was too recent. */
export function createAsides(gap = ASIDE_GAP_MS) {
  let last = -Infinity;
  return (step: string, now = Date.now()): string | undefined => {
    const found = now - last >= gap ? ASIDES.find(([when]) => when.test(step))?.[1] : undefined;
    if (found) last = now;
    return found;
  };
}
