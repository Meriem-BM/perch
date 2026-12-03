// Ordered SQL migrations from db/migrations. Each file runs once, in its own transaction, and is
// recorded in schema_migrations. Files are append-only: never edit one that has shipped.

import { readdirSync, readFileSync } from "node:fs";

import { sql } from "kysely";

import type { Db } from "./client.ts";

const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file))
    .sort();
}

/** Applies pending migrations and returns the names applied in this call. */
export async function migrate(db: Db): Promise<string[]> {
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`.execute(
    db,
  );
  const done = new Set((await db.selectFrom("schema_migrations").select("name").execute()).map((row) => row.name));
  const applied: string[] = [];
  for (const file of migrationFiles()) {
    if (done.has(file)) continue;
    const body = readFileSync(new URL(file, MIGRATIONS_DIR), "utf8");
    await db.transaction().execute(async (tx) => {
      // No parameters: the driver sends the file as one simple query, so it may hold many statements.
      await sql.raw(body).execute(tx);
      await tx.insertInto("schema_migrations").values({ name: file }).execute();
    });
    applied.push(file);
  }
  return applied;
}
