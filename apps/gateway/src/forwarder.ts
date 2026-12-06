// Forwards one inbound event to the worker named in ENS right now. The record is resolved fresh for
// every event: that lookup is the handoff.

import type { PublicClient } from "viem";

import type { InboundEvent } from "@perch/channels";
import { errorName, EVENTS_PATH, type Logger, SIGNATURE_HEADERS } from "@perch/common";
import { resolveEndpoint } from "@perch/ens";
import { signRequest } from "@perch/services/workers";

const FORWARD_TIMEOUT_MS = 10_000;

export type ForwardResult = "accepted" | "unavailable";

export function eventForwarder(client: PublicClient, ensName: string, secret: string, logger: Logger) {
  return async function forward(event: InboundEvent): Promise<ForwardResult> {
    const url = await resolveEndpoint(client, ensName).catch(() => null);
    if (!url) {
      logger.warn("no worker endpoint in ENS", { name: ensName });
      return "unavailable";
    }
    const body = JSON.stringify(event);
    const { timestamp, signature } = signRequest(secret, body);
    try {
      const response = await fetch(`${url.replace(/\/$/, "")}${EVENTS_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [SIGNATURE_HEADERS.timestamp]: timestamp,
          [SIGNATURE_HEADERS.signature]: signature,
        },
        body,
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
      logger.info("forwarded", { channel: event.channel, kind: event.kind, to: url, status: response.status });
      return response.status === 202 ? "accepted" : "unavailable";
    } catch (error) {
      logger.warn("worker unreachable", { to: url, error: errorName(error) });
      return "unavailable";
    }
  };
}
