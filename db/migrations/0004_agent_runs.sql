-- One row per agent run (one user turn), for debugging, cost tracking, and evals.
-- Holds no message text beyond the trace's tool names and outcomes.
create table if not exists agent_runs (
  id bigserial primary key,
  telegram_user_id bigint not null,
  model_id text not null,
  prompt_version text not null,
  stop_reason text not null,
  outcome text not null,                    -- reply, card, repaired, fallback, rejected_input
  model_calls integer not null,
  tool_calls integer not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  duration_ms integer not null,
  unbacked_numbers text[] not null default '{}',
  trace jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists agent_runs_recent on agent_runs (created_at desc);
create index if not exists agent_runs_user on agent_runs (telegram_user_id, id desc);
