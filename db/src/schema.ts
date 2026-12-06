// The database schema as Kysely sees it: one interface per table, kept in step with
// db/migrations by hand. Every query is checked against these types at compile time.
//
// Driver conventions (client.ts): bigint columns are JS bigint; numeric(78,0) amounts are decimal
// strings (exact, any size); timestamptz is Date; jsonb is parsed JSON, written as a JSON string.

import type { ColumnType, Generated, JSONColumnType } from "kysely";

/** A column the database fills by default (now(), a sequence) unless a value is given. */
type Defaulted<T> = ColumnType<T, T | undefined, T>;
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
/** numeric(78, 0): token amounts and position IDs, as exact decimal strings. */
type Amount = ColumnType<string, string | bigint, string | bigint>;
/** 0x-prefixed hex: addresses, hashes, signed transactions (viem's Address, Hash and Hex). */
type Hex = `0x${string}`;

export interface Database {
  users: UsersTable;
  user_identities: UserIdentitiesTable;
  link_codes: LinkCodesTable;
  transactions: TransactionsTable;
  messages: MessagesTable;
  outbox: OutboxTable;
  orders: OrdersTable;
  order_events: OrderEventsTable;
  swaps: SwapsTable;
  follow_ups: FollowUpsTable;
  price_alerts: PriceAlertsTable;
  workers: WorkersTable;
  leases: LeasesTable;
  agent_runs: AgentRunsTable;
  schema_migrations: SchemaMigrationsTable;
}

export interface UsersTable {
  id: Generated<bigint>;
  turnkey_wallet_id: string | null;
  address: Hex | null;
  created_at: Timestamp;
}

export interface UserIdentitiesTable {
  channel: string;
  external_id: string;
  user_id: bigint;
  reply_address: string;
  created_at: Timestamp;
  last_seen_at: Timestamp;
}

export interface LinkCodesTable {
  code_hash: string;
  user_id: bigint;
  expires_at: Timestamp;
  used_at: Date | null;
  created_at: Timestamp;
}

export interface TransactionsTable {
  action_id: string;
  from_address: Hex;
  hash: Hex;
  raw_tx: Hex;
  status: "signed" | "success" | "reverted";
  block_number: bigint | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface MessagesTable {
  id: Generated<bigint>;
  user_id: bigint;
  role: "user" | "assistant";
  content: string;
  created_at: Timestamp;
}

export type StoredButton = { label: string; data: string } | { label: string; app: "position" | "wallet" | "market" };

export interface OutboxTable {
  id: Generated<bigint>;
  user_id: bigint;
  /** Both null for a notice (delivered to the identity last seen), both set for a reply. */
  channel: string | null;
  address: string | null;
  text: string;
  buttons: JSONColumnType<StoredButton[] | null, string | null, string | null>;
  attempts: Defaulted<number>;
  sent_at: Date | null;
  created_at: Timestamp;
}

export interface OrdersTable {
  id: Generated<bigint>;
  user_id: bigint;
  status: "proposed" | "cancelled" | "approved" | "open" | "failed" | "closing" | "closed" | "expired";
  strategy: Defaulted<"range_limit" | "liquidity">;
  sell_token: "USDC" | "LINK";
  amount_in_raw: Amount;
  /** Range limit orders only: the user's target, USDC per LINK. */
  target_price: string | null;
  /** Liquidity orders only: the other token's deposit, computed by code. */
  paired_amount_raw: ColumnType<string | null, string | bigint | null, string | bigint | null>;
  tick_lower: number;
  tick_upper: number;
  expected_out_raw: Amount;
  plan_block: bigint;
  plan_tick: number;
  plan_hash: string;
  approval_expires_at: Timestamp;
  order_expires_at: Timestamp;
  token_id: ColumnType<string | null, string | bigint | null, string | bigint | null>;
  error: string | null;
  hours: Defaulted<number>;
  last_fill_bps: Defaulted<number>;
  notified: Defaulted<"none" | "started" | "half" | "reversed" | "out_of_range">;
  expiry_prompted: Defaulted<boolean>;
  close_reason: "filled" | "user" | "expired" | null;
  close_attempts: Defaulted<number>;
  received0_raw: ColumnType<string | null, never, string | bigint | null>;
  received1_raw: ColumnType<string | null, never, string | bigint | null>;
  fees0_raw: ColumnType<string | null, never, string | bigint | null>;
  fees1_raw: ColumnType<string | null, never, string | bigint | null>;
  closed_at: Date | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface OrderEventsTable {
  id: Generated<bigint>;
  order_id: bigint;
  kind: string;
  fill_bps: number | null;
  block_number: bigint | null;
  detail: string | null;
  created_at: Timestamp;
}

export interface SwapsTable {
  id: Generated<bigint>;
  user_id: bigint;
  kind: "market" | "stop";
  status: "proposed" | "cancelled" | "approved" | "armed" | "executing" | "done" | "failed" | "expired" | "revoked";
  token_in: "USDC" | "LINK";
  amount_in_raw: Amount;
  quoted_out_raw: Amount;
  min_out_raw: Amount;
  slippage_bps: number;
  trigger_price: string | null;
  plan_block: bigint;
  plan_hash: string;
  approval_expires_at: Timestamp;
  expires_at: Timestamp;
  amount_out_raw: ColumnType<string | null, string | bigint | null | undefined, string | bigint | null>;
  tx_hash: Hex | null;
  error: string | null;
  executed_at: Date | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface FollowUpsTable {
  id: Generated<bigint>;
  user_id: bigint;
  note: string;
  created_at: Timestamp;
  handled_at: Date | null;
}

export interface PriceAlertsTable {
  id: Generated<bigint>;
  user_id: bigint;
  price: string;
  direction: "above" | "below";
  created_at: Timestamp;
  expires_at: Date;
  fired_at: Date | null;
  cancelled_at: Date | null;
}

export interface WorkersTable {
  name: string;
  address: Hex;
  url: string;
  updated_at: Timestamp;
}

export interface LeasesTable {
  name: string;
  holder: string;
  epoch: bigint;
  heartbeat_at: Timestamp;
}

export interface AgentRunsTable {
  id: Generated<bigint>;
  user_id: bigint;
  model_id: string;
  prompt_version: string;
  stop_reason: string;
  outcome: string;
  model_calls: number;
  tool_calls: number;
  input_tokens: Defaulted<number>;
  output_tokens: Defaulted<number>;
  cached_input_tokens: Defaulted<number>;
  duration_ms: number;
  unbacked_numbers: Defaulted<string[]>;
  trace: JSONColumnType<unknown[]>;
  created_at: Timestamp;
}

export interface SchemaMigrationsTable {
  name: string;
  applied_at: Timestamp;
}
