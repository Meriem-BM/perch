// The part every turn shares: the fast model, the strong model on an objective failure, the output
// processors with at most one repair, and the run record. A turn supplies its context and tools.

import { errorMessage, type Logger } from "@perch/common";
import {
  addUsage,
  cascades,
  DEFAULT_LIMITS,
  type Limits,
  type ModelMessage,
  type ModelRole,
  type ModelRouter,
  numbersIn,
  type OutputVerdict,
  processOutput,
  runAgent,
  type RunResult,
  spentBy,
  type TokenUsage,
  type Tool,
  type TraceEntry,
  ZERO_USAGE,
} from "@perch/core";

import { type Card, cardChannel, type CardKind, type SendCard, type ToolContext } from "../context.ts";
import type { ConversationStore } from "../conversation.ts";
import { outputProcessors } from "../processors/output.ts";
import type { RunRecorder, TurnOutcome } from "../run-recorder.ts";
import type { AgentServices } from "../services.ts";
import type { TurnContext } from "./context.ts";
import { recordTurn } from "./record.ts";
import { escalationPlan, repairPlan } from "./repair.ts";

export type TurnDeps = {
  models: ModelRouter;
  services: AgentServices;
  conversation: ConversationStore;
  recorder: RunRecorder;
  sendCard: SendCard;
  logger: Logger;
  limits?: Limits;
};

export type TurnResult = {
  reply: string;
  outcome: TurnOutcome;
  card: CardKind | null;
  /** The model runs in order: fast, then strong (escalation and repair) as needed. */
  runs: RunResult[];
  /** Numbers the grounding processor could not back (after any repair). */
  unbacked: string[];
  /** Every model call, tool call and processor decision of the turn, in order. */
  trace: TraceEntry[];
};

export type Ending = Pick<TurnResult, "reply" | "outcome" | "unbacked">;

/**
 * What the models produced: the card sent, if any (and whether code sent it for the model), else
 * the output processors' verdict.
 */
export type Conversed = {
  card: Card | null;
  cardByCode: boolean;
  /** The note a plan tool left for the card's reply, if any. */
  advice: string | null;
  verdict: OutputVerdict | null;
  repaired: boolean;
};

export type TurnSession = {
  readonly trace: TraceEntry[];
  readonly runs: RunResult[];
  converse(
    context: TurnContext,
    history: readonly ModelMessage[],
    tools: readonly Tool<ToolContext>[],
  ): Promise<Conversed>;
  /** Stores the reply (when `store`) and records the turn. */
  finish(ending: Ending, store: boolean): Promise<TurnResult>;
};

export function turnSession(deps: TurnDeps, userId: bigint): TurnSession {
  const limits = deps.limits ?? DEFAULT_LIMITS;
  const started = performance.now();
  const trace: TraceEntry[] = [];
  const runs: RunResult[] = [];
  let usage: TokenUsage = ZERO_USAGE;
  // Cards are rendered by code when a tool asks; read through the getter, which changes mid-turn.
  const cards = cardChannel(deps.sendCard);

  const sendOfferedCard = async (): Promise<boolean> => {
    try {
      return await cards.sendOffered(AbortSignal.timeout(CARD_SEND_MS));
    } catch (error) {
      deps.logger.warn("could not send the offered card", { userId, error: errorMessage(error) });
      return false;
    }
  };

  return {
    trace,
    runs,
    async converse(context, history, tools) {
      const ctx = { services: deps.services, userId, userNumbers: numbersIn(context.userText), card: cards };
      const run = async (role: ModelRole, messages: readonly ModelMessage[], runLimits: Limits) => {
        const result = await runAgent({
          model: deps.models[role],
          role,
          system: context.system,
          history: messages,
          tools,
          ctx,
          limits: runLimits,
        });
        runs.push(result);
        trace.push(...result.trace);
        usage = addUsage(usage, result.usage);
        return result;
      };
      const transcript = () => runs.at(-1)?.messages ?? history;

      // Fast model first; the strong model continues on failure (the work done is kept).
      const first = await run(cascades(deps.models) ? "fast" : "strong", history, limits);
      let reply = first.reply;
      if (cascades(deps.models) && !cards.delivered && failed(first)) {
        const plan = escalationPlan(limits, spentBy(runs), transcript());
        if (plan) reply = (await run("strong", plan.history, plan.limits)).reply;
      }

      // A trade was priced but the model answered without its card: send it, so the user always
      // has something to approve. Its text is dropped; the card shows the numbers. Checked again
      // after a repair, which may price the trade.
      let cardByCode = await sendOfferedCard();

      // Output processors, with at most one repair.
      const review = async (candidate: string | null): Promise<OutputVerdict | null> => {
        if (!candidate || cards.delivered) return null;
        const sources = [context.userText, ...context.facts, ...runs.flatMap((r) => r.evidence)];
        const output = await processOutput(outputProcessors, candidate, { sources });
        trace.push(...output.trace);
        return output.verdict;
      };
      let verdict = await review(reply);
      let repaired = false;
      if (verdict?.action === "repair") {
        const plan = repairPlan(limits, spentBy(runs), transcript(), verdict.instruction);
        if (plan) {
          const fixed = (await run("strong", plan.history, plan.limits)).reply;
          cardByCode = await sendOfferedCard(); // the repair may have priced the trade without its card
          verdict = await review(fixed);
          repaired = true;
        }
      }
      return { card: cards.sent, cardByCode, advice: cards.advice, verdict, repaired };
    },
    async finish(ending, store) {
      if (store) await deps.conversation.append(userId, { role: "assistant", content: ending.reply });
      const turn: TurnResult = { ...ending, card: cards.delivered, runs, trace };
      await recordTurn(deps.recorder, deps.logger, {
        ...turn,
        userId,
        usage,
        durationMs: Math.round(performance.now() - started),
        defaultModelId: deps.models.strong.id,
      });
      return turn;
    },
  };
}

const CARD_SEND_MS = 10_000;

/** An objective failure: the run stopped early or produced nothing to send. */
const failed = (run: RunResult) => !run.reply || (run.stop !== "answer" && run.stop !== "tool_completed");
