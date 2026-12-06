-- Price alerts: "tell me when LINK reaches 17". An alert trades nothing and needs no approval; the
-- current worker's watcher fires it once (a conditional update), sends the notice and queues a
-- follow-up so the agent can say what the user could do now.
create table if not exists price_alerts (
  id bigserial primary key,
  user_id bigint not null references users,
  -- USDC per LINK, as the user wrote it, and which side of the price it was set on.
  price text not null,
  direction text not null check (direction in ('above', 'below')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  fired_at timestamptz,
  cancelled_at timestamptz
);
create index if not exists price_alerts_active on price_alerts (user_id)
  where fired_at is null and cancelled_at is null;
