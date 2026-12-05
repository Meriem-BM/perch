-- Input tokens served from the provider's prompt cache (part of input_tokens, billed cheaper).
alter table agent_runs add column if not exists cached_input_tokens integer not null default 0;
