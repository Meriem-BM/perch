import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";

import { databaseUrl } from "@perch/config";

import type { Database } from "./schema.ts";

/** The database, or an open transaction (a Transaction is a Kysely too). */
export type Db = Kysely<Database>;

export type ConnectOptions = { url?: string; maxConnections?: number; searchPath?: string };

// bigint columns come back as JS bigint, never as lossy numbers (process-wide driver setting).
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => BigInt(value));

export function connect(options: ConnectOptions = {}): Db {
  const pool = new pg.Pool({
    connectionString: options.url ?? databaseUrl(),
    max: options.maxConnections ?? 5,
    ...(options.searchPath ? { options: `-c search_path=${options.searchPath}` } : {}),
  });
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
