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
// and signs nothing new once it is complete. A write that passed simulation but reverted on chain
// (gas estimated on a node that had not yet seen the previous step) is retried under a new action ID.

import { type Address, encodeFunctionData, isAddressEqual, keccak256, type PublicClient, stringToBytes } from "viem";

import { sendOnce, type TxResult } from "@perch/chain";
import { type Logger, sleep } from "@perch/common";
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

/** Checks are read again when one fails: a public RPC spreads reads over nodes, and one may lag the last block. */
const VERIFY_ATTEMPTS = 3;
const VERIFY_WAIT_MS = 4_000;

/** Fresh attempts after an on-chain revert. A call that would revert is refused in simulation and never signed. */
export const HANDOFF_STEP_RETRIES = 2;

/** One handoff write: the recorded outcome, or new attempts after on-chain reverts (bounded). */
export async function handoffStep(
  logger: Logger,
  actionId: string,
  send: (actionId: string) => Promise<TxResult>,
): Promise<TxResult> {
  let result = await send(actionId);
  for (let attempt = 1; result.status === "reverted" && attempt <= HANDOFF_STEP_RETRIES; attempt++) {
    logger.warn("handoff step reverted on chain; trying again", { action: actionId, hash: result.hash, attempt });
    result = await send(`${actionId}:retry${attempt}`);
  }
  return result;
}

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
    const result = await handoffStep(logger, actionId(`revoke:${worker.name}`), (id) =>
      revokeEndpointWriter(deps, admin, ens, worker.address, id),
    );
    logger.info("endpoint writer revoked", { worker: worker.name, status: result.status, hash: result.hash });
  }
  if (!(await canWriteEndpoint(client, ens, to.address))) {
    const result = await handoffStep(logger, actionId(`grant:${to.name}`), (id) =>
      grantEndpointWriter(deps, admin, ens, to.address, id),
    );
    logger.info("endpoint writer granted", { worker: to.name, status: result.status, hash: result.hash });
  }
  if ((await resolveEndpoint(client, ens.name)) !== to.url) {
    const signer = await deps.wallets.account(to.address);
    // The URL is part of the ID: a worker that moves hosts publishes again within the same epoch.
    const urlId = keccak256(stringToBytes(to.url)).slice(2, 10);
    const result = await handoffStep(logger, actionId(`publish:${to.name}:${urlId}`), (id) =>
      publishEndpoint(deps, signer, ens, to.url, id),
    );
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
  const verify = () =>
    verifyHandoff(
      client,
      ens,
      to,
      others,
      live.map((order) => order.tokenId),
    );
  let checks = await verify();
  for (let attempt = 1; attempt < VERIFY_ATTEMPTS && checks.some((check) => !check.ok); attempt++) {
    logger.info("a check failed; reading again in case the RPC node is behind", { attempt });
    await sleep(VERIFY_WAIT_MS);
    checks = await verify();
  }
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
  const ownerAccount = await deps.wallets.account(owner);
  const result = await handoffStep(deps.logger, orderActionId.operator(orderId, to.name, epoch), (id) =>
    sendOnce(deps, id, ownerAccount, {
      to: UNISWAP.positionManager,
      data: encodeFunctionData({ abi: positionManagerAbi, functionName: "approve", args: [to.address, tokenId] }),
    }),
  );
  deps.logger.info("position operator moved", {
    order: orderId,
    position: tokenId,
    to: to.name,
    status: result.status,
    hash: result.hash,
  });
}
