// On a local anvil chain: every transaction is sent exactly once, even across crashes and concurrency.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { sql } from "kysely";
import { createPublicClient, getAddress, http, keccak256, parseEther, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { sendOnce } from "@perch/chain";
import type { Db } from "@perch/db";

import { rows, type TestDatabase, testDatabase } from "../helpers/database.ts";

const ANVIL_URL = process.env.ANVIL_URL;
if (!ANVIL_URL) throw new Error("ANVIL_URL not set: run pnpm test:integration");

// Anvil's public dev key #2 (test only; never funded anywhere real).
const DEV_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
let client: PublicClient;
let testDb: TestDatabase;
let db: Db;

before(async () => {
  testDb = await testDatabase("it");
  db = testDb.db;
  client = createPublicClient({ chain: foundry, cacheTime: 0, pollingInterval: 100, transport: http(ANVIL_URL) });
});

after(() => testDb.drop());

test("sendOnce: sends once, and a replay returns the recorded result without a new tx", async () => {
  const account = privateKeyToAccount(DEV_KEY);
  const to = getAddress("0x000000000000000000000000000000000000bEEF");
  const r1 = await sendOnce({ db, client }, "test:send:1", account, { to, value: parseEther("0.001") });
  assert.equal(r1.status, "success");
  const nonce = await client.getTransactionCount({ address: account.address });
  const r2 = await sendOnce({ db, client }, "test:send:1", account, { to, value: parseEther("0.001") });
  assert.deepEqual(r2, r1);
  assert.equal(await client.getTransactionCount({ address: account.address }), nonce);
});

test("sendOnce: crash after signing but before broadcast rebroadcasts the same bytes", async () => {
  const account = privateKeyToAccount(DEV_KEY);
  const to = getAddress("0x000000000000000000000000000000000000bEEF");
  // Simulate the crash: sign and record, but never broadcast.
  const prepared = await client.prepareTransactionRequest({ account, chain: foundry, to, value: 1n });
  const raw = await account.signTransaction(prepared as Parameters<typeof account.signTransaction>[0]);
  const hash = keccak256(raw);
  await rows(
    db,
    sql`insert into transactions (action_id, from_address, hash, raw_tx, status) values ('test:crash', ${account.address}, ${hash}, ${raw}, 'signed')`,
  );
  const r = await sendOnce({ db, client }, "test:crash", account, { to, value: 999n });
  assert.equal(r.hash, hash, "must finish the recorded tx, not sign a new one");
  assert.equal(r.status, "success");
  const tx = await client.getTransaction({ hash });
  assert.equal(tx.value, 1n);
});

test("sendOnce: concurrent sends from one account get distinct nonces", async () => {
  const account = privateKeyToAccount(DEV_KEY);
  const to = getAddress("0x000000000000000000000000000000000000bEEF");
  const rs = await Promise.all(
    [1, 2, 3].map((i) => sendOnce({ db, client }, `test:par:${i}`, account, { to, value: BigInt(i) })),
  );
  assert.ok(rs.every((r) => r.status === "success"));
  assert.equal(new Set(rs.map((r) => r.hash)).size, 3);
});
