// The public landing page at the site root: apps/landing's Astro build (pnpm landing:build), served
// as static files with one route per file and no wildcard, so every other path stays free for the API.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

const LANDING = fileURLToPath(new URL("../../landing/dist/", import.meta.url));

/** Fastify queues plugins until the server starts, so this registers without waiting. */
export function registerLanding(app: FastifyInstance): void {
  if (!existsSync(LANDING)) return;
  // The mini app's static plugin owns reply.sendFile; this one doesn't need it.
  void app.register(fastifyStatic, { root: LANDING, prefix: "/", wildcard: false, decorateReply: false });
}
