// Every SQL statement on orders and order_events. Callers never write order SQL themselves.

import { type Selectable, sql } from "kysely";
import type { Hash } from "viem";

import type { Database, Db } from "@perch/db";

import { approvalDeadline, now, planHashStarts } from "../plans/sql.ts";
import { ACTIVE_STATUSES, orderActionId } from "./constants.ts";
import type { CloseReason, NoticeState, Order, OrderStatus, Plan } from "./types.ts";

type OrderRow = Selectable<Database["orders"]>;

// numeric(78,0) columns come back as strings.
const toBigInt = (value: string | null) => (value === null ? null : BigInt(value));

function toOrder(row: OrderRow): Order {
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    sellToken: row.sell_token,
    amountInRaw: BigInt(row.amount_in_raw),
    targetPrice: row.target_price,
    pairedAmountRaw: toBigInt(row.paired_amount_raw),
    strategy: row.strategy,
    tickLower: row.tick_lower,
    tickUpper: row.tick_upper,
    expectedOutRaw: BigInt(row.expected_out_raw),
    planBlock: row.plan_block,
    planTick: row.plan_tick,
    planHash: row.plan_hash,
    approvalExpiresAt: row.approval_expires_at,
    orderExpiresAt: row.order_expires_at,
    tokenId: toBigInt(row.token_id),
    error: row.error,
    hours: row.hours,
    lastFillBps: row.last_fill_bps,
    notified: row.notified,
    expiryPrompted: row.expiry_prompted,
    closeReason: row.close_reason,
    closeAttempts: row.close_attempts,
    received0Raw: toBigInt(row.received0_raw),
    received1Raw: toBigInt(row.received1_raw),
    fees0Raw: toBigInt(row.fees0_raw),
    fees1Raw: toBigInt(row.fees1_raw),
    closedAt: row.closed_at,
  };
}

const isActive = sql<boolean>`status in (${sql.join([...ACTIVE_STATUSES])})`;

// Reads

export async function getOrder(db: Db, id: bigint): Promise<Order | null> {
  const row = await db.selectFrom("orders").selectAll().where("id", "=", id).executeTakeFirst();
  return row ? toOrder(row) : null;
}

/** The order the user cares about now: the active one, else the most recent. */
export async function currentOrder(db: Db, userId: bigint): Promise<Order | null> {
  const row = await db
    .selectFrom("orders")
    .selectAll()
    .where("user_id", "=", userId)
    .orderBy(isActive, "desc")
    .orderBy("id", "desc")
    .limit(1)
    .executeTakeFirst();
  return row ? toOrder(row) : null;
}

/** The user's orders past the proposal stage, newest first. */
export async function ordersOf(db: Db, userId: bigint, limit: number): Promise<Order[]> {
  const rows = await db
    .selectFrom("orders")
    .selectAll()
    .where("user_id", "=", userId)
    .where("status", "not in", ["proposed", "cancelled"])
    .orderBy("id", "desc")
    .limit(limit)
    .execute();
  return rows.map(toOrder);
}

export async function hasActiveOrder(db: Db, userId: bigint): Promise<boolean> {
  const row = await db
    .selectFrom("orders")
    .select("id")
    .where("user_id", "=", userId)
    .where("status", "in", ACTIVE_STATUSES)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

export async function ordersWithStatus(db: Db, statuses: readonly OrderStatus[]): Promise<Order[]> {
  const rows = await db.selectFrom("orders").selectAll().where("status", "in", statuses).orderBy("id").execute();
  return rows.map(toOrder);
}

/** The hash of the order's last successful remove-liquidity transaction. */
export async function latestDecreaseHash(db: Db, orderId: bigint): Promise<Hash | null> {
  const row = await db
    .selectFrom("transactions")
    .select("hash")
    .where("action_id", "like", `${orderActionId.decreasePrefix(orderId)}%`)
    .where("status", "=", "success")
    .orderBy("created_at", "desc")
    .limit(1)
    .executeTakeFirst();
  return row?.hash ?? null;
}

// Proposals and approval

/** Stores a new proposal. Older unapproved proposals of the user are cancelled. */
export async function insertProposal(db: Db, userId: bigint, plan: Plan, hash: string): Promise<Order> {
  return db.transaction().execute(async (tx) => {
    await tx
      .updateTable("orders")
      .set({ status: "cancelled", updated_at: now })
      .where("user_id", "=", userId)
      .where("status", "=", "proposed")
      .execute();
    const row = await tx
      .insertInto("orders")
      .values({
        user_id: userId,
        status: "proposed",
        strategy: plan.strategy,
        sell_token: plan.sellToken,
        amount_in_raw: plan.amountInRaw,
        target_price: plan.targetPrice,
        paired_amount_raw: plan.pairedAmountRaw,
        tick_lower: plan.tickLower,
        tick_upper: plan.tickUpper,
        expected_out_raw: plan.expectedOutRaw,
        plan_block: plan.planBlock,
        plan_tick: plan.planTick,
        plan_hash: hash,
        approval_expires_at: approvalDeadline,
        order_expires_at: sql<Date>`now() + make_interval(hours => ${plan.hours})`,
        hours: plan.hours,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return toOrder(row);
  });
}

/**
 * proposed -> approved, only for the right user, the right plan (hash prefix), within the approval
 * window. Throws a unique violation when the user already has an active order.
 */
export async function approveProposal(db: Db, userId: bigint, orderId: bigint, hashPrefix: string): Promise<boolean> {
  const row = await db
    .updateTable("orders")
    .set({ status: "approved", updated_at: now })
    .where("id", "=", orderId)
    .where("user_id", "=", userId)
    .where("status", "=", "proposed")
    .where("approval_expires_at", ">", now)
    .where(planHashStarts(hashPrefix), "=", hashPrefix)
    .returning("id")
    .executeTakeFirst();
  return row !== undefined;
}

export async function cancelProposal(db: Db, userId: bigint, orderId: bigint, hashPrefix: string): Promise<boolean> {
  const row = await db
    .updateTable("orders")
    .set({ status: "cancelled", updated_at: now })
    .where("id", "=", orderId)
    .where("user_id", "=", userId)
    .where("status", "=", "proposed")
    .where(planHashStarts(hashPrefix), "=", hashPrefix)
    .returning("id")
    .executeTakeFirst();
  return row !== undefined;
}

// Lifecycle

/** approved -> open. The order's time limit starts now. */
export async function markOpen(db: Db, id: bigint, tokenId: bigint): Promise<void> {
  await db
    .updateTable("orders")
    .set({
      status: "open",
      token_id: tokenId,
      order_expires_at: sql<Date>`now() + make_interval(hours => hours)`,
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
}

export async function markFailed(db: Db, id: bigint, error: string): Promise<void> {
  await db.updateTable("orders").set({ status: "failed", error, updated_at: now }).where("id", "=", id).execute();
}

/** open -> closing (or keeps closing). The reason is recorded on the first claim only. */
export async function claimForClose(db: Db, id: bigint, reason: CloseReason): Promise<boolean> {
  const row = await db
    .updateTable("orders")
    .set((eb) => ({ status: "closing", close_reason: eb.fn.coalesce("close_reason", eb.val(reason)), updated_at: now }))
    .where("id", "=", id)
    .where("status", "in", ["open", "closing"])
    .where("token_id", "is not", null)
    .returning("id")
    .executeTakeFirst();
  return row !== undefined;
}

/** closing -> open, when an automatic close finds the price came back. */
export async function reopen(db: Db, id: bigint, fillBps: number): Promise<void> {
  await db
    .updateTable("orders")
    .set({ status: "open", close_reason: null, last_fill_bps: fillBps, updated_at: now })
    .where("id", "=", id)
    .execute();
}

export async function recordCloseAttempt(db: Db, id: bigint, attempts: number): Promise<void> {
  await db.updateTable("orders").set({ close_attempts: attempts, updated_at: now }).where("id", "=", id).execute();
}

export type CloseAmounts = { principal0: bigint; principal1: bigint; fees0: bigint; fees1: bigint };

export async function markClosed(db: Db, id: bigint, amounts: CloseAmounts): Promise<void> {
  await db
    .updateTable("orders")
    .set({
      status: "closed",
      received0_raw: amounts.principal0,
      received1_raw: amounts.principal1,
      fees0_raw: amounts.fees0,
      fees1_raw: amounts.fees1,
      closed_at: now,
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
}

/** Adds hours to an open order's time limit and allows a new expiry prompt. */
export async function extendExpiry(db: Db, id: bigint, hours: number): Promise<boolean> {
  const row = await db
    .updateTable("orders")
    .set({
      order_expires_at: sql<Date>`order_expires_at + make_interval(hours => ${hours})`,
      expiry_prompted: false,
      updated_at: now,
    })
    .where("id", "=", id)
    .where("status", "=", "open")
    .returning("id")
    .executeTakeFirst();
  return row !== undefined;
}

// Watching

export async function recordFill(db: Db, id: bigint, fillBps: number): Promise<void> {
  await db.updateTable("orders").set({ last_fill_bps: fillBps, updated_at: now }).where("id", "=", id).execute();
}

export async function recordNotice(db: Db, id: bigint, state: NoticeState, fillBps: number): Promise<void> {
  await db
    .updateTable("orders")
    .set({ notified: state, last_fill_bps: fillBps, updated_at: now })
    .where("id", "=", id)
    .execute();
}

export async function markExpiryPrompted(db: Db, id: bigint): Promise<void> {
  await db.updateTable("orders").set({ expiry_prompted: true, updated_at: now }).where("id", "=", id).execute();
}

export type OrderEvent = { fillBps?: number; block?: bigint; detail?: string };

export async function addEvent(db: Db, orderId: bigint, kind: string, event: OrderEvent = {}): Promise<void> {
  await db
    .insertInto("order_events")
    .values({
      order_id: orderId,
      kind,
      fill_bps: event.fillBps ?? null,
      block_number: event.block ?? null,
      detail: event.detail ?? null,
    })
    .execute();
}
