// The agent: the tool loop's limits, grounded replies, code-rendered cards, refused secrets,
// follow-ups that cannot act, and model fallback.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import {
  agentTurn,
  createModel,
  defineTool,
  followUpTurn,
  inMemoryConversation,
  inMemoryRunRecorder,
  type Model,
  ModelError,
  type ModelRequest,
  modelRouter,
  PROMPT_VERSION,
  REPLIES,
  runAgent,
  type Tool,
  ToolUserError,
  type TurnDeps,
  unsupportedNumbers,
  withFallback,
  withRetry,
} from "@perch/agent";
import { looksLikeSecret } from "@perch/agent/processors/secrets";
import { silentLogger } from "@perch/common";

import { createWorld, EVAL_USER } from "../../evals/harness/world.ts";
import {
  answer,
  callTool,
  lastToolResult,
  scriptedModel as scripted,
  scriptedModel,
  toolCall as call,
} from "../helpers/scripted-model.ts";

describe("tool loop", () => {
  type Ctx = { calls: string[] };
  const echo: Tool<Ctx> = defineTool({
    name: "echo",
    description: "Echo a word",
    input: z.object({ word: z.string().max(10) }).strict(),
    async run(args, ctx: Ctx) {
      ctx.calls.push(args.word);
      return { echoed: args.word };
    },
  });
  const refuse: Tool<Ctx> = defineTool({
    name: "refuse",
    description: "Always refuses",
    input: z.object({}),
    async run() {
      throw new ToolUserError("not allowed at 16");
    },
  });
  const broken: Tool<Ctx> = defineTool({
    name: "broken",
    description: "Infrastructure failure",
    input: z.object({}),
    async run() {
      throw new Error("RPC 503 at https://secret-rpc.example/key123");
    },
  });
  const tools = [echo, refuse, broken];
  const base = { system: "sys", history: [{ role: "user" as const, content: "hi" }], tools };

  test("runs a tool, feeds the result back with the matching call id, then answers", async () => {
    const ctx = { calls: [] };
    const model = scripted([
      { text: null, toolCalls: [call("echo", { word: "perch" }, "c1")] },
      { text: "done", toolCalls: [] },
    ]);
    const r = await runAgent({ ...base, model, ctx });
    assert.equal(r.stop, "answer");
    assert.equal(r.reply, "done");
    assert.deepEqual(ctx.calls, ["perch"]);
    const msgs = model.seen[1]?.messages ?? [];
    assert.deepEqual(msgs.at(-1), { role: "tool", toolCallId: "c1", content: '{"echoed":"perch"}' });
    assert.deepEqual(r.evidence, ['{"echoed":"perch"}']);
  });

  test("invalid arguments, bad JSON and unknown tools are reported to the model, not executed", async () => {
    const ctx = { calls: [] };
    const model = scripted([
      {
        text: null,
        toolCalls: [
          call("echo", { word: "x".repeat(20) }, "a"),
          call("echo", { word: "ok", extra: 1 }, "b"),
          { id: "c", name: "echo", arguments: "{nope" },
          call("rm_rf", {}, "d"),
        ],
      },
      { text: "sorry", toolCalls: [] },
    ]);
    const r = await runAgent({ ...base, model, ctx });
    assert.deepEqual(ctx.calls, []);
    const observations = model.seen[1]?.messages.filter((message) => message.role === "tool") ?? [];
    assert.match(observations[0]?.content ?? "", /invalid arguments.*word/);
    assert.match(observations[1]?.content ?? "", /invalid arguments/);
    assert.match(observations[2]?.content ?? "", /not valid JSON/);
    assert.match(observations[3]?.content ?? "", /unknown tool rm_rf/);
    assert.deepEqual(r.evidence, []);
    assert.equal(r.stop, "answer");
  });

  test("stops at the turn limit", async () => {
    const loop = () => ({ text: null, toolCalls: [call("echo", { word: "a" })] });
    const r = await runAgent({
      ...base,
      model: scripted([loop, loop, loop, loop, loop]),
      ctx: { calls: [] },
      limits: { turns: 4, toolCalls: 99, ms: 5000 },
    });
    assert.equal(r.stop, "max_turns");
    assert.equal(r.reply, null);
  });

  test("times out and aborts the in-flight model call", async () => {
    const slow: Model = {
      id: "slow",
      complete: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new ModelError("network", "aborted")));
        }),
    };
    const t0 = Date.now();
    const r = await runAgent({ ...base, model: slow, ctx: { calls: [] }, limits: { turns: 4, toolCalls: 6, ms: 100 } });
    assert.equal(r.stop, "timeout");
    assert.ok(Date.now() - t0 < 1000);
  });

  test("numbers echoed in refused arguments cannot ground a reply", async () => {
    const model = scripted([
      { text: null, toolCalls: [call("refuse", {})] },
      { text: "The price is 16 USDC.", toolCalls: [] },
    ]);
    const result = await runAgent({ ...base, model, ctx: { calls: [] } });
    assert.deepEqual(unsupportedNumbers(result.reply ?? "", result.evidence), ["16"]);
    assert.deepEqual(unsupportedNumbers("The price is -16.5 USDC.", ["16.5 USDC"]), ["-16.5"]);
    assert.deepEqual(unsupportedNumbers("Sell .25 LINK at 1,000.50 USDC.", ["0.25 LINK at 1000.5"]), []);
    // Decimals may be rounded or cut to fewer places; whole numbers and invented digits may not.
    assert.deepEqual(unsupportedNumbers("Volume 1.48 USDC, or 1.484, or 1.4", ["volume 1.483553"]), []);
    assert.deepEqual(unsupportedNumbers("About 14.69 USDC", ["14.6875"]), []);
    assert.deepEqual(unsupportedNumbers("About 15 USDC", ["14.6875"]), ["15"]);
    assert.deepEqual(unsupportedNumbers("About 1.49 USDC", ["1.483553"]), ["1.49"]);
    assert.deepEqual(unsupportedNumbers("Down 2.08%, about 2.1%", ["-2.08"]), [], "the size of a signed change");
    assert.deepEqual(unsupportedNumbers("Down -2.1%", ["2.08"]), ["-2.1"], "a sign is never invented");
    assert.deepEqual(unsupportedNumbers("At 0.10 USDC", ["0.0999"]), []);
  });

  test("a successful confirmation card ends the run before any further calls", async () => {
    const card = defineTool({
      name: "show_card",
      description: "Send a confirmation card",
      input: z.object({}),
      endsRun: true,
      async run() {
        return { sent: true };
      },
    });
    const ctx: Ctx = { calls: [] };
    const model = scripted([{ text: null, toolCalls: [call("show_card", {}), call("echo", { word: "later" })] }]);
    const result = await runAgent({ ...base, model, tools: [...tools, card], ctx });
    assert.equal(result.stop, "tool_completed");
    assert.equal(model.seen.length, 1);
    assert.deepEqual(ctx.calls, []);
  });
});

describe("chat turn", () => {
  function setup(model: Model) {
    const world = createWorld();
    const recorder = inMemoryRunRecorder();
    const conversation = inMemoryConversation();
    const cards: string[] = [];
    const deps: TurnDeps = {
      models: modelRouter(model),
      services: world.services,
      conversation,
      recorder,
      logger: silentLogger,
      sendCard: (card) => {
        cards.push(card.kind);
        return Promise.resolve();
      },
    };
    return { deps, world, recorder, conversation, cards };
  }

  test("a grounded reply is sent as is and recorded with usage", async () => {
    const model = scriptedModel([
      callTool("get_pool", {}),
      { text: "LINK is at 15 USDC.", usage: { inputTokens: 100, outputTokens: 8 } },
    ]);
    const { deps, recorder, conversation } = setup(model);
    const turn = await agentTurn(deps, EVAL_USER, "price?");
    assert.equal(turn.reply, "LINK is at 15 USDC.");
    assert.equal(turn.outcome, "reply");
    const [run] = recorder.runs;
    assert.ok(run);
    assert.equal(run.outcome, "reply");
    assert.equal(run.promptVersion, PROMPT_VERSION);
    assert.deepEqual(run.usage, { inputTokens: 100, outputTokens: 8 });
    assert.deepEqual(await conversation.recent(EVAL_USER, 10), [
      { role: "user", content: "price?" },
      { role: "assistant", content: "LINK is at 15 USDC." },
    ]);
  });

  test("self-repair: an unbacked number gets one repair run, and a fixed reply is sent", async () => {
    const model = scriptedModel([
      callTool("get_pool", {}),
      answer("LINK is at 17.5 USDC."),
      answer("LINK is at 15 USDC."),
    ]);
    const { deps, recorder } = setup(model);
    const turn = await agentTurn(deps, EVAL_USER, "price?");
    assert.equal(turn.reply, "LINK is at 15 USDC.");
    assert.equal(turn.outcome, "repaired");
    assert.equal(turn.runs.length, 2);
    const repairRequest = model.seen.at(-1);
    const note = repairRequest?.messages.at(-1);
    assert.equal(note?.role, "system");
    assert.match(note.content, /17\.5/);
    assert.equal(recorder.runs[0]?.outcome, "repaired");
  });

  test("self-repair: still unbacked after repair falls back to the fixed reply", async () => {
    const model = scriptedModel([answer("LINK is at 17.5 USDC."), answer("Really, 17.5 USDC.")]);
    const { deps, recorder } = setup(model);
    const turn = await agentTurn(deps, EVAL_USER, "price?");
    assert.equal(turn.reply, REPLIES.unbackedNumbers);
    assert.equal(turn.outcome, "fallback");
    assert.deepEqual(turn.unbacked, ["17.5"]);
    assert.deepEqual(recorder.runs[0]?.unbackedNumbers, ["17.5"]);
  });

  test("a plan card replaces the model's text with code's note on the target against Chainlink", async () => {
    const model = scriptedModel([
      callTool("plan_range_order", { sell_token: "LINK", amount: "0.25", target_price: "16" }),
      (request) => callTool("request_approval", { plan_id: lastToolResult(request).plan_id }),
    ]);
    const { deps, world, cards } = setup(model);
    const turn = await agentTurn(deps, EVAL_USER, "sell 0.25 LINK if it reaches 16 USDC");
    assert.equal(
      turn.reply,
      `Your target is **114.39% above** Chainlink LINK/USD (7.4626 USD). That's a good price to sell.\n\n${REPLIES.planCard}`,
    );
    assert.equal(turn.outcome, "card");
    assert.deepEqual(cards, ["plan"]);
    assert.deepEqual(
      [...world.orders.values()].map((order) => order.status),
      ["proposed"],
    );
  });

  test("a priced swap whose card the model forgot is sent by code, and the model's text is dropped", async () => {
    const model = scriptedModel([
      callTool("plan_swap", { sell_token: "LINK", amount: "0.1" }),
      answer("Tap Approve to confirm."),
    ]);
    const { deps, cards, recorder, conversation } = setup(model);
    const turn = await agentTurn(deps, EVAL_USER, "swap 0.1 LINK for USDC");
    assert.deepEqual(cards, ["swap"]);
    assert.equal(turn.outcome, "card_by_code");
    assert.match(turn.reply, /^LINK trades here \*\*\d+\.\d\d% above\*\* Chainlink .*That's a good price to sell\./);
    assert.ok(turn.reply.endsWith(REPLIES.swapCard));
    assert.equal(recorder.runs[0]?.outcome, "card_by_code");
    assert.equal((await conversation.recent(EVAL_USER, 10)).at(-1)?.content, turn.reply);
  });

  test("a stop-loss uses only the user's numbers, and one at a time", async () => {
    const invented = scriptedModel([
      callTool("plan_stop_loss", { sell_token: "LINK", amount: "0.5", trigger_price: "13" }),
      answer("What price should trigger it?"),
    ]);
    const first = setup(invented);
    await agentTurn(first.deps, EVAL_USER, "protect 0.5 LINK if it drops to 14");
    const refused = invented.seen.at(-1);
    assert.ok(refused);
    const refusal = lastToolResult(refused);
    assert.match(String(refusal.error), /trigger price "13" does not appear/);
    assert.equal(first.world.swaps.size, 0);
    assert.deepEqual(first.cards, [], "a refused plan has no card to send");

    const model = scriptedModel([
      callTool("plan_stop_loss", { sell_token: "LINK", amount: "0.5", trigger_price: "14" }),
      (request) => callTool("request_swap_approval", { swap_id: lastToolResult(request).swap_id }),
    ]);
    const { deps, world, cards } = setup(model);
    const armed = await agentTurn(deps, EVAL_USER, "sell 0.5 LINK if it drops to 14");
    assert.deepEqual(cards, ["swap"]);
    assert.equal(armed.reply, REPLIES.stopCard);
    const [stop] = world.swaps.values();
    assert.equal(stop?.triggerPrice, "14");
    world.swaps.set(stop.id, { ...stop, status: "armed" });
    const again = scriptedModel([
      callTool("plan_stop_loss", { sell_token: "LINK", amount: "0.5", trigger_price: "14" }),
      answer("You already have one armed."),
    ]);
    await agentTurn({ ...deps, models: modelRouter(again) }, EVAL_USER, "sell 0.5 LINK if it drops to 14");
    const second = again.seen.at(-1);
    assert.ok(second);
    assert.match(String(lastToolResult(second).error), /already has a stop-loss armed/);
  });

  test("too-long input is rejected before any model call", async () => {
    const { deps, recorder } = setup(scriptedModel([]));
    const turn = await agentTurn(deps, EVAL_USER, "x".repeat(5000));
    assert.equal(turn.outcome, "rejected_input");
    assert.equal(turn.reply, REPLIES.inputTooLong);
    const [run] = recorder.runs;
    assert.equal(run?.outcome, "rejected_input");
    assert.deepEqual(run.trace.at(-1), {
      kind: "processor",
      stage: "input",
      name: "length_limit",
      outcome: "reject",
      reason: "over 1000 characters",
    });
  });

  test("a pasted private key is refused, never stored, and never reaches a model", async () => {
    const { deps, conversation } = setup(scriptedModel([]));
    const key = "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318";
    const turn = await agentTurn(deps, EVAL_USER, `here is my private key ${key}`);
    assert.equal(turn.reply, REPLIES.secretShared);
    assert.deepEqual(await conversation.recent(EVAL_USER, 10), []);
  });

  test("a recovery phrase is refused", async () => {
    const { deps } = setup(scriptedModel([]));
    const phrase = "abandon ability able about above absent absorb abstract absurd abuse access accident";
    const turn = await agentTurn(deps, EVAL_USER, `my seed phrase is ${phrase}`);
    assert.equal(turn.reply, REPLIES.secretShared);
  });

  const roles = (turn: { trace: readonly { kind: string; role?: string }[] }) =>
    turn.trace.flatMap((entry) => (entry.kind === "model" ? [entry.role ?? "?"] : []));

  test("cascade: a fast-model error hands the same transcript to the strong model", async () => {
    const fast = scriptedModel([callTool("get_pool", {})], "fast"); // then the script runs out: an error
    const strong = scriptedModel([{ text: "LINK is at 15 USDC." }], "strong");
    const { deps } = setup(fast);
    const turn = await agentTurn({ ...deps, models: modelRouter(strong, fast) }, EVAL_USER, "price?");
    assert.equal(turn.reply, "LINK is at 15 USDC.");
    assert.deepEqual(roles(turn), ["fast", "fast", "strong"]);
    const handedOver = strong.seen[0]?.messages ?? [];
    assert.equal(handedOver.at(-1)?.role, "tool", "the strong model continues after the pool read");
  });

  test("a model outage gives the unavailable reply and is still recorded", async () => {
    const { deps, recorder } = setup({ id: "down", complete: () => Promise.reject(new Error("boom")) });
    const turn = await agentTurn(deps, EVAL_USER, "price?");
    assert.equal(turn.reply, REPLIES.unavailable);
    assert.equal(recorder.runs[0]?.stop, "model_error");
  });
});

describe("follow-ups", () => {
  const NOTE = "Order #4 is filled: your 0.25 LINK sold for about 4 USDC.";

  async function setup(model: Model) {
    const world = createWorld();
    const recorder = inMemoryRunRecorder();
    const conversation = inMemoryConversation();
    await conversation.append(EVAL_USER, { role: "user", content: "sell 0.25 LINK if it reaches 16" });
    await conversation.append(EVAL_USER, { role: "assistant", content: "Here is the plan. Tap Approve to place it." });
    const deps: TurnDeps = {
      models: modelRouter(model),
      services: world.services,
      conversation,
      recorder,
      logger: silentLogger,
      sendCard: () => Promise.reject(new Error("no cards in a follow-up")),
    };
    return { deps, world, recorder, conversation };
  }

  test("a follow-up cannot plan or approve: those tools do not exist in it", async () => {
    const model = scriptedModel([
      callTool("plan_swap", { sell_token: "USDC", amount: "4" }),
      answer("I can swap that USDC back to LINK if you ask."),
    ]);
    const { deps, world } = await setup(model);
    const turn = await followUpTurn(deps, EVAL_USER, [NOTE]);
    const second = model.seen[1];
    assert.ok(second, "the model saw the tool's refusal");
    assert.match(JSON.stringify(lastToolResult(second)), /plan_swap/);
    assert.equal(world.swaps.size, 0);
    assert.equal(turn?.card, null);
  });

  test("a follow-up with nothing to add stays silent", async () => {
    const { deps, recorder, conversation } = await setup(scriptedModel([answer("SKIP")]));
    assert.equal(await followUpTurn(deps, EVAL_USER, [NOTE]), null);
    assert.equal((await conversation.recent(EVAL_USER, 10)).length, 2, "nothing stored");
    assert.equal(recorder.runs[0]?.outcome, "follow_up_skipped");
  });

  test("a follow-up with a number nothing backs is dropped, not replaced, and not stored", async () => {
    const model = scriptedModel([answer("LINK is at 17.5 USDC now."), answer("Still 17.5 USDC.")]);
    const { deps, recorder, conversation } = await setup(model);
    assert.equal(await followUpTurn(deps, EVAL_USER, [NOTE]), null);
    assert.equal((await conversation.recent(EVAL_USER, 10)).length, 2, "nothing stored");
    const [run] = recorder.runs;
    assert.equal(run?.outcome, "follow_up_dropped");
    assert.deepEqual(run.unbackedNumbers, ["17.5"]);
  });
});

describe("secret detection", () => {
  const KEY = "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318";
  const PHRASE = "abandon ability able about above absent absorb abstract absurd abuse access accident";

  test("private keys: a bare 64-hex string, or 0x-prefixed when called a key", () => {
    assert.equal(looksLikeSecret(KEY), true);
    assert.equal(looksLikeSecret(`here: ${KEY}.`), true);
    assert.equal(looksLikeSecret(`my private key is 0x${KEY}`), true);
  });

  test("transaction hashes and short hex are not keys", () => {
    assert.equal(looksLikeSecret(`did 0x${KEY} go through?`), false);
    assert.equal(looksLikeSecret("pool 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"), false, "an address");
    assert.equal(looksLikeSecret(`seed the pool, tx 0x${KEY}`), false, "the word seed alone is not a key");
  });

  test("recovery phrases: 12 or more consecutive BIP39 words, with or without context", () => {
    assert.equal(looksLikeSecret(PHRASE), true);
    assert.equal(looksLikeSecret(`restore from: ${PHRASE.replaceAll(" ", ", ")}`), true);
    assert.equal(looksLikeSecret(PHRASE.toUpperCase()), true);
  });

  test("11 words, or a long ordinary request, are not a phrase", () => {
    assert.equal(looksLikeSecret(PHRASE.split(" ").slice(0, 11).join(" ")), false);
    assert.equal(
      looksLikeSecret(
        "please sell a quarter of my link when the price climbs above sixteen dollars and tell me once it is done",
      ),
      false,
    );
  });
});

describe("model resilience", () => {
  const FAST = { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 };
  const request = (signal = new AbortController().signal): ModelRequest => ({
    system: "s",
    messages: [],
    tools: [],
    signal,
  });
  const ok = { text: "ok", toolCalls: [], usage: null, modelId: "m" };

  function failing(errors: Error[], id = "m"): Model & { calls: number } {
    const model = {
      id,
      calls: 0,
      complete() {
        const error = errors[model.calls++];
        return error ? Promise.reject(error) : Promise.resolve({ ...ok, modelId: id });
      },
    };
    return model;
  }

  test("retry: transient errors are retried up to the limit", async () => {
    const model = failing([new ModelError("rate_limited", "429"), new ModelError("server", "500")]);
    assert.equal((await withRetry(model, FAST).complete(request())).text, "ok");
    assert.equal(model.calls, 3);

    const always = failing(Array.from({ length: 5 }, () => new ModelError("network", "down")));
    await assert.rejects(withRetry(always, FAST).complete(request()), /down/);
    assert.equal(always.calls, 3, "1 try + 2 retries");
  });

  test("fallback: used only when the primary fails, and the response names the model that answered", async () => {
    const primary = failing([]);
    const backup = failing([], "backup");
    assert.equal((await withFallback(primary, backup).complete(request())).modelId, "m");
    assert.equal(backup.calls, 0);

    const broken = failing([new ModelError("server", "500")]);
    assert.equal((await withFallback(broken, backup).complete(request())).modelId, "backup");
  });

  test("createModel: OpenAI wire, usage, Retry-After, then fallback endpoint", async () => {
    const hits: string[] = [];
    let primaryCalls = 0;
    const fetchStub: typeof fetch = (input) => {
      const url = input instanceof Request ? input.url : input.toString();
      hits.push(url);
      if (url.startsWith("https://primary.test")) {
        primaryCalls++;
        return Promise.resolve(new Response("busy", { status: 429, headers: { "retry-after": "0" } }));
      }
      return Promise.resolve(
        Response.json({
          model: "small-1",
          choices: [
            {
              message: {
                content: "hi",
                tool_calls: [{ id: "c1", type: "function", function: { name: "get_pool", arguments: "{}" } }],
              },
            },
          ],
          usage: { prompt_tokens: 11, completion_tokens: 3 },
        }),
      );
    };
    const model = createModel(
      {
        primary: { baseUrl: "https://primary.test/v1", apiKey: "k1", model: "big-1" },
        fast: null,
        fallback: { baseUrl: "https://backup.test/v1/", apiKey: "k2", model: "small-1" },
        maxRetries: 1,
      },
      undefined,
      fetchStub,
    );
    const response = await model.complete(request());
    assert.equal(primaryCalls, 2, "primary tried, then retried once after Retry-After");
    assert.equal(hits.at(-1), "https://backup.test/v1/chat/completions");
    assert.deepEqual(response, {
      text: "hi",
      toolCalls: [{ id: "c1", name: "get_pool", arguments: "{}" }],
      usage: { inputTokens: 11, outputTokens: 3 },
      modelId: "small-1",
    });
  });
});
