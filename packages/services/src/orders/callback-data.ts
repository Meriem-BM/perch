// Button payloads for order actions. The encoding is shared with swaps (see plans/buttons.ts).

import { type DecodedPlanAction, planActionCodec } from "../plans/index.ts";

export type OrderAction = "approve" | "cancel" | "close" | "keep" | "dismiss";
export type DecodedOrderAction = DecodedPlanAction<OrderAction>;

const codec = planActionCodec<OrderAction>({ approve: "ap", cancel: "cx", close: "cl", keep: "kp", dismiss: "dm" });

export const { encode: encodeOrderAction, decode: decodeOrderAction, button: orderButton } = codec;
