// The orders lease: exactly one worker manages orders at a time. Every action that signs or
// answers checks it first (fencing), so a worker that lost the lease stops at its next check.

import { sql } from "kysely";

import type { Db } from "@perch/db";

import { ORDERS_LEASE } from "./constants.ts";
import type { Lease } from "./types.ts";

export async function currentLease(db: Db): Promise<Lease | null> {
  const lease = await db
    .selectFrom("leases")
    .select(["holder", "epoch"])
    .where("name", "=", ORDERS_LEASE)
    .executeTakeFirst();
  return lease ?? null;
}

export async function holdsLease(db: Db, workerName: string): Promise<boolean> {
  return (await currentLease(db))?.holder === workerName;
}

/** Records liveness. Returns false if this worker no longer holds the lease. */
export async function heartbeat(db: Db, workerName: string): Promise<boolean> {
  const row = await db
    .updateTable("leases")
    .set({ heartbeat_at: sql`now()` })
    .where("name", "=", ORDERS_LEASE)
    .where("holder", "=", workerName)
    .returning("name")
    .executeTakeFirst();
  return row !== undefined;
}

/** Moves the lease and returns the new epoch. Only the handoff procedure calls this. */
export async function moveLease(db: Db, toWorker: string): Promise<bigint> {
  const row = await db
    .insertInto("leases")
    .values({ name: ORDERS_LEASE, holder: toWorker, epoch: 1n })
    .onConflict((oc) =>
      oc.column("name").doUpdateSet((eb) => ({
        holder: eb.ref("excluded.holder"),
        epoch: eb("leases.epoch", "+", 1n),
        heartbeat_at: sql`now()`,
      })),
    )
    .returning("epoch")
    .executeTakeFirstOrThrow();
  return row.epoch;
}
