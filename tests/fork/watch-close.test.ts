// Milestone 3 on a local anvil fork of Sepolia: /testprice moves a real pool, the watcher reports
// progress and auto-closes on a full fill, a reversal reopens, a crash mid-close resumes,
// expiry closes an unfilled order, and a Close tap closes a partial one.
// Stand-ins: anvil's public test keys instead of Turnkey. Run via pnpm test:fork.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { sql } from "kysely";
import {
  type Address,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  http,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

import { sendOnce } from "@perch/chain";
import { type Button, toPlainText } from "@perch/channels";
import { deadlineIn } from "@perch/common";
import { erc20Abi, positionManagerAbi } from "@perch/contracts";
import type { Db } from "@perch/db";
import {
  claimApproval,
  closeOrder,
  getOrder,
  insertProposal,
  orderActionId,
  placeOrder,
  planHash,
  planOrder,
  usdcPerLinkToRatio,
  watchTick,
} from "@perch/services/orders";
import {
  MAX_TICK,
  positionAmounts,
  readTestPool,
  sqrtPriceX96OfRatio,
  TEST_POOL,
  TOKENS,
  UNISWAP,
} from "@perch/uniswap";
import { type BotDeps, handleButton, handleMessage } from "@perch/worker/bot";

import { setTokenBalance } from "../helpers/anvil.ts";
import {
  buttonPress as buttonTap,
  createUser,
  currentWorker,
  type TestBot,
  testBot,
  textMessage,
} from "../helpers/bot.ts";
import { rows, type TestDatabase, testDatabase } from "../helpers/database.ts";
import { unusedModel } from "../helpers/scripted-model.ts";
import { testKeyWallets } from "../helpers/wallets.ts";

const FORK_URL = process.env.FORK_URL;
if (!FORK_URL) throw new Error("FORK_URL not set: run pnpm test:fork");

// Anvil's public dev keys: #4 operator, #5 user. Test only.
const OPERATOR = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a");
const USER_KEY = privateKeyToAccount("0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");
const USER = 555n;
// The worker that manages (and closes) orders: anvil dev key #2.
const WORKER_KEY = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const WORKER = { name: "w", address: WORKER_KEY.address, url: "http://127.0.0.1:4100" };

let testDb: TestDatabase;
let db: Db;
let client: PublicClient;
let bot: TestBot;
let deps: BotDeps;

const balanceOf = (t: Address, who: Address) =>
  client.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [who] });
const outbox = async () =>
  (await rows(db, sql<{ text: string; buttons: Button[] | null }>`select text, buttons from outbox order by id`)).map(
    (r) => toPlainText(r.text),
  );
const lastOutbox = async () => (await outbox()).at(-1) ?? "";
const testprice = async (p: string) => {
  bot.sent.length = 0;
  await handleMessage(deps, textMessage(USER, `/testprice ${p}`));
  const last = bot.sent.at(-1)?.text ?? "";
  assert.match(last, /LINK moved from .* to /, last);
  return last;
};

async function placeLinkSell(amount: string, target: string) {
  const pool = await readTestPool(client);
  assert.ok(pool);
  const plan = planOrder({ sellToken: "LINK", amount, targetPrice: target, hours: 24 }, pool);
  const proposal = await insertProposal(db, USER, plan, planHash(plan, USER));
  const claim = await claimApproval(db, USER, proposal.id, proposal.planHash.slice(0, 16));
  assert.ok(claim.ok);
  const r = await placeOrder(deps, claim.order);
  assert.equal(r.status, "open", r.status === "open" ? "" : r.message);
  return proposal.id;
}

before(async () => {
  client = createPublicClient({ chain: sepolia, cacheTime: 0, pollingInterval: 200, transport: http(FORK_URL) });
  testDb = await testDatabase("forkw");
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
  await createUser(db, USER, { id: "w-user", address: USER_KEY.address });
  await currentWorker(db, WORKER);

  await setTokenBalance(client, "LINK", USER_KEY.address, 2n * 10n ** 18n);
  await setTokenBalance(client, "LINK", OPERATOR.address, 20n * 10n ** 18n);
  await setTokenBalance(client, "USDC", OPERATOR.address, 300n * 10n ** 6n);

  // Pool at 15 USDC per LINK, seeded with thin full-range liquidity by the operator (what pool:seed does).
  const op = createWalletClient({ account: OPERATOR, chain: sepolia, transport: http(FORK_URL) });
  const wait = async (hash: `0x${string}`) =>
    assert.equal((await client.waitForTransactionReceipt({ hash })).status, "success");
  if (!(await readTestPool(client))) {
    await wait(
      await op.writeContract({
        address: UNISWAP.positionManager,
        abi: positionManagerAbi,
        functionName: "createAndInitializePoolIfNecessary",
        args: [
          TEST_POOL.token0.address,
          TEST_POOL.token1.address,
          TEST_POOL.fee,
          sqrtPriceX96OfRatio(usdcPerLinkToRatio("15")),
        ],
      }),
    );
  }
  for (const t of [TOKENS.USDC.address, TOKENS.LINK.address]) {
    await wait(
      await op.writeContract({
        address: t,
        abi: erc20Abi,
        functionName: "approve",
        args: [UNISWAP.positionManager, 10n ** 30n],
      }),
    );
  }
  const edge = Math.floor(MAX_TICK / 10) * 10;
  await wait(
    await op.sendTransaction({
      to: UNISWAP.positionManager,
      data: encodeFunctionData({
        abi: positionManagerAbi,
        functionName: "mint",
        args: [
          {
            token0: TEST_POOL.token0.address,
            token1: TEST_POOL.token1.address,
            fee: TEST_POOL.fee,
            tickLower: -edge,
            tickUpper: edge,
            amount0Desired: 30n * 10n ** 6n,
            amount1Desired: 2n * 10n ** 18n,
            amount0Min: 0n,
            amount1Min: 0n,
            recipient: OPERATOR.address,
            deadline: deadlineIn(600),
          },
        ],
      }),
    }),
  );
});

after(() => testDb.drop());

let first: bigint;

test("/testprice moves the seeded pool with a real swap", async () => {
  await testprice("15.5");
  assert.match(bot.sent.at(-1)?.text ?? "", /from 15 to 15\.5 USDC/);
});

test("watcher: no fill before the range, a progress update inside it", async () => {
  first = await placeLinkSell("0.25", "16");
  let s = await watchTick(deps);
  assert.deepEqual(s, { checked: 1, closed: 0, notified: 0 });
  await testprice("16.02"); // inside [16.0108, 16.0268)
  s = await watchTick(deps);
  assert.equal(s.notified, 1);
  assert.match(await lastOutbox(), /Order #\d+ (started filling|is [\d.]+% filled)/);
  assert.equal((await getOrder(db, first))?.status, "open");
});

test("watcher: full fill closes automatically, collects to the user, receipt in the outbox", async () => {
  const usdcBefore = await balanceOf(TOKENS.USDC.address, USER_KEY.address);
  await testprice("16.1");
  const s = await watchTick(deps);
  assert.equal(s.closed, 1);
  const o = await getOrder(db, first);
  assert.equal(o?.status, "closed");
  assert.equal(o.closeReason, "filled");
  assert.equal(o.received1Raw, 0n, "nothing left unsold");
  const got = (o.received0Raw ?? 0n) + (o.fees0Raw ?? 0n);
  assert.equal(
    (await balanceOf(TOKENS.USDC.address, USER_KEY.address)) - usdcBefore,
    got,
    "wallet received principal + fees",
  );
  assert.ok((o.received0Raw ?? 0n) >= 4_002_000n && (o.received0Raw ?? 0n) <= 4_007_000n, String(o.received0Raw));
  const r = await lastOutbox();
  assert.match(r, /filled\n\nBack in your wallet: 4\.00\d+ USDC\n/);
  assert.match(r, /Average price: 16\.0\d+ USDC per LINK/);
  assert.equal(await watchTick(deps).then((x) => x.closed), 0, "closing again does nothing");
});

test("an automatic close reopens the order if the price came back first", async () => {
  const id = await placeLinkSell("0.25", "16.5");
  await testprice("16.6");
  await rows(db, sql`update orders set status = 'closing', close_reason = 'filled' where id = ${id}`); // watcher decided to close...
  await testprice("16.4"); // ...but the price came back before the close ran
  assert.equal(await closeOrder(deps, id, "filled"), "reopened");
  const o = await getOrder(db, id);
  assert.equal(o?.status, "open");
  assert.equal(o.closeReason, null);
  assert.match(await lastOutbox(), /price moved back before I could close it/);
});

test("restart mid-close: liquidity removed, collect not yet sent, the watcher finishes it", async () => {
  const [o] = await rows(db, sql<{ id: bigint }>`select id from orders where status = 'open'`);
  assert.ok(o);
  await testprice("16.6");
  const order = await getOrder(db, o.id);
  assert.ok(order?.tokenId);
  // Simulate the crash: the close got as far as decreaseLiquidity, then the process died.
  await rows(db, sql`update orders set status = 'closing', close_reason = 'filled' where id = ${o.id}`);
  const pool = await readTestPool(client);
  const pos = await client.readContract({
    address: UNISWAP.positionManager,
    abi: positionManagerAbi,
    functionName: "positions",
    args: [order.tokenId],
  });
  assert.ok(pool);
  const exp = positionAmounts(pool.sqrtPriceX96, order.tickLower, order.tickUpper, pos[7]);
  await sendOnce({ db, client }, orderActionId.decrease(o.id, 0), USER_KEY, {
    to: UNISWAP.positionManager,
    data: encodeFunctionData({
      abi: positionManagerAbi,
      functionName: "decreaseLiquidity",
      args: [
        {
          tokenId: order.tokenId,
          liquidity: pos[7],
          amount0Min: (exp.amount0 * 99n) / 100n,
          amount1Min: 0n,
          deadline: deadlineIn(600),
        },
      ],
    }),
  });
  // "Restart": the next watcher tick resumes the close from chain state.
  const s = await watchTick(deps);
  assert.equal(s.closed, 1);
  const done = await getOrder(db, o.id);
  assert.equal(done?.status, "closed");
  const actions = (
    await rows(
      db,
      sql<{
        action_id: string;
      }>`select action_id from transactions where action_id like ${`order:${o.id}:%`} order by action_id`,
    )
  ).map((r) => r.action_id);
  assert.deepEqual(actions, [
    `order:${o.id}:approve`,
    `order:${o.id}:collect`,
    `order:${o.id}:decrease:0`,
    `order:${o.id}:mint`,
    `order:${o.id}:operator:w`,
  ]);
});

test("expiry with nothing filled closes the order and returns the tokens", async () => {
  await testprice("15");
  const id = await placeLinkSell("0.1", "16");
  await rows(db, sql`update orders set order_expires_at = now() - interval '1 minute' where id = ${id}`);
  const linkBefore = await balanceOf(TOKENS.LINK.address, USER_KEY.address);
  assert.equal((await watchTick(deps)).closed, 1);
  const o = await getOrder(db, id);
  assert.equal(o?.status, "closed");
  assert.equal(o.closeReason, "expired");
  assert.ok((await balanceOf(TOKENS.LINK.address, USER_KEY.address)) - linkBefore >= 99_999_999_999_999_000n);
  assert.match(await lastOutbox(), /closed at its time limit\n\nBack in your wallet: 0\.0999\d* LINK/);
});

test("expiry while partly filled asks; Close tap closes, other users can't", async () => {
  const id = await placeLinkSell("0.1", "16");
  const o = await getOrder(db, id);
  assert.ok(o);
  await testprice("16.02");
  await rows(db, sql`update orders set order_expires_at = now() - interval '1 minute' where id = ${id}`);
  await watchTick(deps);
  const [prompt] = await rows(
    db,
    sql<{
      text: string;
      buttons: Button[];
    }>`select text, buttons from outbox where buttons is not null order by id desc limit 1`,
  );
  assert.ok(prompt);
  assert.match(prompt.text, /reached its time limit/);
  assert.deepEqual(
    prompt.buttons.map((b) => b.label),
    ["Close now", "Keep 24h more"],
  );
  assert.equal((await watchTick(deps)).notified, 0, "asks only once");

  const first = prompt.buttons[0];
  const close = first && "data" in first ? first.data : "";
  const tap = (userId: bigint) => buttonTap(userId, close);
  await handleButton(deps, tap(999n));
  assert.equal((await getOrder(db, id))?.status, "open");
  await handleButton(deps, tap(USER));
  const done = await getOrder(db, id);
  assert.equal(done?.status, "closed");
  assert.equal(done.closeReason, "user");
  assert.ok((done.received0Raw ?? 0n) > 0n && (done.received1Raw ?? 0n) > 0n, "partial: both tokens back");
  assert.match(await lastOutbox(), /closed\n\nBack in your wallet: [\d.]+ USDC \+ [\d.]+ LINK/);
});
