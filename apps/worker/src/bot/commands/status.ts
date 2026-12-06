// /status: which worker serves this chat, and whether perch.eth's record points to it. The same
// lookup the gateway does for every message, shown to the user.

import { addressUrl } from "@perch/chain";
import { md } from "@perch/channels";
import { resolveEndpoint } from "@perch/ens";
import type { Worker } from "@perch/services/workers";

import { say } from "../respond.ts";
import type { BotDeps, UserMessage } from "../types.ts";

/** perch.eth's endpoint record: a URL, null when unset, or undefined when it could not be read. */
type Endpoint = string | null | undefined;

const ensAppUrl = (name: string) => `https://sepolia.app.ens.domains/${name}`;
const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export function statusText(worker: Worker, ensName: string, endpoint: Endpoint): string {
  const signer = md.field("Signer", md.link(shortAddress(worker.address), addressUrl(worker.address)));
  const name = md.link(`${ensName} on ENS`, ensAppUrl(ensName));
  if (endpoint === undefined) {
    return md.paragraphs(
      md.title("🟡", `Served by ${worker.name}`),
      `I couldn't read ${ensName} just now. Try again in a moment.`,
      signer,
    );
  }
  if (endpoint !== worker.url) {
    return md.paragraphs(
      md.title("🟡", `Served by ${worker.name}, handoff under way`),
      `${ensName} points to another worker right now. Only one worker can act on your orders at a time, so they stay safe.`,
      md.lines(signer, name),
    );
  }
  return md.paragraphs(
    md.title("🟢", `Served by ${worker.name}`),
    `Found through ${ensName}: its agent-endpoint record names this worker, so your messages and orders come here.`,
    "If this worker goes offline, the record is pointed at a backup that finishes your open orders. Same chat.",
    md.lines(signer, name),
  );
}

export async function statusCommand(deps: BotDeps, message: UserMessage): Promise<void> {
  const endpoint: Endpoint = await resolveEndpoint(deps.client, deps.ensName).catch(() => undefined);
  await say(deps, message, statusText(deps.worker, deps.ensName, endpoint));
}
