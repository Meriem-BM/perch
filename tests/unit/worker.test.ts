// What the worker enforces: gateway signatures, config guards, abuse limits, and the guidance it gives.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ContractFunctionRevertedError } from "viem";

import { retryRevert } from "@perch/chain";
import { ConfigError, silentLogger } from "@perch/common";
import { chainConfig, channelsConfig, miniappConfig, turnkeyConfig } from "@perch/config";
import { rangePrices, usdcPerLinkToRatio } from "@perch/services/orders";
import { withinMoveLimit } from "@perch/services/price-mover";
import { HANDOFF_STEP_RETRIES, handoffStep, signRequest, verifyRequest } from "@perch/services/workers";
import { getTickAtSqrtRatio, sqrtPriceX96OfRatio } from "@perch/uniswap";
import { fillHint, firstOrderText, firstTarget, statusText } from "@perch/worker/bot";
import { rateLimit } from "@perch/worker/limits";

describe("gateway signatures", () => {
  test("gateway signatures: valid passes; tampered, stale, wrong secret, malformed fail", () => {
    const body = '{"update_id":1}';
    const now = 1_800_000_000_000;
    const { timestamp, signature } = signRequest("secret", body, now);
    assert.equal(verifyRequest("secret", body, timestamp, signature, now + 1000), true);
    assert.equal(verifyRequest("secret", `${body} `, timestamp, signature, now), false);
    assert.equal(verifyRequest("other", body, timestamp, signature, now), false);
    assert.equal(verifyRequest("secret", body, timestamp, signature, now + 61_000), false);
    assert.equal(verifyRequest("secret", body, undefined, signature, now), false);
    assert.equal(verifyRequest("secret", body, timestamp, "zz", now), false);
  });
});

describe("handoff steps", () => {
  const mined = (status: "success" | "reverted") => ({ hash: `0x${"1".repeat(64)}` as const, status, blockNumber: 1n });

  test("a step reverted on chain is tried again under a new action ID, a bounded number of times", async () => {
    const ids: string[] = [];
    const flaky = await handoffStep(silentLogger, "handoff:2:grant:backup", (id) => {
      ids.push(id);
      return Promise.resolve(mined(ids.length === 1 ? "reverted" : "success"));
    });
    assert.equal(flaky.status, "success");
    assert.deepEqual(ids, ["handoff:2:grant:backup", "handoff:2:grant:backup:retry1"]);
    let sends = 0;
    const stuck = await handoffStep(silentLogger, "a", () => (sends++, Promise.resolve(mined("reverted"))));
    assert.equal(stuck.status, "reverted");
    assert.equal(sends, 1 + HANDOFF_STEP_RETRIES);
  });
});

describe("RPC lag", () => {
  const revert = () => new ContractFunctionRevertedError({ abi: [], functionName: "ownerOf" });

  test("a revert is tried again (the node may lag); other errors and persistent reverts are thrown", async () => {
    let calls = 0;
    assert.equal(await retryRevert(() => (++calls < 3 ? Promise.reject(revert()) : Promise.resolve("ok")), 2, 0), "ok");
    calls = 0;
    await assert.rejects(retryRevert(() => (calls++, Promise.reject(revert())), 2, 0));
    assert.equal(calls, 3);
    calls = 0;
    await assert.rejects(retryRevert(() => (calls++, Promise.reject(new Error("network"))), 2, 0));
    assert.equal(calls, 1, "not a revert: no retry");
  });
});

describe("config", () => {
  test("secrets and URLs are validated", () => {
    assert.throws(() => channelsConfig({}), /no chat channel is configured/);
    assert.throws(() => channelsConfig({ TELEGRAM_BOT_TOKEN: "abc" }), ConfigError);
    assert.equal(channelsConfig({ TELEGRAM_BOT_TOKEN: `123456:${"A".repeat(35)}` }).telegram?.token.length, 42);
    assert.throws(() => turnkeyConfig({}), ConfigError);
    assert.throws(() => chainConfig({ SEPOLIA_RPC_URL: "http://example.com" }), ConfigError);
    assert.equal(chainConfig({ SEPOLIA_RPC_URL: "http://127.0.0.1:8545" }).rpcUrl, "http://127.0.0.1:8545");
  });

  test("mini app: off without a URL, https only, always a folder URL, and needs the bot token", () => {
    const token = `123456:${"A".repeat(35)}`;
    assert.equal(miniappConfig({}), null);
    assert.equal(miniappConfig({ MINIAPP_URL: " " }), null);
    assert.deepEqual(miniappConfig({ MINIAPP_URL: "https://x.example/app", TELEGRAM_BOT_TOKEN: token }), {
      url: "https://x.example/app/",
      botToken: token,
    });
    assert.equal(
      miniappConfig({ MINIAPP_URL: "https://x.example/app/", TELEGRAM_BOT_TOKEN: token })?.url,
      "https://x.example/app/",
    );
    assert.throws(() => miniappConfig({ MINIAPP_URL: "http://x.example/app", TELEGRAM_BOT_TOKEN: token }), ConfigError);
    assert.throws(() => miniappConfig({ MINIAPP_URL: "https://x.example/app" }), ConfigError);
  });
});

describe("limits", () => {
  const at = (price: string) => sqrtPriceX96OfRatio(usdcPerLinkToRatio(price));

  test("rate limit: allows the limit, warns once, then recovers as the window slides", () => {
    let now = 0;
    const limit = rateLimit(3, 60_000, () => now);
    assert.deepEqual(
      [1, 2, 3].map(() => limit.take("1")),
      ["ok", "ok", "ok"],
    );
    assert.equal(limit.take("1"), "first");
    assert.equal(limit.take("1"), "limited");
    assert.equal(limit.take("2"), "ok");
    now = 60_001;
    assert.equal(limit.take("1"), "ok");
    assert.deepEqual(
      [1, 2].map(() => limit.take("1")),
      ["ok", "ok"],
    );
    assert.equal(limit.take("1"), "first");
  });

  test("test price moves: at most 20% either way", () => {
    assert.equal(withinMoveLimit(at("15"), at("17.9")), true);
    assert.equal(withinMoveLimit(at("15"), at("12.1")), true);
    assert.equal(withinMoveLimit(at("15"), at("16.6")), true);
    assert.equal(withinMoveLimit(at("15"), at("18.1")), false);
    assert.equal(withinMoveLimit(at("15"), at("11.9")), false);
    assert.equal(withinMoveLimit(at("15"), at("1500")), false);
  });
});

describe("guide and status", () => {
  /** A one-spacing range order whose LINK side ends at about 16 USDC. */
  const tick = Math.floor(getTickAtSqrtRatio(sqrtPriceX96OfRatio(usdcPerLinkToRatio("16"))) / 10) * 10;
  const sellLink = { sellToken: "LINK" as const, tickLower: tick - 10, tickUpper: tick };
  const moves = (text: string) => [...text.matchAll(/\/testprice (\d+\.\d+)/g)].map((m) => Number(m[1]));

  test("first order: a round target a little above the price, and step 3 only when /testprice is on", () => {
    assert.equal(firstTarget(14.69), "15.5");
    assert.equal(firstTarget(15.3), "16");
    assert.match(firstOrderText(14.69, true), /sell 0\.25 LINK if it reaches 15\.5/);
    assert.match(firstOrderText(14.69, true), /\/testprice/);
    assert.doesNotMatch(firstOrderText(14.69, false), /\/testprice/);
  });

  test("fill hint: two moves when the order is more than 20% away, each within the limit", () => {
    const [step, to] = moves(fillHint(sellLink, 12));
    assert.ok(step !== undefined && to !== undefined);
    assert.ok(step / 12 <= 1.2 && step > 12, `first move ${step}`);
    assert.ok(to / step <= 1.2 && to > Number(rangePrices(sellLink)[1]), `then ${to}`);
  });

  test("status: names the worker and says whether perch.eth points to it", () => {
    const worker = {
      name: "primary",
      address: "0x75B3C547317CaE3d7d99C2743347bF7074f3e371" as const,
      url: "https://p.example",
    };
    assert.match(
      statusText(worker, "perch.eth", "https://p.example"),
      /Served by primary[\s\S]*Found through perch\.eth/,
    );
    assert.match(statusText(worker, "perch.eth", "https://b.example"), /handoff under way/);
    assert.match(statusText(worker, "perch.eth", null), /handoff under way/);
    assert.match(statusText(worker, "perch.eth", undefined), /couldn't read perch\.eth/);
  });
});
