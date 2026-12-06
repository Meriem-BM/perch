// Recent agent runs from agent_runs: outcome, tools, tokens, latency. No message text is stored.
//   pnpm agent:runs            last 20 runs
//   pnpm agent:runs --limit 50 --user 123456

import { sql } from "kysely";

import { connect } from "@perch/db";

import { option } from "../lib/cli.ts";

type TraceStep = { kind: string; name?: string; outcome: string };

const limit = Number(option("limit") ?? "20");
const user = option("user");
const db = connect();
try {
  const rows = await db
    .selectFrom("agent_runs")
    .selectAll()
    .$if(user !== undefined, (q) => q.where("user_id", "=", BigInt(user ?? "0")))
    .orderBy("id", "desc")
    .limit(Number.isInteger(limit) && limit > 0 ? limit : 20)
    .execute();
  for (const run of rows.reverse()) {
    const tools = (run.trace as TraceStep[])
      .filter((entry) => entry.kind === "tool")
      .map((entry) => `${entry.name ?? "?"}:${entry.outcome}`);
    console.log(
      [
        `#${run.id} ${run.created_at.toISOString().slice(0, 19)} user=${run.user_id}`,
        `${run.outcome}/${run.stop_reason}`,
        `model=${run.model_id} prompt=${run.prompt_version}`,
        `calls=${run.model_calls}m/${run.tool_calls}t tokens=${run.input_tokens}+${run.output_tokens} cached=${run.cached_input_tokens} ${run.duration_ms}ms`,
        tools.length ? `tools=${tools.join(",")}` : "",
        run.unbacked_numbers.length ? `unbacked=${run.unbacked_numbers.join(",")}` : "",
      ]
        .filter(Boolean)
        .join("  "),
    );
  }
  const totals = await db
    .selectFrom("agent_runs")
    .select([
      sql<bigint>`count(*)`.as("runs"),
      sql<bigint>`coalesce(sum(input_tokens), 0)::bigint`.as("tokens_in"),
      sql<bigint>`coalesce(sum(output_tokens), 0)::bigint`.as("tokens_out"),
      sql<bigint>`coalesce(sum(cached_input_tokens), 0)::bigint`.as("tokens_cached"),
      sql<number | null>`percentile_cont(0.5) within group (order by duration_ms)`.as("p50"),
      sql<bigint>`count(*) filter (where outcome = 'fallback')`.as("fallbacks"),
      sql<bigint>`count(*) filter (where trace @> '[{"role":"fast"}]' and trace @> '[{"role":"strong"}]')`.as(
        "escalations",
      ),
    ])
    .executeTakeFirstOrThrow();
  console.log(
    `\nall time: ${totals.runs} runs, ${totals.tokens_in} + ${totals.tokens_out} tokens (${totals.tokens_cached} cached), median ${Math.round(totals.p50 ?? 0)}ms, ${totals.fallbacks} fallbacks, ${totals.escalations} escalated to the strong model`,
  );
} finally {
  await db.destroy();
}
