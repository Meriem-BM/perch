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

/** The lease with how long its holder has been silent, measured by the database clock. */
export async function leaseStatus(db: Db): Promise<(Lease & { silentSeconds: number }) | null> {
  const lease = await db
    .selectFrom("leases")
    .select(["holder", "epoch", sql<number>`extract(epoch from now() - heartbeat_at)::float8`.as("silentSeconds")])
    .where("name", "=", ORDERS_LEASE)
    .executeTakeFirst();
  return lease ?? null;
}

/**
 * Takes the lease from a silent holder: only if it is still the lease that was checked (same
 * holder and epoch) and still silent, so two standbys, or a holder that just woke up, can't both win.
 * Returns the new epoch, or null if the lease changed or its holder spoke in the meantime.
 */
export async function takeSilentLease(
  db: Db,
  toWorker: string,
  seen: Lease,
  silentSeconds: number,
): Promise<bigint | null> {
  const row = await db
    .updateTable("leases")
    .set((eb) => ({ holder: toWorker, epoch: eb("epoch", "+", 1n), heartbeat_at: sql`now()` }))
    .where("name", "=", ORDERS_LEASE)
    .where("holder", "=", seen.holder)
    .where("epoch", "=", seen.epoch)
    .where(sql<boolean>`heartbeat_at < now() - make_interval(secs => ${silentSeconds})`)
    .returning("epoch")
    .executeTakeFirst();
  return row?.epoch ?? null;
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
