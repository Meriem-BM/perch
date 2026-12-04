// ENSv2 on Sepolia. Addresses verified 2026-12-03 against docs.ens.domains (Sepolia ENSv2
// deployments) and on chain: function selectors read from deployed bytecode, and poolwright.eth's
// resolver proxy points at the PermissionedResolver implementation below.

import type { Address } from "viem";

export const ENS_CONTRACTS = {
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  permissionedResolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  verifiableFactory: "0xda70306c98e97ece36f997a21368e53298572991",
} as const satisfies Record<string, Address>;
