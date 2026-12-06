import { chatCommand } from "./commands/chat.ts";
import { linkCommand } from "./commands/link.ts";
import { startCommand } from "./commands/start.ts";
import { statusCommand } from "./commands/status.ts";
import { testPriceCommand } from "./commands/test-price.ts";
import { walletCommand } from "./commands/wallet.ts";
import { HELP } from "./copy.ts";
import { say } from "./respond.ts";
import type { BotDeps, UserMessage } from "./types.ts";

/** "/start@PerchBot arg" -> { command: "/start", argument: "arg" } */
export function parseCommand(text: string): { command: string; argument: string | undefined } {
  const [first = "", second] = text.trim().split(/\s+/);
  return { command: first.toLowerCase().replace(/@\w+$/, ""), argument: second };
}

export async function handleMessage(deps: BotDeps, message: UserMessage): Promise<void> {
  const { command, argument } = parseCommand(message.text);
  switch (command) {
    case "/start":
      return startCommand(deps, message);
    case "/wallet":
      return walletCommand(deps, message);
    case "/link":
      return linkCommand(deps, message, argument);
    case "/status":
      return statusCommand(deps, message);
    case "/help":
      return say(deps, message, HELP);
    case "/testprice":
      return testPriceCommand(deps, message, argument);
    default:
      if (command.startsWith("/")) return say(deps, message, HELP);
      return chatCommand(deps, message);
  }
}
