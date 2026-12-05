-- Swaps: a market swap runs once on approval; a stop-loss is a swap armed with a trigger price that
-- the watcher runs, without asking again, when the pool price reaches it. Every number here was
-- computed by code from chain reads, never by the model.
create table if not exists swaps (
  id bigserial primary key,
  user_id bigint not null references users,
  kind text not null check (kind in ('market', 'stop')),
  status text not null check (status in ('proposed', 'cancelled', 'approved', 'armed', 'executing', 'done', 'failed', 'expired', 'revoked')),
  token_in text not null check (token_in in ('USDC', 'LINK')),
  amount_in_raw numeric(78, 0) not null,
  quoted_out_raw numeric(78, 0) not null,   -- market: the quoter's answer; stop: the amount at the trigger price
  min_out_raw numeric(78, 0) not null,      -- the swap reverts below this (slippage bound, fixed at approval)
  slippage_bps integer not null check (slippage_bps between 1 and 500),
  trigger_price text,                       -- stop only: USDC per LINK, the user's words
  plan_block bigint not null,
  plan_hash text not null,
  approval_expires_at timestamptz not null,
  expires_at timestamptz not null,          -- stop: disarmed after this; market: same as approval
  amount_out_raw numeric(78, 0),
  tx_hash text,
  error text,
  executed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'stop') = (trigger_price is not null))
);
-- One armed (or running) stop-loss per user.
create unique index if not exists swaps_one_stop on swaps (user_id) where kind = 'stop' and status in ('approved', 'armed', 'executing');
create index if not exists swaps_watch on swaps (status) where status in ('armed', 'executing');
