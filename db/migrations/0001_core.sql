-- Users, signed transactions, and conversation memory. No private keys are ever stored here.
-- Applied once by src/infra/db/migrations.ts. Written to be safe on databases that ran the old
-- db/schema.sql (every statement is idempotent).

create table if not exists users (
  telegram_user_id bigint primary key,
  turnkey_wallet_id text unique,
  address text unique,
  created_at timestamptz not null default now()
);

-- Every transaction Perch signs. The hash and signed bytes are saved before broadcast,
-- so after a crash we can look the hash up on chain or rebroadcast the same bytes (same nonce).
create table if not exists transactions (
  action_id text primary key,                 -- idempotency key, e.g. faucet:123:ETH
  from_address text not null,
  hash text not null unique,
  raw_tx text not null,                       -- signed, public transaction bytes (not a key)
  status text not null check (status in ('signed', 'success', 'reverted')),
  block_number bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Short conversation memory: last N messages per chat.
create table if not exists messages (
  id bigserial primary key,
  telegram_user_id bigint not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_user_recent on messages (telegram_user_id, id desc);

-- Messages are stored before sending, so a restart neither drops nor re-creates them.
create table if not exists outbox (
  id bigserial primary key,
  chat_id bigint not null,
  text text not null,
  buttons jsonb,
  attempts integer not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists outbox_pending on outbox (id) where sent_at is null;
