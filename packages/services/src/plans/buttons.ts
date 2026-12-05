// Button payloads for plan actions: "<code>:<id>:<plan hash prefix>". The hash prefix binds a press
// to the exact plan the user saw. Orders and swaps use codes of their own, so a payload decodes to
// exactly one of them. At most 40 bytes, under every channel's limit.

import type { Button } from "@perch/channels";

import { PLAN_HASH_PREFIX_LENGTH } from "./constants.ts";

/** What a button is bound to: a saved plan's ID and hash. */
export type PlanRef = { id: bigint; planHash: string };

export type DecodedPlanAction<A extends string> = { action: A; id: bigint; hashPrefix: string };

export type PlanActionCodec<A extends string> = {
  encode: (action: A, plan: PlanRef) => string;
  decode: (data: string) => DecodedPlanAction<A> | null;
  button: (action: A, label: string, plan: PlanRef) => Button;
};

const CODE = /^[a-z]{2}$/;
const PAYLOAD = new RegExp(`^([a-z]{2}):(\\d{1,18}):([0-9a-f]{${PLAN_HASH_PREFIX_LENGTH}})$`);

export const planHashPrefix = (plan: Pick<PlanRef, "planHash">) => plan.planHash.slice(0, PLAN_HASH_PREFIX_LENGTH);

/** Encodes and decodes one family of actions, each with its own two-letter code. */
export function planActionCodec<A extends string>(codes: Readonly<Record<A, string>>): PlanActionCodec<A> {
  const actions = new Map<string, A>();
  for (const [action, code] of Object.entries(codes) as [A, string][]) {
    if (!CODE.test(code) || actions.has(code)) throw new Error(`Bad or repeated button code "${code}".`);
    actions.set(code, action);
  }
  const encode = (action: A, plan: PlanRef) => `${codes[action]}:${plan.id}:${planHashPrefix(plan)}`;
  return {
    encode,
    decode: (data) => {
      const [, code, id, hashPrefix] = PAYLOAD.exec(data) ?? [];
      const action = code === undefined ? undefined : actions.get(code);
      if (action === undefined || id === undefined || hashPrefix === undefined) return null;
      return { action, id: BigInt(id), hashPrefix };
    },
    button: (action, label, plan) => ({ label, data: encode(action, plan) }),
  };
}
