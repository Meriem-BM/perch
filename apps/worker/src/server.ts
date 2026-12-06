// The worker's HTTP surface (Fastify): the landing page, the A2A agent card, health, the mini app,
// and the signed endpoint where gateways deliver channel-neutral inbound events.

import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from "fastify";

import { identify, parseInboundEvent, queueReply } from "@perch/channels";
import { errorMessage, EVENTS_PATH, SIGNATURE_HEADERS } from "@perch/common";
import type { MiniappConfig, WorkerConfig } from "@perch/config";
import { holdsLease, verifyRequest } from "@perch/services/workers";

import { agentCard } from "./agent-card.ts";
import { type BotDeps, handleButton, handleMessage, TEXT } from "./bot/index.ts";
import { registerLanding } from "./landing.ts";
import { rateLimit } from "./limits.ts";
import { registerMiniapp } from "./miniapp/routes.ts";
import type { UserQueue } from "./user-queue.ts";

const BODY_LIMIT_BYTES = 64 * 1024;
/** Each message can run two models, so one user's messages are capped (button presses are not). */
const MESSAGES_PER_MINUTE = 10;

const header = (request: FastifyRequest, name: string) => {
  const value = request.headers[name];
  return typeof value === "string" ? value : undefined;
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null; // rejected as a bad event
  }
};

export function workerServer(
  deps: BotDeps,
  config: Pick<WorkerConfig, "gatewaySecret">,
  queue: UserQueue,
  miniapp: MiniappConfig = null,
): FastifyInstance {
  const app = Fastify({ bodyLimit: BODY_LIMIT_BYTES });
  // Keep JSON bodies as text: the gateway's signature covers the exact bytes it sent.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
    done(null, body);
  });
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: "not found" }));
  app.setErrorHandler(async (error: FastifyError, _request, reply) => {
    const status = error.statusCode ?? 500;
    deps.logger.warn("request failed", { status, error: errorMessage(error) });
    return reply.code(status).send({ error: status < 500 ? "bad request" : "internal error" });
  });

  const messageLimit = rateLimit(MESSAGES_PER_MINUTE, 60_000);
  const card = () => agentCard(deps.worker);
  app.get("/.well-known/agent-card.json", card);
  app.get("/.well-known/agent.json", card);

  registerLanding(app);
  if (miniapp) registerMiniapp(app, deps, miniapp);

  app.get("/health", async () => ({
    worker: deps.worker.name,
    address: deps.worker.address,
    current: await holdsLease(deps.db, deps.worker.name),
  }));

  app.post<{ Body: string }>(
    EVENTS_PATH,
    {
      preHandler: async (request, reply) => {
        const signed = verifyRequest(
          config.gatewaySecret,
          request.body,
          header(request, SIGNATURE_HEADERS.timestamp),
          header(request, SIGNATURE_HEADERS.signature),
        );
        if (!signed) return reply.code(401).send({ error: "bad signature" });
        // Fencing: a worker that lost the lease does not act, even if the gateway still reaches it.
        if (!(await holdsLease(deps.db, deps.worker.name))) {
          return reply.code(503).send({ error: "not the current worker", worker: deps.worker.name });
        }
      },
    },
    async (request, reply) => {
      const event = parseInboundEvent(parseJson(request.body));
      if (!event) return reply.code(400).send({ error: "bad event" });

      const conversation = await identify(deps.db, event);
      const onError = () => queueReply(deps.db, conversation, { text: TEXT.handlerError });
      if (event.kind === "message") {
        const verdict = messageLimit.take(String(conversation.userId));
        if (verdict === "first") await queueReply(deps.db, conversation, { text: TEXT.slowDown });
        if (verdict !== "ok") return reply.code(202).send({ accepted: false, worker: deps.worker.name });
        queue.run(
          conversation.userId,
          () => handleMessage(deps, { ...conversation, text: event.text, externalUserId: event.externalUserId }),
          onError,
        );
      } else {
        queue.run(conversation.userId, () => handleButton(deps, { ...conversation, data: event.data }), onError);
      }
      return reply.code(202).send({ accepted: true, worker: deps.worker.name });
    },
  );
  return app;
}
