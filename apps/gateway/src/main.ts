// The gateway: a thin front door with no wallet and no decisions. For every configured chat channel
// it runs the channel's ingress, forwards each event to the worker named in perch.eth's
// agent-endpoint[a2a] record, and delivers the outbox through that channel.
// Adding a channel: write its adapter as a package in channels/<name>, then start its ingress here.

import { publicClient } from "@perch/chain";
import { telegramApi, telegramChannel } from "@perch/channel-telegram";
import { type Channel, channelMap, deliverOutbox, type InboundEvent } from "@perch/channels";
import { createLogger, errorMessage } from "@perch/common";
import { loadConfig, onShutdown } from "@perch/common/bootstrap";
import { startJobs } from "@perch/common/jobs";
import { gatewayConfig } from "@perch/config";
import { connect } from "@perch/db";
import { resolveEndpoint } from "@perch/ens";

import { eventForwarder } from "./forwarder.ts";
import { PERCH_PROFILE } from "./profile.ts";
import { runTelegramIngress } from "./telegram.ts";

const OUTBOX_INTERVAL_MS = 1_500;
const SWITCHING = "Perch is moving to another server right now. Please try again in a minute.";

const config = loadConfig(gatewayConfig);
const logger = createLogger("gateway");
const db = connect();
const client = publicClient();
const forward = eventForwarder(client, config.ensName, config.gatewaySecret, logger);
const shutdown = new AbortController();
const ingresses: Promise<void>[] = [];
const channels: Channel[] = [];

/** Forwards an event; if no worker takes it, tells the person on their own channel. */
const handleInbound = (channel: Channel) => async (event: InboundEvent) => {
  if ((await forward(event)) === "unavailable") await channel.send(event.address, { text: SWITCHING }).catch(() => {});
};

if (config.channels.telegram) {
  const api = telegramApi(config.channels.telegram.token, fetch, config.miniappUrl);
  const channel = telegramChannel(api);
  channels.push(channel);
  logger.info("channel up", { channel: channel.id, bot: (await api.getMe()).username });
  await api.setProfile(PERCH_PROFILE).catch((error: unknown) => {
    logger.warn("bot profile not updated", { error: errorMessage(error) });
  });
  if (config.miniappUrl) {
    await api.setMenuButton("Dashboard", config.miniappUrl);
    logger.info("mini app on", { url: config.miniappUrl });
  }
  ingresses.push(
    runTelegramIngress(api, handleInbound(channel), logger.child({ channel: "telegram" }), shutdown.signal),
  );
}

const endpoint = await resolveEndpoint(client, config.ensName);
logger.info("up", {
  ens: config.ensName,
  endpoint: endpoint ?? "unset",
  channels: channels.map((c) => c.id).join(","),
});

const delivery = channelMap(channels);
const jobs = startJobs(
  [
    {
      name: "outbox",
      intervalMs: OUTBOX_INTERVAL_MS,
      run: async () => {
        await deliverOutbox(db, delivery, logger);
      },
    },
  ],
  logger,
);

onShutdown(logger, async () => {
  shutdown.abort();
  await jobs.stop();
  await db.destroy();
});
await Promise.all(ingresses);
