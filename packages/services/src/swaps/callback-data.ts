// Button payloads for swap actions. The encoding is shared with orders (see plans/buttons.ts).

import { type DecodedPlanAction, planActionCodec } from "../plans/index.ts";

export type SwapAction = "approve" | "cancel" | "revoke";
export type DecodedSwapAction = DecodedPlanAction<SwapAction>;

const codec = planActionCodec<SwapAction>({ approve: "sa", cancel: "sc", revoke: "sr" });

export const { encode: encodeSwapAction, decode: decodeSwapAction, button: swapButton } = codec;
