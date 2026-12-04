// Processors are small, named checks around the model. Input processors see the user's text before
// anything else (and before it is stored); output processors see the reply before it is sent.
// Each one either lets the text through (possibly rewritten) or stops it with a reason.

export type InputVerdict =
  | { action: "continue"; text: string }
  /** Stop the turn and send `reply` instead. The input is not stored or sent to a model. */
  | { action: "reject"; reply: string; reason: string };

export interface InputProcessor<Context> {
  readonly name: string;
  process(text: string, ctx: Context): InputVerdict | Promise<InputVerdict>;
}

export type OutputVerdict =
  | { action: "pass"; text: string }
  /** Ask the model to fix the reply with `instruction`; send `fallback` if no repair is possible. */
  | { action: "repair"; instruction: string; fallback: string; reason: string; details: string[] }
  /** Send `text` instead of the reply. */
  | { action: "replace"; text: string; reason: string; details: string[] };

export interface OutputProcessor<Context> {
  readonly name: string;
  process(text: string, ctx: Context): OutputVerdict | Promise<OutputVerdict>;
}

export type ProcessorTrace = {
  kind: "processor";
  stage: "input" | "output";
  name: string;
  outcome: InputVerdict["action"] | OutputVerdict["action"];
  reason?: string;
};

export type Processed<Verdict> = { verdict: Verdict; trace: ProcessorTrace[] };

/** Runs input processors in order. The first rejection stops the pipeline. */
export async function processInput<Context>(
  processors: readonly InputProcessor<Context>[],
  text: string,
  ctx: Context,
): Promise<Processed<InputVerdict>> {
  const trace: ProcessorTrace[] = [];
  let current = text;
  for (const processor of processors) {
    const verdict = await processor.process(current, ctx);
    trace.push(traceOf("input", processor.name, verdict));
    if (verdict.action === "reject") return { verdict, trace };
    current = verdict.text;
  }
  return { verdict: { action: "continue", text: current }, trace };
}

/** Runs output processors in order. The first repair or replacement stops the pipeline. */
export async function processOutput<Context>(
  processors: readonly OutputProcessor<Context>[],
  text: string,
  ctx: Context,
): Promise<Processed<OutputVerdict>> {
  const trace: ProcessorTrace[] = [];
  let current = text;
  for (const processor of processors) {
    const verdict = await processor.process(current, ctx);
    trace.push(traceOf("output", processor.name, verdict));
    if (verdict.action !== "pass") return { verdict, trace };
    current = verdict.text;
  }
  return { verdict: { action: "pass", text: current }, trace };
}

function traceOf(stage: ProcessorTrace["stage"], name: string, verdict: InputVerdict | OutputVerdict): ProcessorTrace {
  return {
    kind: "processor",
    stage,
    name,
    outcome: verdict.action,
    ...("reason" in verdict ? { reason: verdict.reason } : {}),
  };
}
