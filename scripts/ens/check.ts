// Checks, with public data only, that perch.eth and the live worker agree. No keys, no .env, nothing sent.
//   pnpm ens:check              perch.eth on Sepolia
//   pnpm ens:check other.eth    any name with the same records
// 1. Resolves agent-endpoint[a2a] and agent-context through the Universal Resolver, as any client does.
// 2. Asks the worker at that URL who it is (/health) and reads its agent card.
// 3. Checks on chain that this worker's address holds the right to write the endpoint record.

import { getAddress, isAddress } from "viem";

import { publicClient } from "@perch/chain";
import { canWriteEndpoint, CONTEXT_KEY, ENDPOINT_KEY, resolveEndpoint, resolveText } from "@perch/ens";

import { argv } from "../lib/cli.ts";

const name = argv[0] ?? "perch.eth";
const client = publicClient();
const failures: string[] = [];

function line(ok: boolean, text: string) {
  if (!ok) failures.push(text);
  console.log(`${ok ? "ok  " : "FAIL"}  ${text}`);
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return response.ok ? ((await response.json()) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

console.log(`${name} on Sepolia\n`);

const endpoint = await resolveEndpoint(client, name);
line(endpoint !== null, `${ENDPOINT_KEY} = ${endpoint ?? "(empty)"}`);
const context = await resolveText(client, name, CONTEXT_KEY);
line(context !== null, `${CONTEXT_KEY} = ${context ? `"${context.slice(0, 80)}..."` : "(empty)"}`);
if (!endpoint) process.exit(1);

const health = await getJson(new URL("/health", endpoint).href);
const worker = typeof health?.worker === "string" ? health.worker : null;
const address = typeof health?.address === "string" && isAddress(health.address) ? getAddress(health.address) : null;
line(worker !== null, `the worker at that URL answers: ${worker ?? "no answer"}${address ? ` (${address})` : ""}`);
line(health?.current === true, `it holds the lease and is serving orders: ${health?.current === true ? "yes" : "no"}`);

const card = await getJson(new URL("/.well-known/agent-card.json", endpoint).href);
line(
  card?.url === endpoint,
  `its agent card names the same URL: ${typeof card?.url === "string" ? card.url : "no card"}`,
);

const resolver = await client.getEnsResolver({ name });
if (address) {
  const canWrite = await canWriteEndpoint(client, { name, resolver }, address);
  line(canWrite, `on chain, ${worker} may write ${ENDPOINT_KEY} on resolver ${resolver}: ${canWrite ? "yes" : "no"}`);
}

console.log(
  failures.length
    ? "\nSomething does not match: see FAIL above."
    : `\n${name} points to the live worker, and it agrees.`,
);
process.exit(failures.length ? 1 : 0);
