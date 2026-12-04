import { type Env, optional, url } from "./env.ts";

export function databaseUrl(env: Env = process.env): string {
  return url("DATABASE_URL", optional(env, "DATABASE_URL", "postgres://perch:perch@127.0.0.1:54329/perch"), [
    "postgres:",
    "postgresql:",
  ]);
}
