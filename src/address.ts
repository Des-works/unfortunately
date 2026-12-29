// Address safety: which links and which IP addresses may be opened.
import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

const blocked4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4], ["168.63.129.16", 32],
] as const) blocked4.addSubnet(net, bits, "ipv4");

// IPv6 is allow-list first: only global unicast, minus the ranges inside it that
// tunnel or embed other addresses, or are reserved.
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const blocked6 = new BlockList();
for (const [net, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) blocked6.addSubnet(net, bits, "ipv6");

export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked4.check(ip, "ipv4");
  if (family === 6) {
    if (ip.includes("%")) return false;
    return global6.check(ip, "ipv6") && !blocked6.check(ip, "ipv6");
  }
  return false;
}

const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan", ".intranet", ".flycast", ".onion"];

/** Reason a host name is refused before any lookup, or null. */
export function refusedName(host: string): string | null {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (isIP(h)) return isPublicIp(h) ? null : "not a public address";
  if (!h.includes(".")) return "not a public host name";
  if (h === "localhost" || LOCAL_SUFFIXES.some((s) => h.endsWith(s))) return "a local or internal name";
  return null;
}

export class Refused extends Error {
  readonly kind: "refused" | "dns";
  constructor(message: string, kind: "refused" | "dns" = "refused") {
    super(message);
    this.kind = kind;
  }
}

/** Parse a pasted link. Number formats (decimal, hex, octal, short) are normalised by URL. */
export function checkUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Refused("that is not a link");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Refused("only http and https links are opened");
  if (url.username || url.password) throw new Refused("links carrying a user name or password are not opened");
  if (url.port !== "") throw new Refused("only the standard web ports 80 and 443 are opened");
  const reason = refusedName(url.hostname);
  if (reason) throw new Refused(reason);
  return url;
}

export type Resolver = (host: string) => Promise<string[]>;

export const systemResolve: Resolver = async (host) => {
  const found = await lookup(host, { all: true, verbatim: true });
  return found.map((a) => a.address);
};

/** Resolve once and refuse if any answer is not public. The caller dials what is returned. */
export async function resolvePublic(host: string, resolve: Resolver = systemResolve): Promise<string[]> {
  const bare = host.replace(/^\[|\]$/g, "");
  const reason = refusedName(bare);
  if (reason) throw new Refused(reason);
  if (isIP(bare)) return [bare];
  let addresses: string[];
  try {
    addresses = await resolve(bare);
  } catch {
    throw new Refused("the name does not resolve", "dns");
  }
  if (addresses.length === 0) throw new Refused("the name does not resolve", "dns");
  if (!addresses.every(isPublicIp)) throw new Refused("the name points at an address that is not public");
  return [...addresses].sort((a, b) => isIP(a) - isIP(b));
}
