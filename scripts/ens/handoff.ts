// Moves order management to a worker: lease, ENS endpoint permissions and record, position operators.
//   pnpm handoff primary          dry run: reads chain and database, prints what would be signed
//   pnpm handoff primary --send   first time: makes primary current (also sets agent-context if empty)
//   pnpm handoff backup --send    hands over from whoever is current to backup, then verifies every claim
// Signs through Turnkey: perch-admin (ENS roles), the target worker (its own endpoint record), and
// each order owner's wallet (operator approval). Never with a root key.

import { publicClient, txUrl } from "@perch/chain";
import { createLogger } from "@perch/common";
import { ensConfig, turnkeyConfig, WORKER_NAME_PATTERN } from "@perch/config";
import { connect } from "@perch/db";
import {
  AGENT_CONTEXT_TEXT,
  canWriteEndpoint,
  CONTEXT_KEY,
  publishContext,
  resolveEndpoint,
  resolveText,
} from "@perch/ens";
import { ordersWithStatus } from "@perch/services/orders";
import { currentLease, getWorker, handoff, workersExcept } from "@perch/services/workers";
import { turnkeyWallets } from "@perch/turnkey";

import { argv, dryRunExit, isSend, usage } from "../lib/cli.ts";

const target = argv[0];
if (!target || !WORKER_NAME_PATTERN.test(target)) usage("pnpm handoff <worker-name> [--send]");
const config = ensConfig();
const turnkey = turnkeyWallets(turnkeyConfig());
await turnkey.assertNotRoot();
const db = connect();
const client = publicClient();
const logger = createLogger("handoff");
const ens = { name: config.name, resolver: config.resolver };
try {
  if (!isSend()) {
    await printPlan(target);
    dryRunExit();
  }
  const checks = await handoff({ db, client, wallets: turnkey.provider, logger }, ens, config.admin, target);
  if (!(await resolveText(client, config.name, CONTEXT_KEY))) {
    const admin = await turnkey.provider.account(config.admin);
    const result = await publishContext({ db, client, logger }, admin, ens, AGENT_CONTEXT_TEXT, "ens:context:v1");
    console.log(`agent-context set: ${result.status} ${txUrl(result.hash)}`);
  }
  const failed = checks.filter((check) => !check.ok);
  console.log(
    failed.length
      ? `\n${failed.length} check(s) FAILED`
      : `\nhandoff to ${target} complete: all ${checks.length} checks passed`,
  );
  process.exitCode = failed.length ? 1 : 0;
} finally {
  await db.destroy();
}

/** What a handoff would sign right now, from chain and database reads only (the same tests handoff uses). */
async function printPlan(name: string): Promise<void> {
  const to = await getWorker(db, name);
  if (!to) usage(`worker ${name} has never registered (start it first)`);
  const lease = await currentLease(db);
  console.log(`worker ${to.name}: ${to.address} at ${to.url}`);
  console.log(`lease: ${lease ? `${lease.holder} (epoch ${lease.epoch})` : "none"} -> ${to.name} (database only)`);
  const steps: string[] = [];
  for (const other of await workersExcept(db, to.name)) {
    if (await canWriteEndpoint(client, ens, other.address))
      steps.push(`perch-admin revokes ${other.name}'s endpoint right`);
  }
  if (!(await canWriteEndpoint(client, ens, to.address)))
    steps.push(`perch-admin grants ${to.name} the endpoint right`);
  const endpoint = await resolveEndpoint(client, config.name);
  if (endpoint !== to.url) steps.push(`${to.name} publishes its URL (now: ${endpoint ?? "unset"})`);
  const live = (await ordersWithStatus(db, ["open", "closing"])).filter((order) => order.tokenId !== null);
  if (live.length) steps.push(`up to ${live.length} position operator approval(s), signed by each owner's wallet`);
  if (!(await resolveText(client, config.name, CONTEXT_KEY))) steps.push("perch-admin sets agent-context (empty now)");
  console.log(steps.length ? `would sign:\n${steps.map((step) => `  - ${step}`).join("\n")}` : "nothing to sign");
}
