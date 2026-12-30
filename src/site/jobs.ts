// One review at a time, a short line behind it, and the events a waiting page listens to.
// Nothing here uses a timer: an idle server has nothing to wake up for.
import { createQueue, newRunId } from "../runner.ts";
import { createAsides } from "./asides.ts";

export const MAX_WAITING = 5;

export type Event =
  | { type: "queue"; ahead: number }
  | { type: "step"; n: number; text: string; seconds: number; aside?: string }
  | { type: "done" };

export interface Job {
  id: string;
  /** Who asked for what, so a second click lands on the same run. */
  key: string;
  url: string;
  started: number;
  running: boolean;
  steps: Extract<Event, { type: "step" }>[];
  listeners: Set<(event: Event) => void>;
  finished: Promise<unknown>;
}

export function createJobs() {
  const enqueue = createQueue(MAX_WAITING);
  const jobs = new Map<string, Job>();
  let tail: Promise<unknown> = Promise.resolve();

  const send = (job: Job, event: Event) => {
    for (const listener of job.listeners) listener(event);
  };
  /** How many reviews are in front of this one. */
  const ahead = (job: Job) => [...jobs.keys()].indexOf(job.id);

  return {
    get: (id: string) => jobs.get(id),
    find: (key: string) => [...jobs.values()].find((j) => j.key === key),
    full: () => jobs.size > MAX_WAITING,
    ahead,
    /** Resolves when everything accepted so far has finished. */
    idle: () => tail.then(() => {}),
    start(key: string, url: string, work: (id: string, say: (text: string) => void) => Promise<unknown>): Job {
      const job: Job = { id: newRunId(), key, url, started: Date.now(), running: false, steps: [], listeners: new Set(), finished: Promise.resolve() };
      jobs.set(job.id, job);
      const asides = createAsides();
      const say = (text: string) => {
        const aside = asides(text);
        const event = {
          type: "step" as const,
          n: job.steps.length + 1,
          text,
          seconds: Math.round((Date.now() - job.started) / 100) / 10,
          ...(aside && { aside }),
        };
        job.steps.push(event);
        send(job, event);
      };
      const done = enqueue(async () => {
        job.running = true;
        job.started = Date.now();
        send(job, { type: "queue", ahead: 0 });
        await work(job.id, say);
      })
        .catch((error) => console.error(`review ${job.id} failed: ${(error as Error).name}`))
        .finally(() => {
          jobs.delete(job.id);
          send(job, { type: "done" });
          job.listeners.clear();
          for (const other of jobs.values()) send(other, { type: "queue", ahead: ahead(other) });
        });
      job.finished = done;
      tail = Promise.allSettled([tail, done]);
      return job;
    },
  };
}

/** A sliding window per caller. Old entries are dropped when somebody next knocks. */
export function createLimit(max: number, windowMs: number) {
  const seen = new Map<string, number[]>();
  return (who: string, now = Date.now()): boolean => {
    for (const [key, times] of seen) {
      const fresh = times.filter((t) => now - t < windowMs);
      if (fresh.length) seen.set(key, fresh);
      else seen.delete(key);
    }
    const times = seen.get(who) ?? [];
    if (times.length >= max) return false;
    seen.set(who, [...times, now]);
    return true;
  };
}
