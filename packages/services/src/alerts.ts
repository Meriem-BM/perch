// Price alerts: "tell me when LINK reaches 17". An alert trades nothing, so it needs no card or
// approval. The current worker's watcher fires each one once (a conditional update, so a re-run
// or a second worker can't send it twice), sends a fixed notice, and queues a follow-up so the
// agent can say what the user could do now. This is where Perch starts a conversation itself.

import { sql } from "kysely";
import type { PublicClient } from "viem";

import { md, notifyUser } from "@perch/channels";
import type { Db } from "@perch/db";
import { type PoolState, readTestPool, sqrtPriceX96OfRatio } from "@perch/uniswap";

import { queueFollowUp } from "./follow-ups.ts";
import { appButton, priceText, usdcPerLink, usdcPerLinkToRatio } from "./orders/index.ts";

/** Active alerts per user, and how long one waits before it lapses quietly. */
export const MAX_ACTIVE_ALERTS = 3;
export const ALERT_DAYS = 7;
const BELL = "🔔";

export type PriceAlert = {
  id: bigint;
  userId: bigint;
  /** USDC per LINK, as the user wrote it. */
  price: string;
  /** Fires when the price rises to it ("above") or falls to it ("below"). */
  direction: "above" | "below";
  expiresAt: Date;
};

export type AlertResult = { ok: true; alert: PriceAlert } | { ok: false; reason: string };

const active = (db: Db) =>
  db
    .selectFrom("price_alerts")
    .select(["id", "user_id", "price", "direction", "expires_at"])
    .where("fired_at", "is", null)
    .where("cancelled_at", "is", null)
    .where("expires_at", ">", sql<Date>`now()`);

const toAlert = (row: {
  id: bigint;
  user_id: bigint;
  price: string;
  direction: "above" | "below";
  expires_at: Date;
}): PriceAlert => ({
  id: row.id,
  userId: row.user_id,
  price: row.price,
  direction: row.direction,
  expiresAt: row.expires_at,
});

/** The side of the price now an alert sits on: true when the price must rise to reach it. */
export function alertDirection(price: string, pool: Pick<PoolState, "sqrtPriceX96">): "above" | "below" | null {
  const target = sqrtPriceX96OfRatio(usdcPerLinkToRatio(price));
  // USDC per LINK falls as sqrtPrice rises.
  if (target < pool.sqrtPriceX96) return "above";
  if (target > pool.sqrtPriceX96) return "below";
  return null;
}

/** True once the price has reached the alert's level. */
export function alertReached(alert: Pick<PriceAlert, "price" | "direction">, pool: Pick<PoolState, "sqrtPriceX96">) {
  const target = sqrtPriceX96OfRatio(usdcPerLinkToRatio(alert.price));
  return alert.direction === "above" ? pool.sqrtPriceX96 <= target : pool.sqrtPriceX96 >= target;
}

export async function createAlert(
  db: Db,
  userId: bigint,
  price: string,
  pool: Pick<PoolState, "sqrtPriceX96">,
): Promise<AlertResult> {
  const direction = alertDirection(price, pool);
  if (!direction) return { ok: false, reason: `LINK is at ${price} USDC right now.` };
  if ((await activeAlerts(db, userId)).length >= MAX_ACTIVE_ALERTS) {
    return { ok: false, reason: `You already have ${MAX_ACTIVE_ALERTS} alerts. Cancel one first.` };
  }
  const row = await db
    .insertInto("price_alerts")
    .values({
      user_id: userId,
      price,
      direction,
      expires_at: sql<Date>`now() + make_interval(days => ${ALERT_DAYS})`,
    })
    .returning(["id", "user_id", "price", "direction", "expires_at"])
    .executeTakeFirstOrThrow();
  return { ok: true, alert: toAlert(row) };
}

export async function activeAlerts(db: Db, userId: bigint): Promise<PriceAlert[]> {
  const rows = await active(db).where("user_id", "=", userId).orderBy("id").execute();
  return rows.map(toAlert);
}

/** Cancels one of the user's active alerts. False if there is no such active alert. */
export async function cancelAlert(db: Db, userId: bigint, alertId: bigint): Promise<boolean> {
  const row = await db
    .updateTable("price_alerts")
    .set({ cancelled_at: sql`now()` })
    .where("id", "=", alertId)
    .where("user_id", "=", userId)
    .where("fired_at", "is", null)
    .where("cancelled_at", "is", null)
    .returning("id")
    .executeTakeFirst();
  return row !== undefined;
}

export function alertText(alert: Pick<PriceAlert, "price" | "direction">, priceNow: string): string {
  return md.paragraphs(
    md.title(BELL, `LINK ${alert.direction === "above" ? "rose" : "fell"} to ${alert.price} USDC`),
    md.field("Price now", priceText(priceNow)),
    "You asked me to tell you. Nothing was traded.",
  );
}

/** Reads the pool and fires the alerts it reached. Only the current worker calls this. */
export async function alertTick(db: Db, client: PublicClient): Promise<number> {
  const pool = await readTestPool(client);
  if (!pool) throw new Error("test pool unreadable");
  return fireAlerts(db, pool);
}

/** Fires every active alert the price has reached: once each, notice and follow-up together. */
export async function fireAlerts(db: Db, pool: Pick<PoolState, "sqrtPriceX96">): Promise<number> {
  let fired = 0;
  const priceNow = usdcPerLink(pool.sqrtPriceX96);
  for (const alert of (await active(db).orderBy("id").execute()).map(toAlert)) {
    if (!alertReached(alert, pool)) continue;
    await db.transaction().execute(async (tx) => {
      const claimed = await tx
        .updateTable("price_alerts")
        .set({ fired_at: sql`now()` })
        .where("id", "=", alert.id)
        .where("fired_at", "is", null)
        .where("cancelled_at", "is", null)
        .returning("id")
        .executeTakeFirst();
      if (!claimed) return;
      const text = alertText(alert, priceNow);
      await notifyUser(tx, alert.userId, { text, buttons: [appButton("market", "📊 See the market")] });
      await queueFollowUp(tx, alert.userId, text);
      fired++;
    });
  }
  return fired;
}
