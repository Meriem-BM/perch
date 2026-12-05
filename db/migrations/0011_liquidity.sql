-- LP positions: a second order strategy. A liquidity order holds both tokens across a range around
-- the price; sell_token and amount_in_raw are the side the user named, paired_amount_raw the
-- other side code computed for it. It has no target price.
alter table orders drop constraint if exists orders_strategy_check;
alter table orders add constraint orders_strategy_check check (strategy in ('range_limit', 'liquidity'));
alter table orders add column if not exists paired_amount_raw numeric(78, 0);
alter table orders alter column target_price drop not null;
alter table orders drop constraint if exists orders_strategy_fields;
alter table orders add constraint orders_strategy_fields check (
  (strategy = 'range_limit' and target_price is not null and paired_amount_raw is null)
  or (strategy = 'liquidity' and target_price is null and paired_amount_raw is not null)
);
-- A liquidity position notifies when it leaves its range ('out_of_range') and when it returns ('none').
alter table orders drop constraint if exists orders_notified_check;
alter table orders add constraint orders_notified_check
  check (notified in ('none', 'started', 'half', 'reversed', 'out_of_range'));
