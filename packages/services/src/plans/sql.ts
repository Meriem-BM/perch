// SQL fragments shared by the order and swap repositories.

import { sql } from "kysely";

import { APPROVAL_WINDOW_MINUTES } from "./constants.ts";

/** The database's clock, so every timestamp in a statement agrees. */
export const now = sql<Date>`now()`;

/** When a plan saved now stops being approvable. */
export const approvalDeadline = sql<Date>`now() + make_interval(mins => ${APPROVAL_WINDOW_MINUTES})`;

/** The row's plan hash cut to a button's prefix length, to compare with that prefix. */
export const planHashStarts = (prefix: string) => sql<string>`left(plan_hash, ${prefix.length})`;
