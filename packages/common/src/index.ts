// Cross-cutting code every layer may use: constants, errors, types and helpers that belong to no
// single module. Module-specific values stay with their module.

export { TX_DEADLINE_SECONDS } from "./constants/chain.ts";
export { LINK_CODE_TTL_MINUTES } from "./constants/channels.ts";
export { EVENTS_PATH, SIGNATURE_HEADERS } from "./constants/gateway.ts";
export { DEFAULT_ORDER_HOURS, EXTENSION_HOURS, MAX_ORDER_HOURS, MIN_ORDER_HOURS } from "./constants/orders.ts";
export { ConfigError, isUniqueViolation, PlanError, TxUncertainError } from "./errors/app.ts";
export { errorMessage, errorName } from "./errors/describe.ts";
export type { LogFields, Logger } from "./types/logger.ts";
export { sleep, untilAborted } from "./utils/abort.ts";
export {
  formatAmount,
  formatBps,
  formatSignedBps,
  formatUtcMinute,
  formatUtcTime,
  truncateDecimals,
} from "./utils/format.ts";
export { isRecord, toJson } from "./utils/json.ts";
export { createLogger, silentLogger } from "./utils/logger.ts";
export { deadlineIn } from "./utils/time.ts";
