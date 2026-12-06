import type { InboundEvent } from "@perch/channels";

/** What every channel's ingress calls with each event it receives. */
export type InboundHandler = (event: InboundEvent) => Promise<void>;
