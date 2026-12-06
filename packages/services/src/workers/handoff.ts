// Worker handoff: move order management from one worker to another, on chain and in Postgres.
//
// Order matters:
//   1. Lease to the target worker first. This is the fence: other workers stop answering and signing at their next check.
//   2. perch-admin revokes every other worker's right to write agent-endpoint[a2a].
//   3. perch-admin grants that right to the target.
//   4. The target publishes its own URL in agent-endpoint[a2a] (signed by its own key).
//   5. Each live position's operator approval moves to the target (one operator per position, so this also
//      removes the old worker's on-chain close permission).
//   6. Verify every claim on chain (see verifyHandoff).
// Every write is a recorded action keyed by the lease epoch, so a re-run finishes a partial handoff
// and signs nothing new once it is complete.

import { type Address, encodeFunctionData, isAddressEqual, type PublicClient } from "viem";

import { sendOnce } from "@perch/chain";
import type { Logger } from "@perch/common";
import { positionManagerAbi } from "@perch/contracts";
import type { Db } from "@perch/db";
import {
  canWriteEndpoint,
  type Check,
  type EnsTarget,
  grantEndpointWriter,
  publishEndpoint,
  resolveEndpoint,
  revokeEndpointWriter,
} from "@perch/ens";
import { positionOperator, UNISWAP } from "@perch/uniswap";

import { orderActionId, ordersWithStatus } from "../orders/index.ts";
import { walletAddressOf, type WalletProvider } from "../wallets/index.ts";
import { verifyHandoff } from "./handoff-proof.ts";
import { currentLease, moveLease } from "./lease.ts";
import { getWorker, workersExcept } from "./registry.ts";
import type { Worker } from "./types.ts";

export type HandoffDeps = { db: Db; client: PublicClient; wallets: WalletProvider; logger: Logger };

export async function handoff(
  deps: HandoffDeps,
  ens: EnsTarget,
  adminAddress: Address,
  toName: string,
): Promise<Check[]> {
  const { db, client, logger } = deps;
  const to = await getWorker(db, toName);
  if (!to) throw new Error(`worker ${toName} has never registered (start it first)`);
  if (!to.url.startsWith("https://") && !/^http:\/\/127\.0\.0\.1:\d+/.test(to.url)) {
    throw new Error(`worker ${toName} URL must be https: ${to.url}`);
  }
  // Every other registered worker loses access, not just the previous lease holder, so a re-run
  // after a crash mid-handoff still revokes whoever is left.
  const others = await workersExcept(db, toName);

  // 1. Fence.
  const previous = await currentLease(db);
  const epoch = previous?.holder === toName ? previous.epoch : await moveLease(db, toName);
  logger.info("lease moved", { from: previous?.holder ?? "none", to: toName, epoch });
  const actionId = (step: string) => `handoff:${epoch}:${step}`;
  const admin = await deps.wallets.account(adminAddress);

  // 2-4. ENS record and permissions.
  for (const worker of others) {
    if (!(await canWriteEndpoint(client, ens, worker.address))) continue;
    const result = await revokeEndpointWriter(deps, admin, ens, worker.address, actionId(`revoke:${worker.name}`));
    logger.info("endpoint writer revoked", { worker: worker.name, status: result.status, hash: result.hash });
  }
  if (!(await canWriteEndpoint(client, ens, to.address))) {
    const result = await grantEndpointWriter(deps, admin, ens, to.address, actionId(`grant:${to.name}`));
    logger.info("endpoint writer granted", { worker: to.name, status: result.status, hash: result.hash });
  }
  if ((await resolveEndpoint(client, ens.name)) !== to.url) {
    const signer = await deps.wallets.account(to.address);
    const result = await publishEndpoint(deps, signer, ens, to.url, actionId(`publish:${to.name}`));
    logger.info("endpoint published", { url: to.url, signer: to.name, status: result.status, hash: result.hash });
  }

  // 5. Close permission on every live position.
  const live = (await ordersWithStatus(db, ["open", "closing"])).flatMap((order) =>
    order.tokenId === null ? [] : [{ ...order, tokenId: order.tokenId }],
  );
  for (const order of live) {
    await moveOperator(deps, order.id, order.tokenId, order.userId, to, epoch);
  }

  // 6. Verify.
  const checks = await verifyHandoff(
    client,
    ens,
    to,
    others,
    live.map((order) => order.tokenId),
  );
  for (const check of checks) {
    if (check.ok) logger.info(check.what, { ok: true, detail: check.detail });
    else logger.error(check.what, { ok: false, detail: check.detail });
  }
  return checks;
}

async function moveOperator(
  deps: HandoffDeps,
  orderId: bigint,
  tokenId: bigint,
  userId: bigint,
  to: Worker,
  epoch: bigint,
) {
  const current = await positionOperator(deps.client, tokenId);
  if (isAddressEqual(current, to.address)) return;
  const owner = await walletAddressOf(deps.db, userId);
  if (!owner) throw new Error(`order ${orderId}: no owner wallet`);
  const result = await sendOnce(
    deps,
    orderActionId.operator(orderId, to.name, epoch),
    await deps.wallets.account(owner),
    {
      to: UNISWAP.positionManager,
      data: encodeFunctionData({ abi: positionManagerAbi, functionName: "approve", args: [to.address, tokenId] }),
    },
  );
  deps.logger.info("position operator moved", {
    order: orderId,
    position: tokenId,
    to: to.name,
    status: result.status,
    hash: result.hash,
  });
}
