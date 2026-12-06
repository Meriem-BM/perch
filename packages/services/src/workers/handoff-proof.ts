// The proof a handoff makes, checked on chain. Refusals are simulated: nothing is signed or sent.

import { isAddressEqual, type PublicClient } from "viem";

import { simulateFrom } from "@perch/chain";
import { deadlineIn } from "@perch/common";
import { positionManagerAbi, resolverAbi } from "@perch/contracts";
import { canWriteEndpoint, type Check, dnsEncode, ENDPOINT_KEY, type EnsTarget, resolveEndpoint } from "@perch/ens";
import { positionOperator, readPosition, UNISWAP } from "@perch/uniswap";

import type { Worker } from "./types.ts";

const SIMULATION_DEADLINE_SECONDS = 3600;

export async function verifyHandoff(
  client: PublicClient,
  ens: EnsTarget,
  current: Worker,
  others: readonly Worker[],
  positions: readonly bigint[],
): Promise<Check[]> {
  const resolved = await resolveEndpoint(client, ens.name);
  const checks: Check[] = [
    {
      what: `${ens.name} ${ENDPOINT_KEY} resolves to ${current.name}`,
      ok: resolved === current.url,
      detail: String(resolved),
    },
    {
      what: `${current.name} may write the endpoint`,
      ok: await canWriteEndpoint(client, ens, current.address),
      detail: current.address,
    },
  ];
  for (const worker of others) {
    checks.push({
      what: `${worker.name} may no longer write the endpoint`,
      ok: !(await canWriteEndpoint(client, ens, worker.address)),
      detail: worker.address,
    });
    const write = await simulateFrom(client, worker.address, {
      address: ens.resolver,
      abi: resolverAbi,
      functionName: "setText",
      args: [dnsEncode(ens.name), ENDPOINT_KEY, worker.url],
    });
    checks.push({
      what: `${worker.name}'s endpoint write is refused`,
      ok: write.reverted,
      detail: `reverted: ${write.reason}`,
    });
  }
  for (const tokenId of positions) {
    const operator = await positionOperator(client, tokenId);
    checks.push({
      what: `position #${tokenId} operator is ${current.name}`,
      ok: isAddressEqual(operator, current.address),
      detail: operator,
    });
    const { liquidity } = await readPosition(client, tokenId);
    for (const worker of others) {
      const close = await simulateFrom(client, worker.address, {
        address: UNISWAP.positionManager,
        abi: positionManagerAbi,
        functionName: "decreaseLiquidity",
        args: [
          {
            tokenId,
            liquidity: liquidity > 0n ? liquidity : 1n,
            amount0Min: 0n,
            amount1Min: 0n,
            deadline: deadlineIn(SIMULATION_DEADLINE_SECONDS),
          },
        ],
      });
      checks.push({
        what: `${worker.name}'s close of position #${tokenId} is refused`,
        ok: close.reverted,
        detail: `reverted: ${close.reason}`,
      });
    }
  }
  return checks;
}
