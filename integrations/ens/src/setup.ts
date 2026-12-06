// The one-time owner setup, signed in the owner's own wallet (Perch never sees that key):
//   1. deploy a dedicated PermissionedResolver (ENS's implementation, through ENS's VerifiableFactory)
//   2. point the name at it in the ETHRegistry
// The pre-event resolver is shared with poolwright.eth, and resolver permissions are per text key
// rather than per name, so a dedicated resolver is the only way to drop pre-event worker rights.

import { type Address, encodeFunctionData, type PublicClient } from "viem";

import { ENS_CONTRACTS, registryAbi, resolverAbi, verifiableFactoryAbi } from "@perch/contracts";

import { ADMIN_ROLES, OWNER_ROLES } from "./constants.ts";
import { labelId, resolverSalt } from "./encoding.ts";
import type { OwnerTx } from "./types.ts";

export type OwnerSetup = { resolver: Address; txs: [deploy: OwnerTx, point: OwnerTx] };

export async function ownerSetupTxs(
  client: PublicClient,
  args: { name: string; owner: Address; admin: Address },
): Promise<OwnerSetup> {
  const salt = resolverSalt(args.name);
  const resolver = await client.readContract({
    address: ENS_CONTRACTS.verifiableFactory,
    abi: verifiableFactoryAbi,
    functionName: "predictProxyAddress",
    args: [args.owner, salt],
  });
  const initialize = encodeFunctionData({
    abi: resolverAbi,
    functionName: "initialize",
    args: [
      [
        { account: args.owner, roleBitmap: OWNER_ROLES },
        { account: args.admin, roleBitmap: ADMIN_ROLES },
      ],
      [],
    ],
  });
  return {
    resolver,
    txs: [
      {
        title: `Deploy ${args.name}'s own PermissionedResolver (official ENS implementation, via ENS's VerifiableFactory)`,
        to: ENS_CONTRACTS.verifiableFactory,
        data: encodeFunctionData({
          abi: verifiableFactoryAbi,
          functionName: "deployProxy",
          args: [ENS_CONTRACTS.permissionedResolverImpl, salt, initialize],
        }),
      },
      {
        title: `Point ${args.name} at that resolver (ENSv2 ETHRegistry.setResolver)`,
        to: ENS_CONTRACTS.ethRegistry,
        data: encodeFunctionData({
          abi: registryAbi,
          functionName: "setResolver",
          args: [labelId(args.name), resolver],
        }),
      },
    ],
  };
}
