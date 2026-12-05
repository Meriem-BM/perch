// The system prompt: the persona (prompt/persona.md) plus facts for this conversation.
// PROMPT_VERSION changes whenever the persona or a tool's spec changes, and is recorded with every
// run, so behaviour changes can be traced to prompt changes.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import type { ToolSpec } from "@perch/core";

import { perchTools } from "../tools/all.ts";

export const PERSONA = readFileSync(new URL("./persona.md", import.meta.url), "utf8");

export function promptVersion(persona: string, specs: readonly ToolSpec[]): string {
  return createHash("sha256").update(persona).update(JSON.stringify(specs)).digest("hex").slice(0, 12);
}

export const PROMPT_VERSION = promptVersion(
  PERSONA,
  perchTools.map((tool) => tool.spec),
);

/** Persona plus one fact per line under a heading the persona refers to. */
export function systemPrompt(facts: readonly string[]): string {
  return `${PERSONA.trim()}\n\n## Facts for this conversation\n${facts.map((fact) => `- ${fact}`).join("\n")}`;
}
