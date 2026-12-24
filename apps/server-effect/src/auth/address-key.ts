import { IpInterface, IpNetwork } from "effect/net";
import { Result } from "effect";

const IPV6_CLIENT_PREFIX = 64;

/** One IPv6 client owns a whole /64 and changes address inside it: compare and count per /64. */
export const addressKey = (address: string | null): string => {
  if (address === null) return "unknown";
  const parsed = IpInterface.fromString(address);
  if (Result.isFailure(parsed)) return address;
  if (!IpInterface.isIpv6Interface(parsed.success)) return address;
  const network = IpNetwork.fromAddress(parsed.success.address, IPV6_CLIENT_PREFIX);
  return Result.isSuccess(network) ? IpNetwork.format(network.success) : address;
};
