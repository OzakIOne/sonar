import { Option, Result } from "effect";
import { IpInterface, IpNetwork, NetAddress } from "effect/net";

const IPV6_MAPPED_PREFIX_OFFSET = 96;

const parseNetwork = (entry: string) => {
  const parsed = IpInterface.fromString(entry);
  if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
  const { address, prefixLength } = parsed.success;
  if (NetAddress.isIpv6Address(address) && prefixLength >= IPV6_MAPPED_PREFIX_OFFSET) {
    const mapped = NetAddress.fromIpv4Mapped(address);
    if (Option.isSome(mapped)) {
      return IpNetwork.fromAddress(mapped.value, prefixLength - IPV6_MAPPED_PREFIX_OFFSET);
    }
  }
  return IpNetwork.fromAddress(address, prefixLength);
};

export const normalizeAllowedNetworks = (
  entries: ReadonlyArray<string>,
): Result.Result<ReadonlyArray<string>, string> => {
  const normalized: Array<string> = [];
  for (const entry of entries) {
    const parsed = parseNetwork(entry);
    if (Result.isFailure(parsed)) return Result.fail(`Invalid network: ${entry}`);
    const formatted = IpNetwork.format(parsed.success);
    if (!normalized.includes(formatted)) normalized.push(formatted);
  }
  return Result.succeed(normalized);
};

const parseNetworks = (entries: ReadonlyArray<string>) =>
  entries.flatMap((entry) => {
    const parsed = parseNetwork(entry);
    return Result.isSuccess(parsed) ? [parsed.success] : [];
  });

export const isAddressAllowed = (input: {
  readonly networks: ReadonlyArray<string>;
  readonly address: string | null;
}): boolean => {
  if (input.networks.length === 0) return true;
  if (input.address === null) return false;
  const parsedAddress = NetAddress.ipFromString(input.address);
  if (Result.isFailure(parsedAddress)) return false;
  const canonicalAddress = NetAddress.toCanonical(parsedAddress.success);
  return parseNetworks(input.networks).some((network) =>
    IpNetwork.contains(network, canonicalAddress),
  );
};

export const networksWithin = (input: {
  readonly child: ReadonlyArray<string>;
  readonly parent: ReadonlyArray<string>;
}): boolean => {
  if (input.child.length === 0 || input.parent.length === 0) return true;
  const parents = parseNetworks(input.parent);
  return input.child.every((entry) => {
    const parsed = parseNetwork(entry);
    return (
      Result.isSuccess(parsed) &&
      parents.some((parent) => IpNetwork.containsNetwork(parent, parsed.success))
    );
  });
};
