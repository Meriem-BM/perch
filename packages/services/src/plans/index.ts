// What orders and swaps share as plans a user approves by button: the approval window, the
// button payloads bound to a plan hash, and why an approval was refused. The SQL fragments in
// sql.ts are for this package's repositories only.

export {
  type DecodedPlanAction,
  type PlanActionCodec,
  planActionCodec,
  planHashPrefix,
  type PlanRef,
} from "./buttons.ts";
export { claimRefusal, type RefusalCopy } from "./claim.ts";
export { APPROVAL_WINDOW_MINUTES, PLAN_HASH_PREFIX_LENGTH } from "./constants.ts";
