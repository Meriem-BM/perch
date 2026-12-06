// Over HTTP: the worker's gateway endpoint, the mini app API and the landing page.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { PublicClient } from "viem";

import type { InboundEvent } from "@perch/channels";
import { EVENTS_PATH, SIGNATURE_HEADERS } from "@perch/common";
import { signRequest, type Worker } from "@perch/services/workers";
import { TEXT } from "@perch/worker/bot";
import { workerServer } from "@perch/worker/server";
import type { UserQueue } from "@perch/worker/user-queue";

import { currentWorker, testBot } from "../helpers/bot.ts";
import { type TestDatabase, testDatabase } from "../helpers/database.ts";
import { unusedModel } from "../helpers/scripted-model.ts";
import { testKeyWallets } from "../helpers/wallets.ts";

describe("worker server", () => {
  const SECRET = "test-gateway-secret-0123456789abcdef";
  const WORKER: Worker = {
    name: "w-test",
    address: "0x000000000000000000000000000000000000dEaD",
    url: "https://w.example",
  };
  const OTHER: Worker = {
    name: "w-other",
    address: "0x000000000000000000000000000000000000bEEF",
    url: "https://o.example",
  };

  let testDb: TestDatabase;
  const queued: bigint[] = [];
  const queue: UserQueue = {
    run: (userId) => {
      queued.push(userId);
    },
    drain: () => Promise.resolve(),
  };
  const server = (worker = WORKER) => {
    const bot = testBot({
      db: testDb.db,
      client: {} as PublicClient,
      wallets: testKeyWallets([]),
      worker,
      model: unusedModel,
    });
    return workerServer(bot.deps, { gatewaySecret: SECRET }, queue);
  };
  const event: InboundEvent = { kind: "message", channel: "telegram", address: "77", externalUserId: "77", text: "hi" };
  const post = (body: string, signature = signRequest(SECRET, body), worker = WORKER) =>
    server(worker).inject({
      method: "POST",
      url: EVENTS_PATH,
      headers: {
        "content-type": "application/json",
        [SIGNATURE_HEADERS.timestamp]: signature.timestamp,
        [SIGNATURE_HEADERS.signature]: signature.signature,
      },
      body,
    });

  before(async () => {
    testDb = await testDatabase("http");
    await currentWorker(testDb.db, WORKER);
  });
  after(() => testDb.drop());

  test("agent card, health and 404", async () => {
    const card = await server().inject({ method: "GET", url: "/.well-known/agent-card.json" });
    assert.equal(card.statusCode, 200);
    const health = await server().inject({ method: "GET", url: "/health" });
    assert.deepEqual(health.json(), { worker: WORKER.name, address: WORKER.address, current: true });
    assert.equal((await server().inject({ method: "GET", url: "/nope" })).statusCode, 404);
  });

  test("a signed event from the gateway is accepted and queued for its user", async () => {
    const response = await post(JSON.stringify(event));
    assert.equal(response.statusCode, 202);
    assert.equal(queued.length, 1);
  });

  test("refuses a bad signature, a bad event and a worker without the lease", async () => {
    const body = JSON.stringify(event);
    assert.equal((await post(body, signRequest("wrong-secret-0123456789abcdef0123", body))).statusCode, 401);
    assert.equal((await post(JSON.stringify({ kind: "message" }))).statusCode, 400);
    assert.equal((await post("{not json")).statusCode, 400);

    assert.equal((await post(body, signRequest(SECRET, body), OTHER)).statusCode, 503);
  });

  test("past 10 messages a minute, a user is told once to slow down and nothing more is queued", async () => {
    const app = server();
    const flood: InboundEvent = { ...event, address: "88", externalUserId: "88" };
    const body = JSON.stringify(flood);
    const send = () => {
      const signature = signRequest(SECRET, body);
      return app.inject({
        method: "POST",
        url: EVENTS_PATH,
        headers: {
          "content-type": "application/json",
          [SIGNATURE_HEADERS.timestamp]: signature.timestamp,
          [SIGNATURE_HEADERS.signature]: signature.signature,
        },
        body,
      });
    };
    const before = queued.length;
    for (let i = 0; i < 12; i++) assert.equal((await send()).statusCode, 202);
    assert.equal(queued.length - before, 10);
    const warnings = await testDb.db
      .selectFrom("outbox")
      .select("text")
      .where("address", "=", "88")
      .where("text", "=", TEXT.slowDown)
      .execute();
    assert.equal(warnings.length, 1);
  });
});

describe("mini app and landing", () => {
  const BOT_TOKEN = `123456:${"A".repeat(35)}`;
  const TELEGRAM_ID = 4242;
  let testDb: TestDatabase;
  const queue: UserQueue = { run: () => undefined, drain: () => Promise.resolve() };

  /** Launch data as Telegram builds it: sorted key=value lines, HMAC'd with a key derived from the token. */
  function launchData(userId: number, token = BOT_TOKEN, authDate = new Date()): string {
    const fields: Record<string, string> = {
      auth_date: String(Math.floor(authDate.getTime() / 1000)),
      query_id: "AAH",
      user: JSON.stringify({ id: userId, first_name: "Test" }),
    };
    const checkString = Object.keys(fields)
      .sort()
      .map((key) => `${key}=${fields[key] ?? ""}`)
      .join("\n");
    const secret = createHmac("sha256", "WebAppData").update(token).digest();
    const hash = createHmac("sha256", secret).update(checkString).digest("hex");
    return new URLSearchParams({ ...fields, hash }).toString();
  }

  const server = () =>
    workerServer(
      testBot({
        db: testDb.db,
        client: {} as PublicClient,
        wallets: testKeyWallets([]),
        worker: { name: "w-test", address: "0x000000000000000000000000000000000000dEaD", url: "https://w.example" },
        model: unusedModel,
      }).deps,
      { gatewaySecret: "test-gateway-secret-0123456789abcdef" },
      queue,
      { url: "https://perch.example/app/", botToken: BOT_TOKEN },
    );

  const me = (authorization?: string) =>
    server().inject({ method: "GET", url: "/api/miniapp/me", headers: authorization ? { authorization } : {} });

  before(async () => {
    testDb = await testDatabase("miniapp");
    const user = await testDb.db.insertInto("users").defaultValues().returning("id").executeTakeFirstOrThrow();
    await testDb.db
      .insertInto("user_identities")
      .values({ channel: "telegram", external_id: String(TELEGRAM_ID), user_id: user.id, reply_address: "4242" })
      .execute();
  });
  after(() => testDb.drop());

  test("a Perch user with valid launch data gets their own (empty) dashboard", async () => {
    const response = await me(`tma ${launchData(TELEGRAM_ID)}`);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), {
      wallet: null,
      position: null,
      stop: null,
      history: [],
      feesEarned: { usdc: "0", link: "0" },
    });
  });

  test("no launch data, a forged signature, stale data, or a stranger: 401", async () => {
    assert.equal((await me()).statusCode, 401);
    assert.equal((await me(`tma ${launchData(TELEGRAM_ID, `999999:${"B".repeat(35)}`)}`)).statusCode, 401, "wrong bot");
    const tampered = launchData(TELEGRAM_ID).replace(String(TELEGRAM_ID), "4243");
    assert.equal((await me(`tma ${tampered}`)).statusCode, 401, "user changed after signing");
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    assert.equal((await me(`tma ${launchData(TELEGRAM_ID, BOT_TOKEN, old)}`)).statusCode, 401, "older than a day");
    assert.equal((await me(`tma ${launchData(777)}`)).statusCode, 401, "never talked to Perch");
    assert.equal((await me(`Bearer ${launchData(TELEGRAM_ID)}`)).statusCode, 401, "wrong scheme");
  });

  test("the landing page is served at the root, next to the mini app and its API", async () => {
    const app = server();
    const page = await app.inject({ method: "GET", url: "/" });
    assert.equal(page.statusCode, 200);
    assert.match(page.headers["content-type"] ?? "", /text\/html/);
    assert.match(page.body, /Try the Telegram demo/);
    const stylesheet = /href="(\/_astro\/[^"]+\.css)"/.exec(page.body)?.[1];
    assert.ok(stylesheet, "the page links its built stylesheet");
    assert.equal((await app.inject({ method: "GET", url: stylesheet })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: "/assets/perch-mark.svg" })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: "/api/miniapp/market" })).statusCode, 401, "API untouched");
    assert.equal((await app.inject({ method: "GET", url: "/nothing-here" })).statusCode, 404, "no catch-all");
  });
});
