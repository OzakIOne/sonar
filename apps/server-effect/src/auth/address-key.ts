import { IpNetwork, NetAddress } from "effect/net";
import { Result } from "effect";

const IPV6_CLIENT_PREFIX = 64;

/** One IPv6 client owns a whole /64 and changes address inside it: compare and count per /64. */
export const addressKey = (address: string | null): string => {
  if (address === null) return "unknown";
  const parsed = NetAddress.ipFromString(address);
  if (Result.isFailure(parsed)) return address;
  const canonical = NetAddress.toCanonical(parsed.success);
  if (!NetAddress.isIpv6Address(canonical)) return NetAddress.formatIp(canonical);
  const network = IpNetwork.fromAddress(canonical, IPV6_CLIENT_PREFIX);
  return Result.isSuccess(network) ? IpNetwork.format(network.success) : address;
};
