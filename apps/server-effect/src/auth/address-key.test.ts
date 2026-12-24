import { expect, test } from "vitest";
import { addressKey } from "./address-key.ts";

test("an IPv4 address is its own key, an IPv6 one counts per /64", () => {
  expect(addressKey("192.0.2.7")).toBe("192.0.2.7");
  expect(addressKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
  expect(addressKey("2001:db8:1:2:bbbb::9")).toBe(addressKey("2001:db8:1:2:aaaa::1"));
  expect(addressKey("2001:db8:1:3::1")).not.toBe(addressKey("2001:db8:1:2::1"));
});

test("an unknown address has a key of its own", () => {
  expect(addressKey(null)).toBe("unknown");
  expect(addressKey("not an address")).toBe("not an address");
});

test("an IPv4 address mapped into IPv6 is the same client as the plain one", () => {
  expect(addressKey("::ffff:192.0.2.7")).toBe("192.0.2.7");
  expect(addressKey("::ffff:192.0.2.8")).not.toBe(addressKey("::ffff:192.0.2.7"));
});
