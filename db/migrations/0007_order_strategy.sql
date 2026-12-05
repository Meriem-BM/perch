-- Which strategy manages an order. Every order so far is a range limit order.
alter table orders add column if not exists strategy text not null default 'range_limit'
  check (strategy in ('range_limit'));
