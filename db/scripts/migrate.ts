// Applies pending migrations from db/migrations.
import { connect, migrate, migrationFiles } from "../src/index.ts";

const db = connect();
try {
  const applied = await migrate(db);
  console.log(applied.length ? `applied: ${applied.join(", ")}` : `up to date (${migrationFiles().length} migrations)`);
} finally {
  await db.destroy();
}
