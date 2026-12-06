// On Postgres: users and their channels, the outbox, follow-ups, account linking, wallets and the agent's records.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { sql } from "kysely";

import { postgresConversation, postgresRunRecorder } from "@perch/agent";
import {
  type Channel,
  channelMap,
  createLinkCode,
  deliverOutbox,
  identify,
  type InboundEvent,
  notifyUser,
  queueReply,
  redeemLinkCode,
} from "@perch/channels";
import { silentLogger } from "@perch/common";
import type { Db } from "@perch/db";
import { activeAlerts, cancelAlert, createAlert, fireAlerts } from "@perch/services/alerts";
import { notifyAndFollowUp, takeFollowUps } from "@perch/services/follow-ups";
import { usdcPerLinkToRatio } from "@perch/services/orders";
import {
  dripAllowed,
  ensureWallet,
  FAUCET_USERS_PER_DAY,
  faucetActionId,
  walletNameFor,
} from "@perch/services/wallets";
import { sqrtPriceX96OfRatio } from "@perch/uniswap";

import { createUser } from "../helpers/bot.ts";
import { rows, type TestDatabase, testDatabase } from "../helpers/database.ts";
import { fakeTurnkey } from "../helpers/fake-turnkey.ts";

describe("users and outbox", () => {
  let testDb: TestDatabase;
  let db: Db;

  before(async () => {
    testDb = await testDatabase("it");
    db = testDb.db;
  });

  after(() => testDb.drop());

  /** A channel that records deliveries, and can fail the first send of a given text. */
  function recordingChannel(id: Channel["id"], failOnce?: string): Channel & { delivered: string[] } {
    let failed = false;
    const delivered: string[] = [];
    return {
      id,
      delivered,
      send(address, message) {
        if (message.text === failOnce && !failed) {
          failed = true;
          return Promise.reject(new Error("channel down"));
        }
        delivered.push(`${address}:${message.text}`);
        return Promise.resolve();
      },
    };
  }

  const telegramEvent = (externalUserId: string, text = "hi"): InboundEvent => ({
    kind: "message",
    channel: "telegram",
    address: externalUserId,
    externalUserId,
    text,
  });

  test("identify: first contact creates one user, later contacts find the same one", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => identify(db, telegramEvent("501"))));
    assert.equal(new Set(results.map((conversation) => conversation.userId)).size, 1);
    const [first] = results;
    assert.ok(first);
    assert.ok(first.userId >= 2n ** 52n, "new users get IDs above the Telegram range");
    assert.deepEqual(first, { userId: first.userId, channel: "telegram", address: "501" });
    const [{ n } = { n: 0 }] = await rows(db, sql<{ n: number }>`select count(*)::int as n from users`);
    assert.equal(n, 1);
  });

  test("outbox: delivers in order, a failed send blocks only that conversation and is retried", async () => {
    const a = await identify(db, telegramEvent("601"));
    const b = await identify(db, telegramEvent("602"));
    await queueReply(db, a, { text: "a1" });
    await queueReply(db, b, { text: "b1" });
    await queueReply(db, a, { text: "a2" });
    const telegram = recordingChannel("telegram", "a1");
    const channels = channelMap([telegram]);
    assert.equal(await deliverOutbox(db, channels, silentLogger), 1);
    assert.deepEqual(telegram.delivered, ["602:b1"], "a2 must wait behind a1");
    assert.equal(await deliverOutbox(db, channels, silentLogger), 2);
    assert.deepEqual(telegram.delivered, ["602:b1", "601:a1", "601:a2"]);
    assert.equal(await deliverOutbox(db, channels, silentLogger), 0, "nothing is sent twice");
  });

  test("outbox: notices go where the user was last seen; buttons arrive channel-neutral", async () => {
    const user = await identify(db, telegramEvent("701"));
    await notifyUser(db, user.userId, {
      text: "filled",
      buttons: [{ label: "Close now", data: "cl:1:0123456789abcdef" }],
    });
    const sent: unknown[] = [];
    const telegram: Channel = {
      id: "telegram",
      send: (address, message) => (sent.push({ address, message }), Promise.resolve()),
    };
    assert.equal(await deliverOutbox(db, channelMap([telegram]), silentLogger), 1);
    assert.deepEqual(sent, [
      { address: "701", message: { text: "filled", buttons: [{ label: "Close now", data: "cl:1:0123456789abcdef" }] } },
    ]);
  });

  test("outbox: a gateway without the channel leaves the message for the gateway that has it", async () => {
    const user = await identify(db, telegramEvent("801"));
    await queueReply(db, user, { text: "later" });
    assert.equal(await deliverOutbox(db, channelMap([]), silentLogger), 0);
    const [row] = await rows(
      db,
      sql<{ attempts: number; sent_at: Date | null }>`
      select attempts, sent_at from outbox where text = 'later'`,
    );
    assert.deepEqual(row, { attempts: 0, sent_at: null });
  });
});

describe("follow-ups", () => {
  let testDb: TestDatabase;
  let db: Db;

  before(async () => {
    testDb = await testDatabase("it");
    db = testDb.db;
  });

  after(() => testDb.drop());

  const event = (externalUserId: string): InboundEvent => ({
    kind: "message",
    channel: "telegram",
    address: `chat-${externalUserId}`,
    externalUserId,
    text: "hi",
  });

  test("the notice and its note are written together; notes are claimed once, per user, in order", async () => {
    const alice = (await identify(db, event("fu-1"))).userId;
    const bob = (await identify(db, event("fu-2"))).userId;
    await notifyAndFollowUp(db, alice, { text: "Order #1 is filled." });
    await notifyAndFollowUp(db, bob, { text: "Stop-loss #2 done." });
    await notifyAndFollowUp(db, alice, { text: "Order #1 closed." });

    const outbox = await rows(db, sql<{ text: string }>`select text from outbox order by id`);
    assert.deepEqual(
      outbox.map((r) => r.text),
      ["Order #1 is filled.", "Stop-loss #2 done.", "Order #1 closed."],
    );
    const taken = await takeFollowUps(db);
    assert.deepEqual(taken.get(alice), ["Order #1 is filled.", "Order #1 closed."]);
    assert.deepEqual(taken.get(bob), ["Stop-loss #2 done."]);
    assert.equal((await takeFollowUps(db)).size, 0, "claimed once");
  });

  test("a stale note is dropped unanswered", async () => {
    const user = (await identify(db, event("fu-3"))).userId;
    await notifyAndFollowUp(db, user, { text: "old news" });
    await sql`update follow_ups set created_at = now() - interval '1 hour' where note = 'old news'`.execute(db);
    assert.equal((await takeFollowUps(db)).get(user), undefined);
    assert.equal((await takeFollowUps(db)).size, 0, "and not offered again");
  });
});

describe("account linking", () => {
  let testDb: TestDatabase;
  let db: Db;

  before(async () => {
    testDb = await testDatabase("it");
    db = testDb.db;
  });

  after(() => testDb.drop());

  const say = (externalUserId: string) =>
    ({ kind: "message", channel: "telegram", address: externalUserId, externalUserId, text: "hi" }) as const;
  const free = () => Promise.resolve(false);
  const account = (externalUserId: string, currentUserId: bigint) =>
    ({ channel: "telegram", externalUserId, currentUserId }) as const;

  test("a code moves the second account to the first user, once", async () => {
    const main = await identify(db, say("9001"));
    const second = await identify(db, say("9002"));
    assert.notEqual(main.userId, second.userId);

    const code = await createLinkCode(db, main.userId);
    assert.match(code, /^[A-Z2-9]{8}$/);
    const result = await redeemLinkCode(db, code.toLowerCase(), account("9002", second.userId), free);
    assert.deepEqual(result, { status: "linked", userId: main.userId });
    assert.equal((await identify(db, say("9002"))).userId, main.userId, "the account now resolves to main");

    const again = await redeemLinkCode(db, code, account("9002", main.userId), free);
    assert.deepEqual(again, { status: "invalid_code" }, "a code works once");
  });

  test("a new code replaces the old one, and expired codes fail", async () => {
    const main = await identify(db, say("9101"));
    const other = await identify(db, say("9102"));
    const old = await createLinkCode(db, main.userId);
    await createLinkCode(db, main.userId);
    assert.equal((await redeemLinkCode(db, old, account("9102", other.userId), free)).status, "invalid_code");

    const fresh = await createLinkCode(db, main.userId);
    await rows(db, sql`update link_codes set expires_at = now() - interval '1 second' where user_id = ${main.userId}`);
    assert.equal((await redeemLinkCode(db, fresh, account("9102", other.userId), free)).status, "invalid_code");
  });

  test("own code is already linked; an account with data is refused and the code stays usable", async () => {
    const main = await identify(db, say("9201"));
    const busy = await identify(db, say("9202"));
    const code = await createLinkCode(db, main.userId);
    assert.equal((await redeemLinkCode(db, code, account("9201", main.userId), free)).status, "already_linked");

    let checked: bigint | null = null;
    const inUse = (_tx: Db, userId: bigint) => {
      checked = userId;
      return Promise.resolve(true);
    };
    assert.equal((await redeemLinkCode(db, code, account("9202", busy.userId), inUse)).status, "account_in_use");
    assert.equal(checked, busy.userId);
    assert.equal((await identify(db, say("9202"))).userId, busy.userId, "nothing moved");
    const [row] = await rows(
      db,
      sql<{ used_at: Date | null }>`select used_at from link_codes where user_id = ${main.userId}`,
    );
    assert.equal(row?.used_at, null);
  });
});

describe("wallets and faucet", () => {
  let testDb: TestDatabase;
  let db: Db;

  before(async () => {
    testDb = await testDatabase("it");
    db = testDb.db;
  });

  after(() => testDb.drop());

  test("ensureWallet: concurrent /start creates exactly one wallet", async () => {
    const tk = fakeTurnkey();
    const results = await Promise.all(Array.from({ length: 5 }, () => ensureWallet(db, tk, 1001n)));
    assert.equal(tk.created.length, 1);
    assert.equal(new Set(results.map((r) => r.address)).size, 1);
    assert.equal(results.filter((r) => r.created).length, 1);
    const again = await ensureWallet(db, tk, 1001n);
    assert.equal(again.created, false);
  });

  test("ensureWallet: a wallet created in Turnkey but never saved is adopted, not duplicated", async () => {
    const tk = fakeTurnkey();
    const orphan = await tk.create(walletNameFor(2002n)); // simulates a crash after Turnkey create, before the DB insert
    const r = await ensureWallet(db, tk, 2002n);
    assert.equal(r.address, orphan.address);
    assert.equal(r.created, false);
    assert.equal(tk.created.length, 1);
  });

  test("dripAllowed: new users are capped per day; a drip already started may always finish", async () => {
    const sent = (userId: bigint) =>
      db
        .insertInto("transactions")
        .values({
          action_id: faucetActionId(userId, "ETH"),
          from_address: "0x0000000000000000000000000000000000000001",
          hash: `0x${userId.toString(16).padStart(64, "0")}`,
          raw_tx: "0x00",
          status: "success",
        })
        .execute();
    for (let i = 0; i < FAUCET_USERS_PER_DAY - 1; i++) await sent(5000n + BigInt(i));
    assert.equal(await dripAllowed(db, 6000n), true);
    await sent(6000n);
    assert.equal(await dripAllowed(db, 6001n), false);
    assert.equal(await dripAllowed(db, 6000n), true);
  });
});

describe("agent records", () => {
  let testDb: TestDatabase;
  let db: Db;

  before(async () => {
    testDb = await testDatabase("it");
    db = testDb.db;
  });

  after(() => testDb.drop());

  test("conversation: recent returns the last N messages, oldest first, per user", async () => {
    const store = postgresConversation(db);
    for (const content of ["one", "two", "three"]) await store.append(7n, { role: "user", content });
    await store.append(8n, { role: "assistant", content: "other user" });
    assert.deepEqual(await store.recent(7n, 2), [
      { role: "user", content: "two" },
      { role: "user", content: "three" },
    ]);
  });

  test("run recorder: stores counts, tokens, unbacked numbers and the trace", async () => {
    await postgresRunRecorder(db).record({
      userId: 7n,
      modelId: "m-1",
      promptVersion: "p-1",
      stop: "answer",
      outcome: "repaired",
      trace: [
        { kind: "model", ms: 12, outcome: "text", modelId: "m-1" },
        { kind: "tool", name: "get_pool", ms: 3, outcome: "success" },
      ] as never,
      usage: { inputTokens: 120, outputTokens: 30 },
      durationMs: 40,
      unbackedNumbers: ["17.5"],
    });
    const [run] = await rows(
      db,
      sql<{
        model_calls: number;
        tool_calls: number;
        input_tokens: number;
        unbacked_numbers: string[];
        trace: { kind: string }[];
        outcome: string;
      }>`
      select model_calls, tool_calls, input_tokens, unbacked_numbers, trace, outcome from agent_runs`,
    );
    assert.ok(run);
    assert.equal(run.outcome, "repaired");
    assert.equal(run.model_calls, 1);
    assert.equal(run.tool_calls, 1);
    assert.equal(run.input_tokens, 120);
    assert.deepEqual(run.unbacked_numbers, ["17.5"]);
    assert.deepEqual(
      run.trace.map((entry) => entry.kind),
      ["model", "tool"],
    );
  });
});

describe("price alerts", () => {
  let testDb: TestDatabase;
  let db: Db;
  const USER = 9_100n;
  const at = (price: string) => ({ sqrtPriceX96: sqrtPriceX96OfRatio(usdcPerLinkToRatio(price)) });

  before(async () => {
    testDb = await testDatabase("it");
    db = testDb.db;
    await createUser(db, USER, { id: "w-alerts", address: "0x00000000000000000000000000000000000a1e75" });
  });

  after(() => testDb.drop());

  test("an alert fires once when the price reaches it, with its notice and a follow-up note", async () => {
    const created = await createAlert(db, USER, "17", at("15"));
    assert.ok(created.ok);
    assert.equal(created.alert.direction, "above");
    assert.equal(await fireAlerts(db, at("16.9")), 0, "not reached yet");
    assert.equal(await fireAlerts(db, at("17.2")), 1);
    assert.equal(await fireAlerts(db, at("17.5")), 0, "never twice");
    const [notice] = await rows(db, sql<{ text: string }>`select text from outbox where user_id = ${USER}`);
    assert.match(notice?.text ?? "", /LINK rose to 17 USDC[\s\S]*Nothing was traded/);
    assert.equal((await takeFollowUps(db)).get(USER)?.length, 1);
    assert.deepEqual(await activeAlerts(db, USER), []);
  });

  test("a cancelled alert never fires; at most three at a time", async () => {
    const low = await createAlert(db, USER, "14", at("15"));
    assert.ok(low.ok);
    assert.equal(low.alert.direction, "below");
    assert.equal(await cancelAlert(db, USER, low.alert.id), true);
    assert.equal(await cancelAlert(db, USER, low.alert.id), false, "already cancelled");
    assert.equal(await fireAlerts(db, at("13")), 0);
    for (const price of ["18", "19", "20"]) assert.ok((await createAlert(db, USER, price, at("15"))).ok);
    const fourth = await createAlert(db, USER, "21", at("15"));
    assert.equal(fourth.ok, false);
  });
});
