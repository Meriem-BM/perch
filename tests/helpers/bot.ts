// BotDeps for flow tests: a recording reply function instead of the outbox, Postgres-backed agent.

import { sql } from "kysely";
import type { PublicClient } from "viem";

import { liveAgentServices, type Model, modelRouter, postgresConversation, postgresRunRecorder } from "@perch/agent";
import { type Button, type Conversation, linkIdentity } from "@perch/channels";
import { silentLogger } from "@perch/common";
import type { Db } from "@perch/db";
import type { WalletProvider } from "@perch/services/wallets";
import type { Worker } from "@perch/services/workers";
import type { BotDeps, ButtonPress, UserMessage } from "@perch/worker/bot";
import { cooldown } from "@perch/worker/limits";

import { rows } from "./database.ts";

export type SentMessage = { to: Conversation; text: string; buttons?: readonly Button[] };

export type TestBot = { deps: BotDeps; sent: SentMessage[]; withModel(model: Model): BotDeps };

export function testBot(options: {
  db: Db;
  client: PublicClient;
  wallets: WalletProvider;
  worker: Worker;
  model: Model;
  operator?: BotDeps["operator"];
}): TestBot {
  const sent: SentMessage[] = [];
  const build = (model: Model): BotDeps => ({
    db: options.db,
    client: options.client,
    wallets: options.wallets,
    worker: options.worker,
    logger: silentLogger,
    faucet: { enabled: false },
    operator: options.operator ?? null,
    testPriceCooldown: cooldown(0),
    ensName: "perch.eth",
    agent: {
      models: modelRouter(model),
      services: liveAgentServices(options.db, options.client),
      conversation: postgresConversation(options.db),
      recorder: postgresRunRecorder(options.db),
    },
    reply: (to, message) => {
      sent.push({ to, text: message.text, ...(message.buttons ? { buttons: message.buttons } : {}) });
      return Promise.resolve();
    },
  });
  return { deps: build(options.model), sent, withModel: build };
}

/** A Telegram private chat with this user (chat ID = user ID, as for every migrated user). */
export const telegramChat = (userId: bigint): Conversation => ({
  userId,
  channel: "telegram",
  address: String(userId),
});
export const textMessage = (userId: bigint, text: string, externalUserId = String(userId)): UserMessage => ({
  ...telegramChat(userId),
  text,
  externalUserId,
});
export const buttonPress = (userId: bigint, data: string): ButtonPress => ({ ...telegramChat(userId), data });

/** Inserts a user with a wallet, reachable on Telegram. */
export async function createUser(db: Db, userId: bigint, wallet: { id: string; address: string }): Promise<void> {
  await rows(
    db,
    sql`insert into users (id, turnkey_wallet_id, address) values (${userId}, ${wallet.id}, ${wallet.address})`,
  );
  await linkIdentity(db, userId, { channel: "telegram", externalUserId: String(userId), address: String(userId) });
}

/** Registers a worker and gives it the orders lease. */
export async function currentWorker(db: Db, worker: Worker): Promise<void> {
  await rows(
    db,
    sql`insert into workers (name, address, url) values (${worker.name}, ${worker.address}, ${worker.url})`,
  );
  await rows(db, sql`insert into leases (name, holder, epoch) values ('orders', ${worker.name}, 1)`);
}
