import { sql } from "kysely";
import { type Address, encodeFunctionData, type PublicClient } from "viem";

import { sendOnce, type TxResult } from "@perch/chain";
import type { Logger } from "@perch/common";
import type { EnabledFaucet, FaucetConfig } from "@perch/config";
import { erc20Abi } from "@perch/contracts";
import type { Db } from "@perch/db";
import { TOKENS } from "@perch/uniswap";

import { FAUCET_USERS_PER_DAY, faucetActionId } from "./constants.ts";
import type { WalletProvider } from "./types.ts";

export type DripResult = { eth: TxResult; link: TxResult | null };
export type FaucetDeps = { db: Db; client: PublicClient; wallets: WalletProvider; logger?: Logger };

/** One-time ETH and LINK drip to a user wallet. Idempotent per user through the action IDs. */
export async function dripOnce(
  deps: FaucetDeps,
  faucet: EnabledFaucet,
  userId: bigint,
  to: Address,
): Promise<DripResult> {
  const account = await deps.wallets.account(faucet.address);
  const eth = await sendOnce(deps, faucetActionId(userId, "ETH"), account, { to, value: faucet.eth });
  if (faucet.link === 0n) return { eth, link: null };
  const link = await sendOnce(deps, faucetActionId(userId, "LINK"), account, {
    to: TOKENS.LINK.address,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, faucet.link] }),
  });
  return { eth, link };
}

/** Whether every drip this faucet config sends has already succeeded for the user. */
export async function dripCompleted(db: Db, faucet: FaucetConfig, userId: bigint): Promise<boolean> {
  if (!faucet.enabled) return true;
  const expected = faucet.link === 0n ? 1 : 2;
  const done = await db
    .selectFrom("transactions")
    .select("action_id")
    .where("action_id", "in", [faucetActionId(userId, "ETH"), faucetActionId(userId, "LINK")])
    .where("status", "=", "success")
    .execute();
  return done.length >= expected;
}

/**
 * Whether the faucet may fund this user now: always when their drip already started (it must be
 * able to finish), otherwise only while fewer than FAUCET_USERS_PER_DAY users were funded in 24 hours.
 */
export async function dripAllowed(db: Db, userId: bigint): Promise<boolean> {
  const started = await db
    .selectFrom("transactions")
    .select("action_id")
    .where("action_id", "=", faucetActionId(userId, "ETH"))
    .executeTakeFirst();
  if (started) return true;
  const { count } = await db
    .selectFrom("transactions")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("action_id", "like", "faucet:%:ETH")
    .where("created_at", ">", sql<Date>`now() - interval '24 hours'`)
    .executeTakeFirstOrThrow();
  return Number(count) < FAUCET_USERS_PER_DAY;
}
