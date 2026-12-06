// End to end on a local anvil fork of Sepolia: chat -> plan -> card -> Approve tap -> real mint.
// Real bot handlers, real Postgres, real Uniswap contracts. Two stand-ins: a scripted model,
// and a wallet provider backed by anvil's public test keys instead of Turnkey.
// Run via pnpm test:fork.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { sql } from "kysely";
import { createPublicClient, createWalletClient, getAddress, http, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

import type { Model } from "@perch/agent";
import { toPlainText } from "@perch/channels";
import { positionManagerAbi } from "@perch/contracts";
import type { Db } from "@perch/db";
import { getOrder, usdcPerLinkToRatio } from "@perch/services/orders";
import { sqrtPriceX96OfRatio, TEST_POOL, UNISWAP } from "@perch/uniswap";
import { handleButton, handleMessage } from "@perch/worker/bot";

import { setTokenBalance } from "../helpers/anvil.ts";
import {
  buttonPress as tap,
  createUser,
  currentWorker,
  type TestBot,
  testBot,
  textMessage as msg,
} from "../helpers/bot.ts";
import { rows, type TestDatabase, testDatabase } from "../helpers/database.ts";
import {
  callTool as toolCall,
  lastToolResult as lastTool,
  scriptedModel,
  unusedModel,
} from "../helpers/scripted-model.ts";
import { testKeyWallets } from "../helpers/wallets.ts";

const FORK_URL = process.env.FORK_URL;
if (!FORK_URL) throw new Error("FORK_URL not set: run pnpm test:fork");

// Anvil's public dev keys #0 (pool operator) and #3 (user). Test only.
const OPERATOR = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const USER_KEY = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");
const USER = 777n;
// The worker that manages orders in this test (anvil dev key #1's address; it never signs here).
const WORKER = {
  name: "t",
  address: getAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
  url: "http://127.0.0.1:4100",
};
const OTHER_USER = 888n;

let testDb: TestDatabase;
let db: Db;
let client: PublicClient;
let bot: TestBot;
const deps = (model: Model = unusedModel) => bot.withModel(model);
const scripted = scriptedModel;

before(async () => {
  client = createPublicClient({ chain: sepolia, cacheTime: 0, pollingInterval: 200, transport: http(FORK_URL) });
  testDb = await testDatabase("fork");
  db = testDb.db;
  bot = testBot({ db, client, wallets: testKeyWallets([USER_KEY]), worker: WORKER, model: unusedModel });
  await createUser(db, USER, { id: "w-test", address: USER_KEY.address });
  await createUser(db, OTHER_USER, { id: "w-other", address: "0x000000000000000000000000000000000000bEEF" });
  await currentWorker(db, WORKER);

  // Create the pool at 15 USDC per LINK if this fork doesn't have it yet.
  const op = createWalletClient({ account: OPERATOR, chain: sepolia, transport: http(FORK_URL) });
  const hash = await op.writeContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "createAndInitializePoolIfNecessary",
    args: [
      TEST_POOL.token0.address,
      TEST_POOL.token1.address,
      TEST_POOL.fee,
      sqrtPriceX96OfRatio(usdcPerLinkToRatio("15")),
    ],
  });
  await client.waitForTransactionReceipt({ hash });
  await setTokenBalance(client, "LINK", USER_KEY.address, 10n ** 18n);
});

after(() => testDb.drop());

test("a number the user never said is refused by the tool", async () => {
  bot.sent.length = 0;
  let evidence = "";
  const model = scripted([
    toolCall("plan_range_order", { sell_token: "LINK", amount: "5", target_price: "16" }),
    (req) => {
      evidence = JSON.stringify(lastTool(req));
      return { text: "How much LINK do you want to sell?" };
    },
  ]);
  await handleMessage(deps(model), msg(USER, "sell some LINK if it reaches 16"));
  assert.match(evidence, /amount \\"5\\" does not appear/);
  assert.equal(bot.sent.at(-1)?.text, "How much LINK do you want to sell?");
  const [n] = await rows(db, sql`select count(*)::int as n from orders`);
  assert.equal(n?.n, 0);
});

test("a reply with a number not backed by evidence is not sent", async () => {
  bot.sent.length = 0;
  const model = scripted([
    toolCall("get_pool", {}),
    { text: "LINK is at 17.5 USDC right now." },
    { text: "LINK is at 17.5 USDC right now." },
  ]);
  await handleMessage(deps(model), msg(USER, "what's the price?"));
  assert.match(bot.sent.at(-1)?.text ?? "", /can't back every number/);
});

let approveData = "";

test("chat produces a stored plan and a code-rendered card with buttons", async () => {
  bot.sent.length = 0;
  const model = scripted([
    toolCall("plan_range_order", { sell_token: "LINK", amount: "0.25", target_price: "16" }),
    (req) => toolCall("request_approval", { plan_id: lastTool(req).plan_id }),
  ]);
  await handleMessage(deps(model), msg(USER, "sell 0.25 LINK if it reaches 16 USDC"));
  const card = bot.sent.find((s) => s.buttons);
  assert.ok(card, "plan card sent");
  const cardText = toPlainText(card.text);
  assert.match(cardText, /Sell 0\.25 LINK at 16 USDC/);
  assert.match(cardText, /Range: 16\.0108 to 16\.0268 USDC per LINK/);
  assert.match(cardText, /You get: about 4\.004703 USDC/);
  assert.deepEqual(
    card.buttons?.map((b) => b.label),
    ["Approve", "Cancel"],
  );
  const approve = card.buttons[0];
  approveData = approve && "data" in approve ? approve.data : "";
  assert.match(approveData, /^ap:\d+:[0-9a-f]{16}$/);
  assert.equal(bot.sent.at(-1), card, "the card is the last message: no extra line after it");
});

test("another user cannot approve the plan, and a tampered hash is refused", async () => {
  bot.sent.length = 0;
  await handleButton(deps(), tap(OTHER_USER, approveData));
  assert.match(bot.sent.at(-1)?.text ?? "", /not yours/);
  await handleButton(deps(), tap(USER, approveData.replace(/[0-9a-f]{16}$/, "0000000000000000")));
  assert.match(bot.sent.at(-1)?.text ?? "", /not yours or no longer exists/);
});

test("Cancel is bound to the plan hash", async () => {
  bot.sent.length = 0;
  const tampered = approveData.replace(/^ap:/, "cx:").replace(/[0-9a-f]{16}$/, "0000000000000000");
  await handleButton(deps(), tap(USER, tampered));
  const orderId = BigInt(approveData.split(":")[1] ?? "0");
  assert.equal((await getOrder(db, orderId))?.status, "proposed");
});

test("Approve places the order on chain from the user's wallet", async () => {
  bot.sent.length = 0;
  await handleButton(deps(), tap(USER, approveData));
  const placed = bot.sent.at(-1)?.text ?? "";
  assert.match(toPlainText(placed), /is live[\s\S]*Uniswap position #\d+/);
  const orderId = BigInt(approveData.split(":")[1] ?? "0");
  const o = await getOrder(db, orderId);
  assert.equal(o?.status, "open");
  assert.ok(o.tokenId);
  const owner = await client.readContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "ownerOf",
    args: [o.tokenId],
  });
  assert.equal(owner, USER_KEY.address);
  const pos = await client.readContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "positions",
    args: [o.tokenId],
  });
  assert.equal(pos[5], o.tickLower);
  assert.equal(pos[6], o.tickUpper);
  const txs = await rows(
    db,
    sql<{ action_id: string; status: string }>`select action_id, status from transactions order by action_id`,
  );
  assert.deepEqual(
    txs.map((t) => `${t.action_id}=${t.status}`),
    [`order:${orderId}:approve=success`, `order:${orderId}:mint=success`, `order:${orderId}:operator:t=success`],
  );
  const op = await client.readContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "getApproved",
    args: [o.tokenId],
  });
  assert.equal(op, WORKER.address, "the current worker is the position's operator");
});

test("a second Approve tap does nothing new", async () => {
  bot.sent.length = 0;
  await handleButton(deps(), tap(USER, approveData));
  assert.match(bot.sent.at(-1)?.text ?? "", /already open/);
  const [n] = await rows(db, sql`select count(*)::int as n from transactions`);
  assert.equal(n?.n, 3);
});

test("order status comes from the position on chain", async () => {
  bot.sent.length = 0;
  let status: Record<string, unknown> = {};
  const model = scripted([
    toolCall("get_order_status", {}),
    (req) => {
      status = lastTool(req);
      return { text: `Your order is ${String(status.status)}.` };
    },
  ]);
  await handleMessage(deps(model), msg(USER, "how is my order?"));
  assert.equal(status.status, "open");
  assert.equal(status.filled_percent, "0.00");
  assert.match(String(status.holds_now), /^0\.249999\d* LINK \+ 0 USDC$/);
  assert.equal(bot.sent.at(-1)?.text, "Your order is open.");
});

test("a new plan is refused while an order is active", async () => {
  bot.sent.length = 0;
  let evidence = "";
  const model = scripted([
    toolCall("plan_range_order", { sell_token: "LINK", amount: "0.5", target_price: "17" }),
    (req) => {
      evidence = JSON.stringify(lastTool(req));
      return { text: "You already have an open order." };
    },
  ]);
  await handleMessage(deps(model), msg(USER, "also sell 0.5 LINK at 17"));
  assert.match(evidence, /already has an active order/);
});
