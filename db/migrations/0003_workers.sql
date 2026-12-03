-- Applied once by src/infra/db/migrations.ts. Written to be safe on databases that ran the old
-- db/schema.sql (every statement is idempotent).

-- Workers and the order-management lease (ENS handoff).
create table if not exists workers (
  name text primary key check (name ~ '^[a-z0-9-]{1,20}$'),
  address text not null,              -- the worker's Turnkey signer
  url text not null,                  -- public HTTPS base URL, published in ENS when it is current
  updated_at timestamptz not null default now()
);
-- Exactly one worker manages orders at a time. Moved only by the handoff procedure.
create table if not exists leases (
  name text primary key,
  holder text not null references workers,
  epoch bigint not null,
  heartbeat_at timestamptz not null default now()
);
