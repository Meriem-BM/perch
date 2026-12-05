// Closing an order: remove all liquidity, then collect everything to the user's wallet.
// Idempotent and resumable: every step is a recorded action, and a restart picks up where it was.

import { type Account, type Address, encodeFunctionData, type Hash, parseEventLogs } from "viem";

import { sendOnce } from "@perch/chain";
import { notifyUser } from "@perch/channels";
import { deadlineIn, TX_DEADLINE_SECONDS, TxUncertainError } from "@perch/common";
import { positionManagerAbi } from "@perch/contracts";
import { MAX_UINT128, type PoolState, positionAmounts, readPosition, readTestPool, UNISWAP } from "@perch/uniswap";

import { notifyAndFollowUp, queueFollowUp } from "../follow-ups.ts";
import { walletAddressOf } from "../wallets/index.ts";
import { holdsLease } from "../workers/index.ts";
import { DECREASE_MIN_PERCENT, MAX_CLOSE_ATTEMPTS, orderActionId } from "./constants.ts";
import { appButton, closeFailedText, receiptText, reopenedText } from "./messages.ts";
import {
  addEvent,
  claimForClose,
  getOrder,
  latestDecreaseHash,
  markClosed,
  markFailed,
  recordCloseAttempt,
  reopen,
} from "./repository.ts";
import { strategyFor } from "./strategies.ts";
import type { CloseReason, CloseResult, Order, OrderDeps } from "./types.ts";

/** Moves an open order to closing (or resumes one already closing) and finishes the close. */
export async function closeOrder(deps: OrderDeps, orderId: bigint, reason: CloseReason): Promise<CloseResult> {
  const logger = deps.logger.child({ order: orderId });
  if (!(await holdsLease(deps.db, deps.worker.name))) return "skipped"; // fencing
  if (!(await claimForClose(deps.db, orderId, reason))) return "skipped";
  const order = await getOrder(deps.db, orderId);
  if (!order?.tokenId) return "skipped";
  const tokenId = order.tokenId;
  const owner = await walletAddressOf(deps.db, order.userId);
  if (!owner) return giveUp(deps, order, "no wallet on record");

  // The worker closes as the position's approved operator, with its own signer.
  const position = await readPosition(deps.client, tokenId);
  if (position.operator.toLowerCase() !== deps.worker.address.toLowerCase()) {
    logger.warn("not the position operator; waiting for the handoff to finish", { operator: position.operator });
    return "skipped";
  }
  const account = await deps.wallets.account(deps.worker.address);

  try {
    if (position.liquidity > 0n) {
      const pool = await readTestPool(deps.client);
      if (!pool) return await giveUp(deps, order, "pool unreadable");
      const removed = await removeLiquidity(deps, order, account, pool, position.liquidity);
      if (removed !== "removed") return removed;
    }
    return await collectAndSettle(deps, order, account, owner);
  } catch (error) {
    if (error instanceof TxUncertainError) {
      logger.warn("close uncertain; the next watcher tick reconciles from chain state", { error: error.message });
      return "uncertain";
    }
    throw error;
  }
}

async function removeLiquidity(
  deps: OrderDeps,
  order: Order,
  account: Account,
  pool: PoolState,
  liquidity: bigint,
): Promise<"removed" | CloseResult> {
  const tokenId = positionOf(order);
  const fill = strategyFor(order).fill(order, pool, liquidity);
  // An automatic close is pre-approved only for a full fill. If the price came back, reopen.
  if (order.closeReason === "filled" && !fill.fullyCrossed) {
    await reopen(deps.db, order.id, fill.fillBps);
    await addEvent(deps.db, order.id, "reopened", { fillBps: fill.fillBps, block: pool.blockNumber });
    await notifyAndFollowUp(deps.db, order.userId, { text: reopenedText(order, fill.fillBps) });
    return "reopened";
  }
  const expected = positionAmounts(pool.sqrtPriceX96, order.tickLower, order.tickUpper, liquidity);
  const result = await sendOnce(deps, orderActionId.decrease(order.id, order.closeAttempts), account, {
    to: UNISWAP.positionManager,
    data: encodeFunctionData({
      abi: positionManagerAbi,
      functionName: "decreaseLiquidity",
      args: [
        {
          tokenId,
          liquidity,
          amount0Min: (expected.amount0 * DECREASE_MIN_PERCENT) / 100n,
          amount1Min: (expected.amount1 * DECREASE_MIN_PERCENT) / 100n,
          deadline: deadlineIn(TX_DEADLINE_SECONDS),
        },
      ],
    }),
  });
  if (result.status === "success") return "removed";
  const attempts = order.closeAttempts + 1;
  await recordCloseAttempt(deps.db, order.id, attempts);
  await addEvent(deps.db, order.id, "close_retry", { detail: `decrease reverted ${result.hash}` });
  return attempts >= MAX_CLOSE_ATTEMPTS
    ? giveUp(deps, order, `removing liquidity reverted ${attempts} times (last ${result.hash})`)
    : "retry";
}

/** Collects everything to the owner and records principal (from the decrease) and fees (the rest). */
async function collectAndSettle(deps: OrderDeps, order: Order, account: Account, owner: Address): Promise<CloseResult> {
  const tokenId = positionOf(order);
  const decreaseHash = await latestDecreaseHash(deps.db, order.id);
  if (!decreaseHash) return giveUp(deps, order, "position has no liquidity but no recorded decrease");
  const decreased = await eventFrom(deps, decreaseHash, "DecreaseLiquidity");
  if (!decreased) return giveUp(deps, order, "decrease receipt has no DecreaseLiquidity event");

  // Collect always goes to the owner: enforced here and checked on the Collect event, not by a contract.
  const collect = await sendOnce(deps, orderActionId.collect(order.id), account, {
    to: UNISWAP.positionManager,
    data: encodeFunctionData({
      abi: positionManagerAbi,
      functionName: "collect",
      args: [{ tokenId, recipient: owner, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }],
    }),
  });
  if (collect.status !== "success") return giveUp(deps, order, `collect reverted ${collect.hash}`);
  const collected = await eventFrom(deps, collect.hash, "Collect");
  if (!collected) return giveUp(deps, order, "collect receipt has no Collect event");
  if (collected.args.recipient.toLowerCase() !== owner.toLowerCase()) {
    return giveUp(deps, order, `collected to ${collected.args.recipient}, not the user's wallet`);
  }

  const amounts = {
    principal0: decreased.args.amount0,
    principal1: decreased.args.amount1,
    fees0: collected.args.amount0 - decreased.args.amount0,
    fees1: collected.args.amount1 - decreased.args.amount1,
  };
  await deps.db.transaction().execute(async (tx) => {
    await markClosed(tx, order.id, amounts);
    await addEvent(tx, order.id, "closed", { detail: `decrease ${decreaseHash} collect ${collect.hash}` });
    const receipt = receiptText(order, amounts, { decrease: decreaseHash, collect: collect.hash });
    await notifyUser(tx, order.userId, { text: receipt, buttons: [appButton("wallet", "📊 See history")] });
    await queueFollowUp(tx, order.userId, receipt);
  });
  deps.logger.info("closed", { order: order.id, reason: order.closeReason, collect: collect.hash });
  return "closed";
}

async function eventFrom<E extends "DecreaseLiquidity" | "Collect">(deps: OrderDeps, hash: Hash, eventName: E) {
  const receipt = await deps.client.getTransactionReceipt({ hash });
  const [event] = parseEventLogs({ abi: positionManagerAbi, eventName, logs: receipt.logs });
  return event;
}

async function giveUp(deps: OrderDeps, order: Order, why: string): Promise<CloseResult> {
  await markFailed(deps.db, order.id, `close failed: ${why}`);
  await addEvent(deps.db, order.id, "close_failed", { detail: why });
  await notifyAndFollowUp(deps.db, order.userId, { text: closeFailedText(order, why) });
  deps.logger.error("close failed", { order: order.id, reason: why });
  return "failed";
}

/** The order's position token. Closing only runs on placed orders, so a missing one is a bug. */
function positionOf(order: Order): bigint {
  if (order.tokenId === null) throw new Error(`order ${order.id} has no position`);
  return order.tokenId;
}
