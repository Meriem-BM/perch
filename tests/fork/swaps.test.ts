// Swaps and stop-losses on a local anvil fork of Sepolia, through the real button handlers and the
// stop watcher: a market swap priced by Uniswap's QuoterV2, a stop-loss that runs by itself once
// the price falls to its trigger, a revoked stop that never runs, and a swap whose minimum cannot
// be met reverting with the tokens left in the wallet.
// Stand-ins: fixed test keys instead of Turnkey. Run via pnpm test:fork.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { sql } from "kysely";
import { type Address, createPublicClient, http, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

import { liveAgentServices } from "@perch/agent";
import { toPlainText } from "@perch/channels";
import { erc20Abi } from "@perch/contracts";
import type { Db } from "@perch/db";
import { takeFollowUps } from "@perch/services/follow-ups";
import { marketSummary } from "@perch/services/insights";
import {
  DEFAULT_STOP_SLIPPAGE_BPS,
  encodeSwapAction,
  getSwap,
  insertSwapProposal,
  planMarketSwap,
  planStopLoss,
  stopTick,
  type Swap,
  type SwapPlan,
  swapPlanHash,
} from "@perch/services/swaps";
import { quoteExactInput, readTestPool, TOKENS } from "@perch/uniswap";
import { type BotDeps, followUp, handleButton, handleMessage } from "@perch/worker/bot";

import { setEthBalance, setTokenBalance, snapshot } from "../helpers/anvil.ts";
import { buttonPress, createUser, currentWorker, type TestBot, testBot, textMessage } from "../helpers/bot.ts";
import { rows, type TestDatabase, testDatabase } from "../helpers/database.ts";
import { seedTestPool } from "../helpers/pool.ts";
import { answer, callTool, scriptedModel, unusedModel } from "../helpers/scripted-model.ts";
import { testKeyWallets } from "../helpers/wallets.ts";

const FORK_URL = process.env.FORK_URL;
if (!FORK_URL) throw new Error("FORK_URL not set: run pnpm test:fork");

// Fixed test keys, funded on the fork. Test only.
const OPERATOR = privateKeyToAccount(`0x${"a1".repeat(32)}`);
const USER_KEY = privateKeyToAccount(`0x${"a2".repeat(32)}`);
const WORKER_KEY = privateKeyToAccount(`0x${"a3".repeat(32)}`);
const USER = 777n;
const WORKER = { name: "s", address: WORKER_KEY.address, url: "http://127.0.0.1:4103" };
const LINK = 10n ** 18n;
const USDC = 10n ** 6n;

let testDb: TestDatabase;
let db: Db;
let client: PublicClient;
let bot: TestBot;
let deps: BotDeps;
let restoreChain: () => Promise<void>;

const balanceOf = (token: Address) =>
  client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [USER_KEY.address] });
const outbox = async () =>
  (await rows(db, sql<{ text: string }>`select text from outbox order by id`)).map((r) => toPlainText(r.text));
const press = (action: "approve" | "cancel" | "revoke", swap: Swap) =>
  handleButton(deps, buttonPress(USER, encodeSwapAction(action, swap)));
const lastSent = () => toPlainText(bot.sent.at(-1)?.text ?? "");

async function testprice(price: string): Promise<void> {
  await handleMessage(deps, textMessage(USER, `/testprice ${price}`));
  assert.match(lastSent(), /LINK moved from .* to /, lastSent());
}

async function propose(plan: SwapPlan): Promise<Swap> {
  return insertSwapProposal(db, USER, plan, swapPlanHash(plan, USER));
}

async function pool() {
  const state = await readTestPool(client);
  assert.ok(state);
  return state;
}

before(async () => {
  client = createPublicClient({ chain: sepolia, cacheTime: 0, pollingInterval: 200, transport: http(FORK_URL) });
  restoreChain = await snapshot(client);
  testDb = await testDatabase("forks");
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
  await createUser(db, USER, { id: "s-user", address: USER_KEY.address });
  await currentWorker(db, WORKER);
  for (const who of [OPERATOR, USER_KEY, WORKER_KEY]) await setEthBalance(client, who.address, 10n ** 18n);
  await setTokenBalance(client, "LINK", USER_KEY.address, 2n * LINK);
  await setTokenBalance(client, "USDC", USER_KEY.address, 50n * USDC);
  await setTokenBalance(client, "LINK", OPERATOR.address, 500n * LINK);
  await setTokenBalance(client, "USDC", OPERATOR.address, 10_000n * USDC);

  // Deep enough that a 0.5 LINK swap moves the price about 1% (the chain is restored after this file).
  await seedTestPool(client, FORK_URL, OPERATOR, { usdcRaw: 1_500n * USDC, linkRaw: 100n * LINK });
  await testprice("15.5");
});

after(async () => {
  await restoreChain();
  await testDb.drop();
});

test("market swap: QuoterV2 prices it, the Approve tap runs it, the user gets at least the minimum", async () => {
  const state = await pool();
  const quote = await quoteExactInput(client, TOKENS.USDC, 5n * USDC, state.blockNumber);
  const plan = planMarketSwap({ tokenIn: "USDC", amount: "5", slippageBps: 100 }, state, quote);
  assert.ok(plan.priceImpactBps !== null && plan.priceImpactBps < 1_000);
  const swap = await propose(plan);
  const [usdcBefore, linkBefore] = [await balanceOf(TOKENS.USDC.address), await balanceOf(TOKENS.LINK.address)];

  await press("approve", swap);
  assert.match(lastSent(), new RegExp(`Swap #${swap.id} done\\n\\nSold: 5 USDC\\nGot: [\\d.]+ LINK`), lastSent());
  const done = await getSwap(db, swap.id);
  assert.equal(done?.status, "done");
  assert.ok(done.amountOutRaw !== null && done.amountOutRaw >= plan.minOutRaw);
  assert.equal(usdcBefore - (await balanceOf(TOKENS.USDC.address)), 5n * USDC);
  assert.equal((await balanceOf(TOKENS.LINK.address)) - linkBefore, done.amountOutRaw, "recorded = received");

  await press("approve", swap);
  assert.match(lastSent(), /already done/, "a second tap does nothing");
});

test("stop-loss: armed on Approve, untouched above the trigger, runs by itself once LINK falls to it", async () => {
  const plan = planStopLoss(
    { tokenIn: "LINK", amount: "0.5", triggerPrice: "15", slippageBps: DEFAULT_STOP_SLIPPAGE_BPS, hours: 24 },
    await pool(),
  );
  const stop = await propose(plan);
  await press("approve", stop);
  assert.equal((await getSwap(db, stop.id))?.status, "armed");
  assert.match((await outbox()).at(-1) ?? "", new RegExp(`Stop-loss #${stop.id} is armed`));

  assert.deepEqual(await stopTick(deps), { checked: 1, triggered: 0, expired: 0 });
  const linkBefore = await balanceOf(TOKENS.LINK.address);
  await testprice("14.9");
  assert.deepEqual(await stopTick(deps), { checked: 1, triggered: 1, expired: 0 });

  const done = await getSwap(db, stop.id);
  assert.equal(done?.status, "done");
  assert.ok(done.amountOutRaw !== null && done.amountOutRaw >= plan.minOutRaw, "never below the card's minimum");
  assert.equal(linkBefore - (await balanceOf(TOKENS.LINK.address)), LINK / 2n);
  const [triggered, receipt] = (await outbox()).slice(-2);
  assert.match(triggered ?? "", /triggered\n\nPrice now: 14\.9 USDC per LINK/);
  assert.match(receipt ?? "", new RegExp(`Stop-loss #${stop.id} done\\n\\nSold: 0.5 LINK\\nGot: [\\d.]+ USDC`));
  assert.deepEqual(await stopTick(deps), { checked: 0, triggered: 0, expired: 0 }, "it runs once");

  // The agent follows up on the receipt, in the user's chat, with a number it can back.
  const notes = (await takeFollowUps(db)).get(USER) ?? [];
  assert.equal(notes.length, 1);
  assert.match(notes[0] ?? "", new RegExp(`Stop-loss #${stop.id} done`));
  const model = scriptedModel([
    callTool("get_pool", {}),
    answer("Your 0.5 LINK is sold. If LINK recovers, I can set a buy order for you."),
  ]);
  await followUp(bot.withModel(model), USER, notes);
  assert.match(model.seen[0]?.messages.at(-1)?.content ?? "", /written by Perch, not by the user/);
  assert.equal(lastSent(), "Your 0.5 LINK is sold. If LINK recovers, I can set a buy order for you.");
});

test("a revoked stop never runs, even when the price passes its trigger", async () => {
  await testprice("15.5");
  const stop = await propose(
    planStopLoss(
      { tokenIn: "LINK", amount: "0.25", triggerPrice: "15", slippageBps: DEFAULT_STOP_SLIPPAGE_BPS, hours: 24 },
      await pool(),
    ),
  );
  await press("approve", stop);
  await press("revoke", stop);
  assert.match(lastSent(), /revoked\nNothing will be sold/);
  const linkBefore = await balanceOf(TOKENS.LINK.address);
  await testprice("14.8");
  assert.deepEqual(await stopTick(deps), { checked: 0, triggered: 0, expired: 0 });
  assert.equal((await getSwap(db, stop.id))?.status, "revoked");
  assert.equal(await balanceOf(TOKENS.LINK.address), linkBefore);
  await press("revoke", stop);
  assert.match(lastSent(), /not armed any more/);
});

test("a stop the price gaps past is refused before signing: nothing sold, the stop is off, no retry", async () => {
  await testprice("15.5");
  const stop = await propose(
    planStopLoss({ tokenIn: "LINK", amount: "0.5", triggerPrice: "15", slippageBps: 50, hours: 24 }, await pool()),
  );
  await press("approve", stop);
  const linkBefore = await balanceOf(TOKENS.LINK.address);
  await testprice("14");
  assert.deepEqual(await stopTick(deps), { checked: 1, triggered: 1, expired: 0 });
  const failed = await getSwap(db, stop.id);
  assert.equal(failed?.status, "failed");
  assert.match((await outbox()).at(-1) ?? "", /can't give at least .* nothing was sent .* This stop-loss is off/);
  assert.equal(await balanceOf(TOKENS.LINK.address), linkBefore);
  assert.deepEqual(await stopTick(deps), { checked: 0, triggered: 0, expired: 0 });
});

test("a swap the pool cannot fill at the minimum is refused, and the tokens stay in the wallet", async () => {
  const state = await pool();
  const quote = await quoteExactInput(client, TOKENS.LINK, LINK / 4n, state.blockNumber);
  const plan = planMarketSwap({ tokenIn: "LINK", amount: "0.25", slippageBps: 100 }, state, quote);
  // A minimum no pool can meet (as if the price had crashed after the quote).
  const swap = await propose({ ...plan, minOutRaw: plan.quotedOutRaw * 2n });
  const linkBefore = await balanceOf(TOKENS.LINK.address);
  await press("approve", swap);
  assert.match(lastSent(), /did not run\n\nThe pool can't give at least .* your LINK stayed in your wallet/);
  assert.equal((await getSwap(db, swap.id))?.status, "failed");
  assert.equal(await balanceOf(TOKENS.LINK.address), linkBefore);
});

test("insights from real state: the pool's Swap logs and the user's history", async () => {
  const services = liveAgentServices(db, client);
  const state = await pool();
  const trades = await services.poolSwaps(state.address, state.blockNumber - 1_000n, state.blockNumber);
  // This file's own swaps: the market swap, the stop that ran, and every /testprice move.
  assert.ok(trades.length >= 6, String(trades.length));
  assert.equal(trades.at(-1)?.sqrtPriceX96, state.sqrtPriceX96, "the last trade set the current price");
  const market = marketSummary(state, trades);
  assert.equal(market.low, "14", "the gap test pushed it to 14");

  const history = await services.history(USER, 10);
  const done = history.swaps.filter(({ swap }) => swap.status === "done");
  assert.equal(done.length, 2, "the market swap and the stop-loss");
  for (const { swap, averagePrice } of done) assert.ok(averagePrice && swap.amountOutRaw, String(swap.id));
  assert.deepEqual(
    history.swaps.map(({ swap }) => swap.status),
    ["failed", "failed", "revoked", "done", "done"],
    "newest first",
  );
});
