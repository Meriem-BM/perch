// LP positions on a local anvil fork of Sepolia, through the real Approve and Close taps and the
// watcher: both tokens deposited, fees earned from trades through the range (read without sending
// anything), one notice on leaving the range and one on returning, and a close that returns both
// tokens plus fees. Stand-ins: fixed test keys instead of Turnkey. Run via pnpm test:fork.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { sql } from "kysely";
import { type Address, createPublicClient, http, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

import { cardChannel, getOrderStatusTool, liveAgentServices } from "@perch/agent";
import { toPlainText } from "@perch/channels";
import { erc20Abi } from "@perch/contracts";
import type { Db } from "@perch/db";
import { takeFollowUps } from "@perch/services/follow-ups";
import {
  encodeOrderAction,
  getOrder,
  insertProposal,
  type Order,
  planHash,
  planLiquidity,
  watchTick,
} from "@perch/services/orders";
import { readTestPool, TOKENS } from "@perch/uniswap";
import { type BotDeps, handleButton, handleMessage } from "@perch/worker/bot";

import { setEthBalance, setTokenBalance, snapshot } from "../helpers/anvil.ts";
import { buttonPress, createUser, currentWorker, type TestBot, testBot, textMessage } from "../helpers/bot.ts";
import { rows, type TestDatabase, testDatabase } from "../helpers/database.ts";
import { seedTestPool } from "../helpers/pool.ts";
import { unusedModel } from "../helpers/scripted-model.ts";
import { testKeyWallets } from "../helpers/wallets.ts";

const FORK_URL = process.env.FORK_URL;
if (!FORK_URL) throw new Error("FORK_URL not set: run pnpm test:fork");

// Fixed test keys, funded on the fork. Test only.
const OPERATOR = privateKeyToAccount(`0x${"b1".repeat(32)}`);
const USER_KEY = privateKeyToAccount(`0x${"b2".repeat(32)}`);
const WORKER_KEY = privateKeyToAccount(`0x${"b3".repeat(32)}`);
const USER = 888n;
const WORKER = { name: "l", address: WORKER_KEY.address, url: "http://127.0.0.1:4104" };
const LINK = 10n ** 18n;
const USDC = 10n ** 6n;

let testDb: TestDatabase;
let db: Db;
let client: PublicClient;
let bot: TestBot;
let deps: BotDeps;
let restoreChain: () => Promise<void>;
let lp: Order;

const balanceOf = (token: Address) =>
  client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [USER_KEY.address] });
const lastOutbox = async () =>
  (await rows(db, sql<{ text: string }>`select text from outbox order by id desc limit 1`))[0]?.text ?? "";
const lastPlain = async () => toPlainText(await lastOutbox());
const lastSent = () => toPlainText(bot.sent.at(-1)?.text ?? "");
const press = (action: "approve" | "close", order: Order) =>
  handleButton(deps, buttonPress(USER, encodeOrderAction(action, order)));

async function testprice(price: string): Promise<void> {
  await handleMessage(deps, textMessage(USER, `/testprice ${price}`));
  assert.match(lastSent(), /LINK moved from .* to /, lastSent());
}

async function status(): Promise<Record<string, unknown>> {
  const ctx = {
    services: liveAgentServices(db, client),
    userId: USER,
    userNumbers: new Set<string>(),
    card: cardChannel(() => Promise.reject(new Error("no cards"))),
  };
  const result = await getOrderStatusTool.invoke("{}", ctx, new AbortController().signal);
  assert.equal(result.status, "success");
  return JSON.parse(result.content) as Record<string, unknown>;
}

before(async () => {
  client = createPublicClient({ chain: sepolia, cacheTime: 0, pollingInterval: 200, transport: http(FORK_URL) });
  restoreChain = await snapshot(client);
  testDb = await testDatabase("forkl");
  db = testDb.db;
  bot = testBot({
    db,
    client,
    wallets: testKeyWallets([OPERATOR, USER_KEY, WORKER_KEY]),
    worker: WORKER,
    model: unusedModel,
    operator: OPERATOR.address,
  });
  deps = bot.deps;
  await createUser(db, USER, { id: "l-user", address: USER_KEY.address });
  await currentWorker(db, WORKER);
  for (const who of [OPERATOR, USER_KEY, WORKER_KEY]) await setEthBalance(client, who.address, 10n ** 18n);
  await setTokenBalance(client, "LINK", USER_KEY.address, 2n * LINK);
  await setTokenBalance(client, "USDC", USER_KEY.address, 50n * USDC);
  await setTokenBalance(client, "LINK", OPERATOR.address, 500n * LINK);
  await setTokenBalance(client, "USDC", OPERATOR.address, 10_000n * USDC);
  await seedTestPool(client, FORK_URL, OPERATOR, { usdcRaw: 1_500n * USDC, linkRaw: 100n * LINK }); // at 15
});

after(async () => {
  await restoreChain();
  await testDb.drop();
});

test("Approve deposits both tokens into a range around the price", async () => {
  const pool = await readTestPool(client);
  assert.ok(pool);
  const plan = planLiquidity({ token: "LINK", amount: "1", lowPrice: "14.5", highPrice: "15.5", hours: 24 }, pool);
  const paired = plan.pairedAmountRaw ?? 0n;
  lp = await insertProposal(db, USER, plan, planHash(plan, USER));
  const [linkBefore, usdcBefore] = [await balanceOf(TOKENS.LINK.address), await balanceOf(TOKENS.USDC.address)];

  await press("approve", lp);
  assert.match(lastSent(), new RegExp(`Order #${lp.id} is live[\\s\\S]*Uniswap position #\\d+`), lastSent());
  assert.equal((lastSent().match(/Approval [12] \(/g) ?? []).length, 2, "both tokens approved");
  const open = await getOrder(db, lp.id);
  assert.equal(open?.status, "open");
  const linkIn = linkBefore - (await balanceOf(TOKENS.LINK.address));
  const usdcIn = usdcBefore - (await balanceOf(TOKENS.USDC.address));
  assert.ok(linkIn <= LINK && linkIn >= (LINK * 97n) / 100n, `LINK in ${linkIn}`);
  assert.ok(usdcIn <= paired && usdcIn >= (paired * 97n) / 100n, `USDC in ${usdcIn} of ${paired}`);
  lp = open;
});

test("trades through the range earn fees, read by a simulated collect (nothing sent)", async () => {
  const before = await status();
  assert.equal(before.in_range, true);
  await testprice("15.3");
  await testprice("14.8");
  const block = await client.getBlockNumber();
  const after = await status();
  assert.equal(after.in_range, true);
  assert.match(String(after.fees_earned_so_far), /^[\d.]+ USDC \+ [\d.]+ LINK$/);
  assert.notEqual(after.fees_earned_so_far, "0 USDC + 0 LINK");
  assert.equal(await client.getBlockNumber(), block, "reading fees sent nothing");
});

test("leaving the range notifies once (and queues a follow-up); returning notifies once", async () => {
  await takeFollowUps(db); // the earlier notices are not part of this test
  await testprice("16");
  assert.equal((await watchTick(deps)).notified, 1);
  assert.match(await lastPlain(), new RegExp(`LP position #${lp.id} left its range\\n\\nPrice now: 16 USDC per LINK`));
  assert.equal((await getOrder(db, lp.id))?.notified, "out_of_range");
  assert.equal((await status()).in_range, false);
  assert.equal((await watchTick(deps)).notified, 0, "once");
  assert.equal((await takeFollowUps(db)).get(USER)?.length, 1, "the agent follows up");

  await testprice("15.1");
  assert.equal((await watchTick(deps)).notified, 1);
  assert.match(await lastPlain(), /back in range\n\nPrice now: 15\.1 USDC per LINK\nIt is earning fees again/);
  assert.equal((await getOrder(db, lp.id))?.status, "open", "never closes by itself");
});

test("Close returns both tokens plus the fees earned", async () => {
  const [linkBefore, usdcBefore] = [await balanceOf(TOKENS.LINK.address), await balanceOf(TOKENS.USDC.address)];
  await press("close", lp);
  const done = await getOrder(db, lp.id);
  assert.equal(done?.status, "closed");
  assert.ok((done.received0Raw ?? 0n) > 0n && (done.received1Raw ?? 0n) > 0n, "both tokens back");
  assert.ok((done.fees0Raw ?? 0n) + (done.fees1Raw ?? 0n) > 0n, "fees collected");
  const linkBack = (await balanceOf(TOKENS.LINK.address)) - linkBefore;
  const usdcBack = (await balanceOf(TOKENS.USDC.address)) - usdcBefore;
  assert.equal(linkBack, (done.received1Raw ?? 0n) + (done.fees1Raw ?? 0n), "recorded = received (LINK)");
  assert.equal(usdcBack, (done.received0Raw ?? 0n) + (done.fees0Raw ?? 0n), "recorded = received (USDC)");
  const receipt = await lastPlain();
  assert.match(receipt, /closed\n\nBack in your wallet: [\d.]+ USDC \+ [\d.]+ LINK/);
  assert.doesNotMatch(receipt, /Average price/, "not a sale");
});
