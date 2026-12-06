import { sql } from "kysely";

import type { Db } from "@perch/db";

import type { Worker } from "./types.ts";

export async function registerWorker(db: Db, worker: Worker): Promise<void> {
  await db
    .insertInto("workers")
    .values({ name: worker.name, address: worker.address, url: worker.url })
    .onConflict((oc) =>
      oc.column("name").doUpdateSet((eb) => ({
        address: eb.ref("excluded.address"),
        url: eb.ref("excluded.url"),
        updated_at: sql`now()`,
      })),
    )
    .execute();
}

export async function getWorker(db: Db, name: string): Promise<Worker | null> {
  const row = await db
    .selectFrom("workers")
    .select(["name", "address", "url"])
    .where("name", "=", name)
    .executeTakeFirst();
  return row ?? null;
}

export async function workersExcept(db: Db, name: string): Promise<Worker[]> {
  const rows = await db
    .selectFrom("workers")
    .select(["name", "address", "url"])
    .where("name", "<>", name)
    .orderBy("name")
    .execute();
  return rows;
}
