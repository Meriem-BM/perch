-- One-time codes that link a second chat account to an existing Perch user. Only a hash of the
-- code is stored; codes expire after a few minutes and work once.
create table if not exists link_codes (
  code_hash text primary key,
  user_id bigint not null references users,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists link_codes_user on link_codes (user_id);
