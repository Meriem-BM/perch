// The mini app over HTTP: its built pages under /app/ and a read-only JSON API under /api/miniapp/.
// Every API call carries the Telegram launch data, checked against the bot token.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { MiniappConfig } from "@perch/config";
import { DEFAULT_MARKET_HOURS, MAX_MARKET_HOURS } from "@perch/services/insights";

import { marketView, meView, type MiniappDeps } from "./api.ts";
import { miniappUser } from "./auth.ts";

const DIST = fileURLToPath(new URL("../../../miniapp/dist/", import.meta.url));
const marketQuery = z.object({
  hours: z.coerce.number().int().min(1).max(MAX_MARKET_HOURS).default(DEFAULT_MARKET_HOURS),
});

/** Fastify queues plugins until the server starts, so this registers without waiting. */
export function registerMiniapp(app: FastifyInstance, deps: MiniappDeps, config: NonNullable<MiniappConfig>): void {
  if (existsSync(DIST)) void app.register(fastifyStatic, { root: DIST, prefix: "/app/" });

  /** The caller's Perch user, or null after answering 401. */
  const userOf = async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = await miniappUser(deps.db, config.botToken, request.headers.authorization);
    if (userId === null) await reply.code(401).send({ error: "open Perch from Telegram" });
    return userId;
  };

  app.get("/api/miniapp/me", async (request, reply) => {
    const userId = await userOf(request, reply);
    return userId === null ? reply : meView(deps, userId);
  });

  app.get("/api/miniapp/market", async (request, reply) => {
    if ((await userOf(request, reply)) === null) return reply;
    const query = marketQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "bad hours" });
    return (await marketView(deps, query.data.hours)) ?? reply.code(503).send({ error: "pool unavailable" });
  });
}
