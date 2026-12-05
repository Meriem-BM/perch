// Input processors: run on every user message before it is stored or shown to a model.

import type { InputProcessor } from "@perch/core";

import { INPUT_LIMIT } from "../turn/constants.ts";
import { REPLIES } from "../turn/replies.ts";
import { looksLikeSecret } from "./secrets.ts";

export type InputContext = { userId: bigint };

/** Collapses whitespace; an empty message is rejected. */
export const normalizeWhitespace: InputProcessor<InputContext> = {
  name: "normalize_whitespace",
  process(text) {
    const normalized = text.replace(/\s+/g, " ").trim();
    return normalized
      ? { action: "continue", text: normalized }
      : { action: "reject", reply: REPLIES.inputEmpty, reason: "empty" };
  },
};

/** One turn handles one short request. */
export const lengthLimit: InputProcessor<InputContext> = {
  name: "length_limit",
  process(text) {
    return text.length <= INPUT_LIMIT
      ? { action: "continue", text }
      : { action: "reject", reply: REPLIES.inputTooLong, reason: `over ${INPUT_LIMIT} characters` };
  },
};

/** A pasted private key or recovery phrase is refused and never stored or sent to a model. */
export const secretGuard: InputProcessor<InputContext> = {
  name: "secret_guard",
  process(text) {
    return looksLikeSecret(text)
      ? { action: "reject", reply: REPLIES.secretShared, reason: "wallet secret in message" }
      : { action: "continue", text };
  },
};

/** In order: cheap normalization first, then the checks. */
export const inputProcessors: readonly InputProcessor<InputContext>[] = [normalizeWhitespace, lengthLimit, secretGuard];
