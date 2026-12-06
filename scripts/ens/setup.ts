// One-time owner setup for perch.eth, signed in the owner's MetaMask (Perch never sees that key).
//   pnpm ens:setup            checks ownership, simulates both transactions from the owner, prints them
//   pnpm ens:setup --serve    also serves http://127.0.0.1:5199 where MetaMask signs them
// Tx 1 deploys perch.eth's own PermissionedResolver; tx 2 points perch.eth at it.

import { createServer } from "node:http";

import { publicClient } from "@perch/chain";
import { errorMessage } from "@perch/common";
import { ensSetupConfig } from "@perch/config";
import { ENS_CONTRACTS } from "@perch/contracts";
import { ownerSetupTxs, registryState } from "@perch/ens";

import { hasFlag } from "../lib/cli.ts";
import { signingPage } from "./signing-page.ts";

const SIGNING_PORT = 5199;
const config = ensSetupConfig();
const client = publicClient();

const state = await registryState(client, config.name);
console.log(`${config.name}: owner ${state.owner}, resolver ${state.resolver}`);
if (state.owner.toLowerCase() !== config.owner.toLowerCase())
  throw new Error(`${config.name} is owned by ${state.owner}, not ${config.owner}`);

const { resolver, txs } = await ownerSetupTxs(client, config);
const deployed = ((await client.getCode({ address: resolver })) ?? "0x").length > 2;
console.log(
  `new resolver (deterministic address): ${resolver} ${deployed ? "(already deployed)" : "(not deployed yet)"}`,
);
if (state.resolver.toLowerCase() === resolver.toLowerCase()) {
  console.log(`done: ${config.name} already uses its own resolver. Put ENS_RESOLVER=${resolver} in .env.`);
  process.exit(0);
}

// Simulate from the owner before asking for any signature.
const pending = deployed ? txs.slice(1) : [...txs];
for (const tx of pending) {
  try {
    await client.call({ account: config.owner, to: tx.to, data: tx.data });
    console.log(`simulation ok: ${tx.title}`);
  } catch (error) {
    // Before tx 1 lands, setResolver points at an address with no code; a revert there is expected.
    const expected = tx === txs[1] && !deployed;
    console.log(
      `simulation ${expected ? "skipped until tx 1 is mined" : "FAILED"}: ${tx.title} (${errorMessage(error)})`,
    );
  }
}
for (const [index, tx] of pending.entries())
  console.log(`\ntx ${index + 1}: ${tx.title}\n  to:   ${tx.to}\n  data: ${tx.data}`);
console.log(
  `\nAfter both: ENS_RESOLVER=${resolver}. Admin roles go to ${config.admin}; factory ${ENS_CONTRACTS.verifiableFactory}.`,
);
if (!hasFlag("serve")) process.exit(0);

const page = signingPage(config.name, config.owner, pending);
createServer((_request, response) =>
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page),
).listen(SIGNING_PORT, "127.0.0.1", () => {
  console.log(
    `\nopen http://127.0.0.1:${SIGNING_PORT} (Ctrl+C when both are confirmed, then run pnpm ens:setup again to verify)`,
  );
});
