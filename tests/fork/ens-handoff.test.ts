// Milestone 4 on a local anvil fork of Sepolia, against the real ENSv2 contracts:
// owner setup (impersonating perch.eth's real owner), the primary worker made current, an order
// placed with primary as operator, handoff to backup, then: ENS resolves backup, primary's endpoint
// write and close are refused on chain, primary's process is fenced off, and backup closes the
// order to the user's wallet. Then automatic failover: primary goes silent and stops answering,
// and backup takes over by itself, with an open order.
// Stand-ins: anvil's public test keys instead of Turnkey wallets. Run via pnpm test:fork.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { sql } from "kysely";
import { type Address, createPublicClient, createWalletClient, getAddress, http, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

import { silentLogger } from "@perch/common";
import { erc20Abi, positionManagerAbi, resolverAbi } from "@perch/contracts";
import type { Db } from "@perch/db";
import {
  canWriteEndpoint,
  CONTEXT_KEY,
  ENDPOINT_KEY,
  ownerSetupTxs,
  publishContext,
  registryState,
  resolveEndpoint,
  ROLE,
} from "@perch/ens";
import {
  claimApproval,
  closeOrder,
  getOrder,
  insertProposal,
  orderActionId,
  type OrderDeps,
  placeOrder,
  planHash,
  planOrder,
  usdcPerLinkToRatio,
  watchTick,
} from "@perch/services/orders";
import { currentLease, failoverTick, handoff, registerWorker, type Worker } from "@perch/services/workers";
import { readTestPool, sqrtPriceX96OfRatio, TEST_POOL, TOKENS, UNISWAP } from "@perch/uniswap";

import { impersonate, setEthBalance, setTokenBalance } from "../helpers/anvil.ts";
import { createUser } from "../helpers/bot.ts";
import { rows, type TestDatabase, testDatabase } from "../helpers/database.ts";
import { memoryLogger } from "../helpers/logger.ts";
import { testKeyWallets } from "../helpers/wallets.ts";

const FORK_URL = process.env.FORK_URL;
if (!FORK_URL) throw new Error("FORK_URL not set: run pnpm test:fork");

const NAME = "perch.eth";
const OWNER = getAddress("0x1312C557377a4b880228CC4d6aBe25576Ae07f67"); // real owner, impersonated on the fork
const ADMIN = privateKeyToAccount("0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e"); // anvil #6
const PRIMARY = privateKeyToAccount("0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356"); // anvil #7
const BACKUP = privateKeyToAccount("0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97"); // anvil #8
const USER_KEY = privateKeyToAccount("0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6"); // anvil #9
const POOL_OP = privateKeyToAccount("0x47c99abed3324a2707c28affff1267e45918ec8c3f20b8aa892e8b065d2942dd"); // anvil #15
const PRE_EVENT_B = getAddress("0x630ABB303200e692FEcf02C078636B66c30A38F2");
const USER = 4242n;
const primary: Worker = { name: "primary", address: PRIMARY.address, url: "http://127.0.0.1:4101" };
const backup: Worker = { name: "backup", address: BACKUP.address, url: "http://127.0.0.1:4102" };

let testDb: TestDatabase;
let db: Db;
let client: PublicClient;
let resolver: Address;
const logger = memoryLogger();
const wallets = testKeyWallets([ADMIN, PRIMARY, BACKUP, USER_KEY]);
const execAs = (worker: Worker): OrderDeps => ({
  db,
  client,
  wallets,
  worker,
  logger: logger.child({ worker: worker.name }),
});
const ensDeps = () => ({ db, client, wallets, logger });

before(async () => {
  client = createPublicClient({ chain: sepolia, cacheTime: 0, pollingInterval: 200, transport: http(FORK_URL) });
  testDb = await testDatabase("forke");
  db = testDb.db;
  await createUser(db, USER, { id: "w", address: USER_KEY.address });
  await registerWorker(db, primary);
  await registerWorker(db, backup);

  // Pool at 15 USDC per LINK (created on the fork if absent); the user gets 1 LINK.
  // anvil funds only dev keys #0-#9; #15 needs gas.
  await setEthBalance(client, POOL_OP.address, 10n ** 18n);
  const op = createWalletClient({ account: POOL_OP, chain: sepolia, transport: http(FORK_URL) });
  if (!(await readTestPool(client))) {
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
  }
  await setTokenBalance(client, "LINK", USER_KEY.address, 10n ** 18n);
});

after(() => testDb.drop());

test("owner setup: perch.eth gets its own PermissionedResolver (MetaMask txs, owner impersonated)", async () => {
  const setup = await ownerSetupTxs(client, { name: NAME, owner: OWNER, admin: ADMIN.address });
  resolver = setup.resolver;
  await impersonate(client, OWNER);
  await setEthBalance(client, OWNER, 10n ** 18n);
  const ownerWallet = createWalletClient({ account: OWNER, chain: sepolia, transport: http(FORK_URL) });
  for (const t of setup.txs) {
    const hash = await ownerWallet.sendTransaction({ to: t.to, data: t.data, account: OWNER, chain: sepolia });
    assert.equal((await client.waitForTransactionReceipt({ hash })).status, "success", t.title);
  }
  const state = await registryState(client, NAME);
  assert.equal(state.owner, OWNER);
  assert.equal(getAddress(state.resolver), getAddress(resolver));
  // The pre-event smoke test's second worker had rights on the old shared resolver; it has none on the new one.
  assert.equal(await canWriteEndpoint(client, { name: NAME, resolver }, PRE_EVENT_B), false);
});

test("first handoff makes the primary worker current: lease, grant, primary publishes its own URL; context set by admin", async () => {
  const ens = { name: NAME, resolver };
  const checks = await handoff(ensDeps(), ens, ADMIN.address, "primary");
  assert.deepEqual(
    checks.filter((c) => !c.ok),
    [],
  );
  assert.equal(
    await resolveEndpoint(client, NAME),
    primary.url,
    "standard ENS resolution (Universal Resolver) sees primary",
  );
  await publishContext({ db, client }, ADMIN, ens, "Perch test context", "ens:context:test");
  assert.equal(await client.getEnsText({ name: NAME, key: CONTEXT_KEY }), "Perch test context");
});

let orderId: bigint;
let tokenId: bigint;

test("an order placed while primary is current makes primary the position's operator", async () => {
  const pool = await readTestPool(client);
  assert.ok(pool);
  const plan = planOrder({ sellToken: "LINK", amount: "0.25", targetPrice: "16", hours: 24 }, pool);
  const p = await insertProposal(db, USER, plan, planHash(plan, USER));
  const claim = await claimApproval(db, USER, p.id, p.planHash.slice(0, 16));
  assert.ok(claim.ok);
  const r = await placeOrder(execAs(primary), claim.order);
  assert.equal(r.status, "open");
  orderId = p.id;
  const placed = await getOrder(db, orderId);
  assert.ok(placed?.tokenId);
  tokenId = placed.tokenId;
  assert.equal(
    await client.readContract({
      address: UNISWAP.positionManager,
      abi: positionManagerAbi,
      functionName: "getApproved",
      args: [tokenId],
    }),
    PRIMARY.address,
  );
});

test("handoff primary -> backup: ENS points to backup, primary's endpoint write and primary's close are refused on chain", async () => {
  const checks = await handoff(ensDeps(), { name: NAME, resolver }, ADMIN.address, "backup");
  const failed = checks.filter((c) => !c.ok);
  assert.deepEqual(failed, [], logger.lines.join("\n"));
  const byWhat = (s: string) => checks.find((c) => c.what.includes(s));
  assert.match(byWhat(`${primary.name}'s endpoint write is refused`)?.detail ?? "", /EACUnauthorizedAccountRoles/);
  assert.match(byWhat(`${primary.name}'s close of position #${tokenId} is refused`)?.detail ?? "", /reverted/);
  assert.equal(await resolveEndpoint(client, NAME), backup.url);
  assert.equal(
    await client.readContract({
      address: UNISWAP.positionManager,
      abi: positionManagerAbi,
      functionName: "getApproved",
      args: [tokenId],
    }),
    BACKUP.address,
  );
  assert.equal(await canWriteEndpoint(client, { name: NAME, resolver }, PRIMARY.address), false);
  assert.equal(
    await client.readContract({
      address: resolver,
      abi: resolverAbi,
      functionName: "hasRoles",
      args: [0n, ROLE.SET_TEXT, ADMIN.address],
    }),
    true,
  );
});

test("primary's process is fenced: it neither watches nor closes once the lease moved", async () => {
  assert.deepEqual(await watchTick(execAs(primary)), { checked: 0, closed: 0, notified: 0 });
  assert.equal(await closeOrder(execAs(primary), orderId, "user"), "skipped");
  assert.equal((await getOrder(db, orderId))?.status, "open");
});

test("backup closes the order as operator, collecting to the user's wallet", async () => {
  const before = await client.readContract({
    address: TOKENS.LINK.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [USER_KEY.address],
  });
  assert.equal(await closeOrder(execAs(backup), orderId, "user"), "closed");
  const o = await getOrder(db, orderId);
  assert.equal(o?.status, "closed");
  const afterBal = await client.readContract({
    address: TOKENS.LINK.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [USER_KEY.address],
  });
  assert.equal(afterBal - before, o.received1Raw, "the LINK went back to the user, not to the backup worker");
  const [collect] = await rows(
    db,
    sql<{
      from_address: string;
    }>`select from_address from transactions where action_id = ${orderActionId.collect(orderId)}`,
  );
  assert.equal(getAddress(collect?.from_address ?? ""), BACKUP.address, "signed by the backup worker");
});

test("handing back to primary and re-running a handoff are idempotent", async () => {
  const first = await handoff(
    { ...ensDeps(), logger: silentLogger },
    { name: NAME, resolver },
    ADMIN.address,
    "primary",
  );
  assert.deepEqual(
    first.filter((c) => !c.ok),
    [],
  );
  const txsBefore = (await rows(db, sql<{ n: number }>`select count(*)::int as n from transactions`))[0]?.n;
  const again = await handoff(
    { ...ensDeps(), logger: silentLogger },
    { name: NAME, resolver },
    ADMIN.address,
    "primary",
  );
  assert.deepEqual(
    again.filter((c) => !c.ok),
    [],
  );
  assert.equal(
    (await rows(db, sql`select count(*)::int as n from transactions`))[0]?.n,
    txsBefore,
    "nothing new signed",
  );
  assert.equal(await client.getEnsText({ name: NAME, key: ENDPOINT_KEY }), primary.url);
});

const silence = (worker: Worker) =>
  rows(db, sql`update leases set heartbeat_at = now() - interval '5 minutes' where holder = ${worker.name}`);

test("failover: backup leaves a live primary alone, and a silent one that still answers /health", async () => {
  const ens = { name: NAME, resolver };
  const probed: string[] = [];
  const answering = (url: string) => {
    probed.push(url);
    return Promise.resolve(true);
  };
  const deps = { ...ensDeps(), logger: silentLogger, isAnswering: answering };
  assert.deepEqual(await failoverTick(deps, ens, ADMIN.address, backup), { action: "none", why: "holder alive" });
  await silence(primary);
  assert.deepEqual(await failoverTick(deps, ens, ADMIN.address, backup), { action: "none", why: "holder answering" });
  assert.deepEqual(probed, [primary.url]);
  assert.equal((await currentLease(db))?.holder, "primary");
});

test("failover: primary silent and not answering; backup takes over by itself and closes its order", async () => {
  const pool = await readTestPool(client);
  assert.ok(pool);
  const plan = planOrder({ sellToken: "LINK", amount: "0.25", targetPrice: "16", hours: 24 }, pool);
  const p = await insertProposal(db, USER, plan, planHash(plan, USER));
  const claim = await claimApproval(db, USER, p.id, p.planHash.slice(0, 16));
  assert.ok(claim.ok);
  assert.equal((await placeOrder(execAs(primary), claim.order)).status, "open");

  await silence(primary);
  const deps = { ...ensDeps(), isAnswering: () => Promise.resolve(false) };
  const outcome = await failoverTick(deps, { name: NAME, resolver }, ADMIN.address, backup);
  assert.ok(outcome.action === "took_over", outcome.action);
  assert.deepEqual(
    outcome.checks.filter((c) => !c.ok),
    [],
    logger.lines.join("\n"),
  );
  assert.equal(await resolveEndpoint(client, NAME), backup.url);
  assert.equal((await currentLease(db))?.holder, "backup");
  assert.deepEqual(await failoverTick(deps, { name: NAME, resolver }, ADMIN.address, backup), {
    action: "none",
    why: "current",
  });

  // primary is fenced off; backup, now the position's operator, closes it to the user's wallet.
  assert.equal(await closeOrder(execAs(primary), p.id, "user"), "skipped");
  assert.equal(await closeOrder(execAs(backup), p.id, "user"), "closed");
});
