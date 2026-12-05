export const HISTORY_LIMIT = 12;
export const INPUT_LIMIT = 1000;
/** A repair run gets at most this many model round trips. */
export const REPAIR_TURNS = 2;
/** An extra run (escalation or repair) is skipped when less than this much time is left. */
export const MIN_EXTRA_RUN_MS = 3_000;
