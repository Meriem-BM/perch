// Each test file gets its own Postgres schema with all migrations applied, dropped afterwards.

import { type RawBuilder, sql } from "kysely";

import { connect, type Db, migrate } from "@perch/db";

export type TestDatabase = { db: Db; drop(): Promise<void> };

export async function testDatabase(prefix: string): Promise<TestDatabase> {
  const schema = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const admin = connect({ maxConnections: 1 });
  await sql`create schema ${sql.id(schema)}`.execute(admin);
  await admin.destroy();
  const db = connect({ searchPath: schema });
  await migrate(db);
  return {
    db,
    async drop() {
      await sql`drop schema ${sql.id(schema)} cascade`.execute(db);
      await db.destroy();
    },
  };
}

type Row<T> = unknown extends T ? Record<string, unknown> : T;

/** Runs a raw query (test setup and checks) and returns its rows. */
export async function rows<T>(db: Db, query: RawBuilder<T>): Promise<Row<T>[]> {
  return (await query.execute(db)).rows as Row<T>[];
}
