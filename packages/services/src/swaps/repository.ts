// Every SQL statement on swaps. Callers never write swap SQL themselves. Status changes are
// conditional updates, so each one happens at most once even when two callers race.

import { type Selectable, sql } from "kysely";
import type { Hash } from "viem";

import type { Database, Db } from "@perch/db";

import { counterToken } from "../orders/index.ts";
import { APPROVAL_WINDOW_MINUTES } from "../plans/index.ts";
import { approvalDeadline, now, planHashStarts } from "../plans/sql.ts";
import type { Swap, SwapPlan, SwapStatus } from "./types.ts";

type SwapRow = Selectable<Database["swaps"]>;

function toSwap(row: SwapRow): Swap {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    status: row.status,
    tokenIn: row.token_in,
    tokenOut: counterToken(row.token_in),
    amountInRaw: BigInt(row.amount_in_raw),
    quotedOutRaw: BigInt(row.quoted_out_raw),
    minOutRaw: BigInt(row.min_out_raw),
    slippageBps: row.slippage_bps,
    triggerPrice: row.trigger_price,
    planBlock: row.plan_block,
    planHash: row.plan_hash,
    approvalExpiresAt: row.approval_expires_at,
    expiresAt: row.expires_at,
    amountOutRaw: row.amount_out_raw === null ? null : BigInt(row.amount_out_raw),
    txHash: row.tx_hash,
    error: row.error,
    executedAt: row.executed_at,
  };
}

// Reads

export async function getSwap(db: Db, id: bigint): Promise<Swap | null> {
  const row = await db.selectFrom("swaps").selectAll().where("id", "=", id).executeTakeFirst();
  return row ? toSwap(row) : null;
}

export async function swapsWithStatus(db: Db, statuses: readonly SwapStatus[]): Promise<Swap[]> {
  const rows = await db.selectFrom("swaps").selectAll().where("status", "in", statuses).orderBy("id").execute();
  return rows.map(toSwap);
}

/** The user's armed (or running) stop-loss, if any. */
export async function activeStop(db: Db, userId: bigint): Promise<Swap | null> {
  const row = await db
    .selectFrom("swaps")
    .selectAll()
    .where("user_id", "=", userId)
    .where("kind", "=", "stop")
    .where("status", "in", ["approved", "armed", "executing"])
    .executeTakeFirst();
  return row ? toSwap(row) : null;
}

/** The user's swaps, newest first. */
export async function swapsOf(db: Db, userId: bigint, limit: number): Promise<Swap[]> {
  const rows = await db
    .selectFrom("swaps")
    .selectAll()
    .where("user_id", "=", userId)
    .orderBy("id", "desc")
    .limit(limit)
    .execute();
  return rows.map(toSwap);
}

// Proposals and approval

/** Stores a plan as the user's swap proposal, replacing an older unapproved one. */
export async function insertSwapProposal(db: Db, userId: bigint, plan: SwapPlan, hash: string): Promise<Swap> {
  return db.transaction().execute(async (tx) => {
    await tx
      .updateTable("swaps")
      .set({ status: "cancelled", updated_at: now })
      .where("user_id", "=", userId)
      .where("status", "=", "proposed")
      .execute();
    const row = await tx
      .insertInto("swaps")
      .values({
        user_id: userId,
        kind: plan.kind,
        status: "proposed",
        token_in: plan.tokenIn,
        amount_in_raw: plan.amountInRaw,
        quoted_out_raw: plan.quotedOutRaw,
        min_out_raw: plan.minOutRaw,
        slippage_bps: plan.slippageBps,
        trigger_price: plan.triggerPrice,
        plan_block: plan.planBlock,
        plan_hash: hash,
        approval_expires_at: approvalDeadline,
        expires_at: sql<Date>`now() + make_interval(hours => ${plan.hours}, mins => ${APPROVAL_WINDOW_MINUTES})`,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return toSwap(row);
  });
}

/**
 * Approves the user's own, unexpired proposal with this hash prefix. A market swap goes straight
 * to executing (the tap is the go), a stop to approved (armed once the router is approved).
 */
/**
 * proposed -> executing (market) or approved (stop), only for the owner, the plan in the button and
 * within the approval window. Null if nothing matched; throws a unique violation if a stop is armed.
 */
export async function approveSwapProposal(
  db: Db,
  userId: bigint,
  id: bigint,
  hashPrefix: string,
): Promise<Swap | null> {
  const row = await db
    .updateTable("swaps")
    .set({
      status: sql<SwapStatus>`case when kind = 'market' then 'executing' else 'approved' end`,
      updated_at: now,
    })
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .where("status", "=", "proposed")
    .where("approval_expires_at", ">", now)
    .where(planHashStarts(hashPrefix), "=", hashPrefix)
    .returningAll()
    .executeTakeFirst();
  return row ? toSwap(row) : null;
}

export async function cancelSwapProposal(db: Db, userId: bigint, id: bigint, hashPrefix: string): Promise<boolean> {
  const result = await db
    .updateTable("swaps")
    .set({ status: "cancelled", updated_at: now })
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .where("status", "=", "proposed")
    .where(planHashStarts(hashPrefix), "=", hashPrefix)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

/** The user disarms their own stop: armed -> revoked. False if it already ran or was not armed. */
export async function revokeStop(db: Db, userId: bigint, id: bigint, hashPrefix: string): Promise<boolean> {
  const result = await db
    .updateTable("swaps")
    .set({ status: "revoked", updated_at: now })
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .where("kind", "=", "stop")
    .where("status", "in", ["approved", "armed"])
    .where(planHashStarts(hashPrefix), "=", hashPrefix)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

// Status changes

/** Moves a swap from one of `from` to `to`. True only for the caller that made the change. */
export async function moveSwap(db: Db, id: bigint, from: readonly SwapStatus[], to: SwapStatus): Promise<boolean> {
  const result = await db
    .updateTable("swaps")
    .set({ status: to, updated_at: now })
    .where("id", "=", id)
    .where("status", "in", from)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

export async function markSwapDone(db: Db, id: bigint, amountOutRaw: bigint, hash: Hash): Promise<void> {
  await db
    .updateTable("swaps")
    .set({ status: "done", amount_out_raw: amountOutRaw, tx_hash: hash, executed_at: now, updated_at: now })
    .where("id", "=", id)
    .execute();
}

export async function markSwapFailed(db: Db, id: bigint, error: string): Promise<void> {
  await db.updateTable("swaps").set({ status: "failed", error, updated_at: now }).where("id", "=", id).execute();
}
