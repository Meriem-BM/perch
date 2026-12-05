-- Events the agent follows up on (an order filling or reversing, a receipt, a stop that ran). The
-- watchers write one next to the user's fixed notice, in the same transaction where they can; the
-- current worker turns pending ones into a short agent reply. Notes are code-written facts.
create table if not exists follow_ups (
  id bigserial primary key,
  user_id bigint not null references users,
  note text not null,
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index if not exists follow_ups_pending on follow_ups (id) where handled_at is null;
