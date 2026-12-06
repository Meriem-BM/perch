// A Perch worker: the agent, executor, and watcher behind one public HTTPS URL. Only the worker
// holding the orders lease answers or signs; its URL is what perch.eth's agent-endpoint[a2a] names.

import { createModels, liveAgentServices, postgresConversation, postgresRunRecorder } from "@perch/agent";
import { publicClient } from "@perch/chain";
import { queueReply } from "@perch/channels";
import { createLogger } from "@perch/common";
import { loadConfig, onShutdown } from "@perch/common/bootstrap";
import { startJobs } from "@perch/common/jobs";
import {
  ensConfig,
  ensName,
  faucetConfig,
  marketConfig,
  miniappConfig,
  modelConfig,
  operatorAddress,
  turnkeyConfig,
  workerConfig,
} from "@perch/config";
import { connect } from "@perch/db";
import { registerWorker } from "@perch/services/workers";
import { turnkeyWallets } from "@perch/turnkey";

import { failoverJob, watcherJob } from "./background.ts";
import type { BotDeps } from "./bot/index.ts";
import { cooldown } from "./limits.ts";
import { workerServer } from "./server.ts";
import { userQueue } from "./user-queue.ts";

/** How often a FAILOVER=true worker checks on the current one. */
const FAILOVER_CHECK_MS = 15_000;

/** One user's /testprice moves are at least this far apart. */
const TEST_PRICE_COOLDOWN_MS = 2 * 60_000;

const config = loadConfig(() => {
  const worker = workerConfig();
  return {
    worker,
    miniapp: miniappConfig(),
    turnkey: turnkeyConfig(),
    model: modelConfig(),
    market: marketConfig(),
    faucet: faucetConfig(),
    operator: operatorAddress(),
    ensName: ensName(),
    // Failover signs the same handoff an operator would, so it needs perch.eth's resolver and admin.
    ens: worker.failover ? ensConfig() : null,
  };
});
const logger = createLogger("worker", { worker: config.worker.name });

const db = connect();
const client = publicClient();
const turnkey = turnkeyWallets(config.turnkey);
await db
  .selectFrom("workers")
  .select("name")
  .limit(1)
  .execute()
  .catch(() => {
    logger.error("database not ready: run `pnpm db:migrate`");
    process.exit(1);
  });
await turnkey.assertNotRoot();
if ((await client.getChainId()) !== config.market.chain.id) throw new Error(`RPC is not ${config.market.chain.name}`);
logger.info("market", { market: config.market.id });
await turnkey.provider.account(config.worker.address); // the worker's signer must exist in Turnkey
const worker = { name: config.worker.name, address: config.worker.address, url: config.worker.url };
await registerWorker(db, worker);

const deps: BotDeps = {
  db,
  client,
  wallets: turnkey.provider,
  worker,
  logger,
  faucet: config.faucet,
  operator: config.operator,
  testPriceCooldown: cooldown(TEST_PRICE_COOLDOWN_MS),
  ensName: config.ensName,
  agent: {
    models: createModels(config.model),
    services: liveAgentServices(db, client),
    conversation: postgresConversation(db),
    recorder: postgresRunRecorder(db),
  },
  // Workers never call a chat channel: replies go to the outbox, and gateways deliver them.
  reply: (to, message) => queueReply(db, to, message),
};

const queue = userQueue(logger);
const server = workerServer(deps, config.worker, queue, config.miniapp);
await server.listen({ port: config.worker.port, host: "0.0.0.0" });
logger.info("listening", { port: config.worker.port, url: worker.url, signer: worker.address });
const jobs = startJobs(
  [
    watcherJob(deps, queue, config.worker.watchIntervalMs),
    ...(config.ens ? [failoverJob(deps, config.ens, FAILOVER_CHECK_MS)] : []),
  ],
  logger,
);
if (config.ens) logger.info("failover on: takes over if the current worker goes silent");

onShutdown(logger, async () => {
  await server.close();
  await jobs.stop();
  await queue.drain();
  await db.destroy();
});
