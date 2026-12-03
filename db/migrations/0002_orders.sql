-- Applied once by src/infra/db/migrations.ts. Written to be safe on databases that ran the old
-- db/schema.sql (every statement is idempotent).

-- Orders. Every number here was computed by code from chain reads, never by the model.
create table if not exists orders (
  id bigserial primary key,
  telegram_user_id bigint not null references users,
  status text not null check (status in ('proposed', 'cancelled', 'approved', 'open', 'failed', 'closing', 'closed', 'expired')),
  sell_token text not null check (sell_token in ('USDC', 'LINK')),
  amount_in_raw numeric(78, 0) not null,
  target_price text not null,              -- user's words: USDC per LINK, decimal string
  tick_lower integer not null,
  tick_upper integer not null,
  expected_out_raw numeric(78, 0) not null, -- full fill, before fees
  plan_block bigint not null,
  plan_tick integer not null,
  plan_hash text not null,
  approval_expires_at timestamptz not null,
  order_expires_at timestamptz not null,
  token_id numeric(78, 0),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One active order per user, enforced by the database.
create unique index if not exists orders_one_active on orders (telegram_user_id)
  where status in ('approved', 'open', 'closing');
-- How long the order stays open once placed (order_expires_at is reset when the mint lands).
alter table orders add column if not exists hours integer not null default 24 check (hours between 1 and 168);

-- Watching and closing.
alter table orders add column if not exists last_fill_bps integer not null default 0;
alter table orders add column if not exists notified text not null default 'none'
  check (notified in ('none', 'started', 'half', 'reversed'));
alter table orders add column if not exists expiry_prompted boolean not null default false;
alter table orders add column if not exists close_reason text check (close_reason in ('filled', 'user', 'expired'));
alter table orders add column if not exists close_attempts integer not null default 0;
alter table orders add column if not exists received0_raw numeric(78, 0);  -- USDC from the position (principal)
alter table orders add column if not exists received1_raw numeric(78, 0);  -- LINK from the position (principal)
alter table orders add column if not exists fees0_raw numeric(78, 0);
alter table orders add column if not exists fees1_raw numeric(78, 0);
alter table orders add column if not exists closed_at timestamptz;

-- What the watcher saw and did, per order.
create table if not exists order_events (
  id bigserial primary key,
  order_id bigint not null references orders,
  kind text not null,      -- started, half, reversed, filled, expired, close_retry, closed, close_failed, reopened
  fill_bps integer,
  block_number bigint,
  detail text,
  created_at timestamptz not null default now()
);
create index if not exists order_events_order on order_events (order_id, id);
