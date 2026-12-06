import { encodeFunctionData, type Hex, keccak256, labelhash, stringToBytes, toHex } from "viem";

import { resolverAbi } from "@perch/contracts";

import { resolverSaltInput } from "./constants.ts";

/** DNS wire format (RFC 1035), as ENSv2 resolver setters and resolve() take names. */
export function dnsEncode(name: string): Hex {
  const labels = name.split(".").map((label) => stringToBytes(label));
  if (labels.some((label) => label.length === 0 || label.length > 63)) throw new Error(`bad name ${name}`);
  return toHex(new Uint8Array([...labels.flatMap((label) => [label.length, ...label]), 0]));
}

/** The resolver resource for a text key: keccak256(bytes(key)). Permissions are per key, not per name. */
export const textResource = (key: string) => BigInt(keccak256(stringToBytes(key)));

/** The setter template for grantSetterRoles: the role covers this one text key. */
export const textSetter = (key: string) =>
  encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: ["0x", key, ""] });

/** "perch.eth" -> "perch". */
export function ethLabel(name: string): string {
  const match = /^([a-z0-9-]+)\.eth$/.exec(name);
  if (!match?.[1]) throw new Error(`${name} is not a second-level .eth name`);
  return match[1];
}

/** The ETHRegistry token ID for a second-level .eth name. */
export const labelId = (name: string) => BigInt(labelhash(ethLabel(name)));

export const resolverSalt = (name: string) => BigInt(keccak256(stringToBytes(resolverSaltInput(name))));
