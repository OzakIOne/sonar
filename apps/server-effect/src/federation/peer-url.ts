import { isIP } from "node:net";

const MAX_PEER_URL_LENGTH = 2048;

const LOCAL_SUFFIXES = [".local", ".lan", ".home.arpa", ".ts.net"] as const;

const isPrivateIpv4 = (address: string): boolean => {
  const parts = address.split(".").map(Number);
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
  const [first, second] = parts;
  if (first === undefined || second === undefined) return false;
  if (first === 10) return true;
  if (first === 127) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  return false;
};

const hextet = (value: string): number => Number.parseInt(value, 16);

const ipv4FromHex = (high: number, low: number): string =>
  [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");

const isPrivateIpv6 = (address: string): boolean => {
  const lower = address.toLowerCase();
  if (lower === "::1" || lower === "0:0:0:0:0:0:0:1") return true;
  if (lower.startsWith("::ffff:")) {
    const rest = lower.slice("::ffff:".length);
    const groups = rest.split(":");
    if (groups.length === 2) {
      const high = hextet(groups[0] ?? "");
      const low = hextet(groups[1] ?? "");
      if (Number.isInteger(high) && Number.isInteger(low)) {
        return isPrivateIpv4(ipv4FromHex(high, low));
      }
    }
    if (isIP(rest) === 4) return isPrivateIpv4(rest);
  }
  const firstGroup = lower.startsWith("::") ? "" : (lower.split(":")[0] ?? "");
  if (firstGroup.length === 0) return false;
  const first = hextet(firstGroup);
  if (!Number.isInteger(first)) return false;
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  return false;
};

const isLocalHostname = (hostname: string): boolean => {
  const bare =
    hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  if (isIP(bare) === 4) return isPrivateIpv4(bare);
  if (isIP(bare) === 6) return isPrivateIpv6(bare);
  if (!hostname.includes(".")) return hostname.length > 0;
  return LOCAL_SUFFIXES.some(
    (suffix) => hostname.length > suffix.length && hostname.endsWith(suffix),
  );
};

const authorityHasCredentials = (raw: string): boolean => {
  const separator = raw.indexOf("://");
  if (separator < 0) return false;
  const rest = raw.slice(separator + 3);
  const end = rest.search(/[/?#]/u);
  const authority = end < 0 ? rest : rest.slice(0, end);
  return authority.includes("@");
};

export const normalizePeerUrl = (raw: string): string | null => {
  if (raw.length === 0 || raw.length > MAX_PEER_URL_LENGTH) return null;
  if (/[\s\\]/u.test(raw)) return null;
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (authorityHasCredentials(raw) || url.username !== "" || url.password !== "") return null;
  if (raw.includes("?") || raw.includes("#") || url.search !== "" || url.hash !== "") return null;
  if (url.hostname.length === 0) return null;
  if (url.protocol === "http:" && !isLocalHostname(url.hostname)) return null;
  const pathname = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
  return `${url.protocol}//${url.host}${pathname}`;
};
