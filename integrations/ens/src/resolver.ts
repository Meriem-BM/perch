// Writes and reads on perch.eth's dedicated resolver. Every write is a recorded, idempotent action.

import { type Account, type Address, encodeFunctionData, type PublicClient } from "viem";

import { sendOnce, type TxResult } from "@perch/chain";
import { resolverAbi } from "@perch/contracts";

import { CONTEXT_KEY, ENDPOINT_KEY, ROLE } from "./constants.ts";
import { dnsEncode, textResource, textSetter } from "./encoding.ts";
import type { EnsDeps, EnsTarget } from "./types.ts";

/** Lets `account` set agent-endpoint[a2a] (and nothing else). Signed by an admin. */
export function grantEndpointWriter(
  deps: EnsDeps,
  admin: Account,
  ens: EnsTarget,
  account: Address,
  actionId: string,
): Promise<TxResult> {
  return sendOnce(deps, actionId, admin, {
    to: ens.resolver,
    data: encodeFunctionData({
      abi: resolverAbi,
      functionName: "grantSetterRoles",
      args: [textSetter(ENDPOINT_KEY), account],
    }),
  });
}

export function revokeEndpointWriter(
  deps: EnsDeps,
  admin: Account,
  ens: EnsTarget,
  account: Address,
  actionId: string,
): Promise<TxResult> {
  return sendOnce(deps, actionId, admin, {
    to: ens.resolver,
    data: encodeFunctionData({
      abi: resolverAbi,
      functionName: "revokeRoles",
      args: [textResource(ENDPOINT_KEY), ROLE.SET_TEXT, account],
    }),
  });
}

export function setText(
  deps: EnsDeps,
  signer: Account,
  ens: EnsTarget,
  key: string,
  value: string,
  actionId: string,
): Promise<TxResult> {
  return sendOnce(deps, actionId, signer, {
    to: ens.resolver,
    data: encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsEncode(ens.name), key, value] }),
  });
}

export const publishEndpoint = (deps: EnsDeps, worker: Account, ens: EnsTarget, url: string, actionId: string) =>
  setText(deps, worker, ens, ENDPOINT_KEY, url, actionId);

export const publishContext = (deps: EnsDeps, admin: Account, ens: EnsTarget, text: string, actionId: string) =>
  setText(deps, admin, ens, CONTEXT_KEY, text, actionId);

export function canWriteEndpoint(client: PublicClient, ens: EnsTarget, account: Address): Promise<boolean> {
  return client.readContract({
    address: ens.resolver,
    abi: resolverAbi,
    functionName: "hasRoles",
    args: [textResource(ENDPOINT_KEY), ROLE.SET_TEXT, account],
  });
}

/** A text record through the standard ENS path (Universal Resolver), as any client reads it. */
export async function resolveText(client: PublicClient, name: string, key: string): Promise<string | null> {
  const value = await client.getEnsText({ name, key });
  return value && value.length > 0 ? value : null;
}

export const resolveEndpoint = (client: PublicClient, name: string) => resolveText(client, name, ENDPOINT_KEY);
