// The only way to let the proxy reach local test pages or to fake DNS.
// It works only inside the Node test runner. There is no flag, setting or request
// that turns it on, and the command line never creates one.
import type { Resolver } from "./address.ts";
import type { Socket } from "node:net";

export interface TestHooks {
  /** Names ending in ".test" mapped to a local port. */
  hosts?: Record<string, number>;
  resolve?: Resolver;
  dial?: (address: string, port: number) => Socket;
}

const issued = new WeakSet<TestHooks>();

export function testAllowance(hooks: TestHooks): TestHooks {
  if (!process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === "production") {
    throw new Error("the test allowance only exists inside the test runner");
  }
  for (const host of Object.keys(hooks.hosts ?? {})) {
    if (!host.endsWith(".test")) throw new Error("test hosts must end in .test");
  }
  const frozen = Object.freeze({ ...hooks });
  issued.add(frozen);
  return frozen;
}

export function isIssued(hooks: TestHooks): boolean {
  return issued.has(hooks);
}
