// The single path for every transaction Perch signs.
//
// estimate (fails on a would-revert call) -> prepare -> sign (Turnkey) -> save hash and signed bytes
// -> broadcast -> wait for the receipt.
// Because the hash is saved before broadcast, a crash or timeout never leaves us guessing: on retry we
// look the hash up on chain, and if the node has never seen it we rebroadcast the exact same signed
// bytes (same nonce, so it can never double-spend).

import { sql } from "kysely";
import {
  type Account,
  type Address,
  type Hash,
  type Hex,
  keccak256,
  type PublicClient,
  type TransactionReceipt,
} from "viem";

import { errorMessage, type Logger, silentLogger, TxUncertainError } from "@perch/common";
import type { Db } from "@perch/db";

import { GAS_HEADROOM, RECEIPT_TIMEOUT_MS } from "./constants.ts";
import { retryRevert } from "./lag.ts";

export type TxRequest = { to: Address; data?: Hex; value?: bigint };
export type TxResult = { hash: Hash; status: "success" | "reverted"; blockNumber: bigint };
export type SenderDeps = { db: Db; client: PublicClient; logger?: Logger };

type TxRow = { hash: Hash; raw_tx: Hex; status: "signed" | "success" | "reverted"; block_number: bigint | null };

// One in-flight send per sender address in this process, so nonces never collide.
const queues = new Map<string, Promise<unknown>>();
function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(task);
  queues.set(key, next);
  return next;
}

/**
 * Sends the transaction for `actionId` at most once, ever. Calling again with the same action ID
 * returns the recorded outcome or finishes the recorded transaction.
 * Throws TxUncertainError when the outcome is not known yet.
 */
export function sendOnce(deps: SenderDeps, actionId: string, account: Account, request: TxRequest): Promise<TxResult> {
  const logger = (deps.logger ?? silentLogger).child({ action: actionId });
  return serialize(account.address.toLowerCase(), async () => {
    const existing = await loadTx(deps.db, actionId);
    if (existing) return reconcile(deps, actionId, existing, logger);

    if (!account.signTransaction) throw new Error("account cannot sign transactions");
    const call = {
      account,
      to: request.to,
      ...(request.data ? { data: request.data } : {}),
      ...(request.value ? { value: request.value } : {}),
    };
    // estimateGas fails on a call that would revert, so it doubles as the simulation. Nothing is
    // signed yet, so a revert is safe to try again (the node may not have the previous block).
    const estimate = await retryRevert(() => deps.client.estimateGas(call));
    const gas = (estimate * GAS_HEADROOM.numerator) / GAS_HEADROOM.denominator;
    const prepared = await deps.client.prepareTransactionRequest({ ...call, chain: deps.client.chain, gas });
    const raw = await account.signTransaction(prepared as Parameters<NonNullable<Account["signTransaction"]>>[0]);
    const hash = keccak256(raw);
    const inserted = await deps.db
      .insertInto("transactions")
      .values({ action_id: actionId, from_address: account.address, hash, raw_tx: raw, status: "signed" })
      .onConflict((oc) => oc.column("action_id").doNothing())
      .returning("action_id")
      .executeTakeFirst();
    if (!inserted) {
      // Another process recorded this action first. Follow its transaction; ours is never broadcast.
      const other = await loadTx(deps.db, actionId);
      if (!other) throw new Error(`action ${actionId} vanished`);
      return reconcile(deps, actionId, other, logger);
    }
    logger.info("signed, broadcasting", { hash });
    await deps.client.sendRawTransaction({ serializedTransaction: raw });
    return awaitReceipt(deps, actionId, hash, logger);
  });
}

/** Whether a transaction was ever recorded for this action (signed, mined, or reverted). */
export async function hasRecordedTx(db: Db, actionId: string): Promise<boolean> {
  return (await loadTx(db, actionId)) !== undefined;
}

async function loadTx(db: Db, actionId: string): Promise<TxRow | undefined> {
  const row = await db
    .selectFrom("transactions")
    .select(["hash", "raw_tx", "status", "block_number"])
    .where("action_id", "=", actionId)
    .executeTakeFirst();
  return row;
}

async function reconcile(deps: SenderDeps, actionId: string, row: TxRow, logger: Logger): Promise<TxResult> {
  if (row.status !== "signed") return { hash: row.hash, status: row.status, blockNumber: row.block_number ?? 0n };
  const receipt = await deps.client.getTransactionReceipt({ hash: row.hash }).catch(() => null);
  if (receipt) return recordReceipt(deps.db, actionId, receipt);
  const known = await deps.client.getTransaction({ hash: row.hash }).catch(() => null);
  if (!known) {
    logger.warn("unknown to the node, rebroadcasting the same signed bytes", { hash: row.hash });
    try {
      await deps.client.sendRawTransaction({ serializedTransaction: row.raw_tx });
    } catch (error) {
      // "nonce too low" here means another transaction used this nonce; ours can never be mined.
      throw new TxUncertainError(
        `${actionId}: rebroadcast of ${row.hash} failed (${errorMessage(error)}). Check chain state before doing anything else.`,
      );
    }
  }
  return awaitReceipt(deps, actionId, row.hash, logger);
}

async function awaitReceipt(deps: SenderDeps, actionId: string, hash: Hash, logger: Logger): Promise<TxResult> {
  let receipt: TransactionReceipt;
  try {
    receipt = await deps.client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
  } catch {
    throw new TxUncertainError(
      `${actionId}: no receipt for ${hash} yet. It stays recorded; the next attempt checks the chain first.`,
    );
  }
  logger.info("mined", { status: receipt.status, block: receipt.blockNumber });
  return recordReceipt(deps.db, actionId, receipt);
}

async function recordReceipt(db: Db, actionId: string, receipt: TransactionReceipt): Promise<TxResult> {
  await db
    .updateTable("transactions")
    .set({ status: receipt.status, block_number: receipt.blockNumber, updated_at: sql`now()` })
    .where("action_id", "=", actionId)
    .execute();
  return { hash: receipt.transactionHash, status: receipt.status, blockNumber: receipt.blockNumber };
}
