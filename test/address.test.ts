import { test } from "node:test";
import assert from "node:assert/strict";
import { checkUrl, isPublicIp, resolvePublic } from "../src/address.ts";
import { testAllowance } from "../src/test-allowance.ts";
import { startProxy } from "../src/proxy.ts";

const refused = (link: string) => assert.throws(() => checkUrl(link), Error, `${link} must be refused`);

test("public links pass", () => {
  assert.equal(checkUrl("https://example.com/a?b=1").hostname, "example.com");
  assert.equal(checkUrl("http://93.184.216.34/").hostname, "93.184.216.34");
  assert.equal(checkUrl("https://[2606:4700:4700::1111]/").hostname, "[2606:4700:4700::1111]");
});

test("private, loopback, link-local and metadata addresses are refused", () => {
  for (const host of [
    "127.0.0.1", "127.9.9.9", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1",
    "169.254.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "[::1]", "[::]", "[fe80::1]", "[fc00::1]", "[fd00:ec2::254]", "[ff02::1]",
  ]) refused(`http://${host}/`);
});

test("mapped and embedded IPv6 forms are refused", () => {
  for (const host of [
    "[::ffff:127.0.0.1]", "[::ffff:10.0.0.1]", "[::ffff:a9fe:a9fe]", "[::127.0.0.1]",
    "[64:ff9b::7f00:1]", "[2002:7f00:1::]", "[2001:0:1::1]",
  ]) refused(`http://${host}/`);
});

test("odd number formats are refused", () => {
  for (const host of ["2130706433", "0x7f000001", "0177.0.0.1", "127.1", "0x7f.1", "017700000001", "3232235777", "0", "127.0.0.1."]) {
    refused(`http://${host}/`);
  }
});

test("local names, other schemes, ports and credentials are refused", () => {
  for (const link of [
    "http://localhost/", "http://intranet/", "http://printer.local/", "http://db.internal/",
    "http://run--runner.sprite.internal/", "http://app.flycast/", "file:///etc/passwd", "ftp://example.com/",
    "data:text/html,hi", "javascript:alert(1)", "https://example.com:8080/", "https://user:pw@example.com/", "not a link",
  ]) refused(link);
});

test("a name pointing at a private address is refused, also when one answer of several is private", async () => {
  await assert.rejects(resolvePublic("evil.example", async () => ["10.0.0.5"]), /not public/);
  await assert.rejects(resolvePublic("evil.example", async () => ["93.184.216.34", "::1"]), /not public/);
  assert.deepEqual(await resolvePublic("ok.example", async () => ["93.184.216.34"]), ["93.184.216.34"]);
});

test("isPublicIp rejects anything that is not an address", () => {
  assert.equal(isPublicIp("example.com"), false);
  assert.equal(isPublicIp("fe80::1%eth0"), false);
});

test("the test allowance needs the test runner and .test names", () => {
  assert.throws(() => testAllowance({ hosts: { "localhost": 1 } }), /\.test/);
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.throws(() => testAllowance({ hosts: { "a.test": 1 } }), /test runner/);
  } finally {
    process.env.NODE_TEST_CONTEXT = context;
  }
  process.env.NODE_ENV = "production";
  try {
    assert.throws(() => testAllowance({ hosts: { "a.test": 1 } }), /test runner/);
  } finally {
    delete process.env.NODE_ENV;
  }
});

test("the proxy ignores a hand made allowance", async () => {
  await assert.rejects(startProxy({ test: { hosts: { "a.test": 1 } } }), /unknown test allowance/);
});
