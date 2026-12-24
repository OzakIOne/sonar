import { Result } from "effect";
import { describe, expect, test } from "vitest";
import { isAddressAllowed, networksWithin, normalizeAllowedNetworks } from "./allowed-networks.ts";

const normalized = (entries: ReadonlyArray<string>) => {
  const result = normalizeAllowedNetworks(entries);
  if (Result.isFailure(result)) throw new Error(result.failure);
  return result.success;
};

describe("allowed networks", () => {
  test("normalizes IPv4 addresses and clears host bits", () => {
    expect(normalized(["192.0.2.7"])).toEqual(["192.0.2.7/32"]);
    expect(normalized(["192.0.2.7/24", "10.1.2.3/8"])).toEqual(["192.0.2.0/24", "10.0.0.0/8"]);
    expect(normalized(["0.0.0.0/0"])).toEqual(["0.0.0.0/0"]);
  });

  test("normalizes IPv6 and IPv4-mapped IPv6 networks", () => {
    expect(normalized(["2001:db8:1:2:aaaa::1/64"])).toEqual(["2001:db8:1:2::/64"]);
    expect(normalized(["::ffff:192.0.2.7"])).toEqual(["192.0.2.7/32"]);
    expect(normalized(["::ffff:192.0.2.7/120"])).toEqual(["192.0.2.0/24"]);
    expect(normalized(["::/0"])).toEqual(["::/0"]);
  });

  test("removes duplicates and rejects invalid entries", () => {
    expect(normalized(["10.0.0.0/8", "10.1.2.3/8", "10.0.0.0/8"])).toEqual(["10.0.0.0/8"]);
    expect(Result.isFailure(normalizeAllowedNetworks(["not-an-ip"]))).toBe(true);
    expect(Result.isFailure(normalizeAllowedNetworks(["10.0.0.0/33"]))).toBe(true);
  });

  test("matches addresses including IPv4-mapped IPv6 and /0", () => {
    const ipv4 = ["192.0.2.0/24"];
    expect(isAddressAllowed({ networks: ipv4, address: "192.0.2.9" })).toBe(true);
    expect(isAddressAllowed({ networks: ipv4, address: "::ffff:192.0.2.9" })).toBe(true);
    expect(isAddressAllowed({ networks: ipv4, address: "198.51.100.9" })).toBe(false);
    expect(isAddressAllowed({ networks: ipv4, address: null })).toBe(false);
    expect(isAddressAllowed({ networks: [], address: null })).toBe(true);
    expect(isAddressAllowed({ networks: ["0.0.0.0/0"], address: "203.0.113.4" })).toBe(true);
    expect(isAddressAllowed({ networks: ["::/0"], address: "2001:db8::1" })).toBe(true);
    expect(isAddressAllowed({ networks: ["::/0"], address: "203.0.113.4" })).toBe(false);
  });

  test("checks that each child network is inside one parent network", () => {
    expect(
      networksWithin({
        child: ["10.1.0.0/16", "10.2.0.0/16"],
        parent: ["10.0.0.0/8"],
      }),
    ).toBe(true);
    expect(
      networksWithin({
        child: ["10.0.0.0/8"],
        parent: ["10.1.0.0/16"],
      }),
    ).toBe(false);
    expect(
      networksWithin({
        child: ["2001:db8:1:2::/64"],
        parent: ["2001:db8:1::/48"],
      }),
    ).toBe(true);
    expect(networksWithin({ child: ["192.0.2.0/24"], parent: [] })).toBe(true);
  });
});
