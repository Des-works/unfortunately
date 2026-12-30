// The runner as its own process, for the split tests. It can reach the local
// test pages only because it was started from inside the test runner.
//   node test/runner-child.ts <fixtures port> <listen port> <rule: yes|no>
import type { AddressInfo } from "node:net";
import { createRunnerService } from "../src/runner-service.ts";
import { testAllowance } from "../src/test-allowance.ts";

const [fixtures, port, rule] = process.argv.slice(2);
const server = createRunnerService({
  networkRule: async () => rule === "yes",
  test: testAllowance({ hosts: { "fixtures.test": Number(fixtures) } }),
});
server.listen(Number(port), "127.0.0.1", () => console.log((server.address() as AddressInfo).port));
