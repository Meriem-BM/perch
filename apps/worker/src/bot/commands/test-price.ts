import { md } from "@perch/channels";
import { ICON, txLink } from "@perch/services/orders";
import { MoveError, movePrice } from "@perch/services/price-mover";

import { TEXT } from "../copy.ts";
import { say } from "../respond.ts";
import type { BotDeps, UserMessage } from "../types.ts";

/** /testprice 16.05: moves the test pool with a real swap from the operator wallet (testnet only). */
export async function testPriceCommand(deps: BotDeps, message: UserMessage, target: string | undefined): Promise<void> {
  if (!deps.operator) return say(deps, message, TEXT.testPriceDisabled);
  if (!target) return say(deps, message, TEXT.testPriceUsage);
  const key = String(message.userId);
  const wait = deps.testPriceCooldown.left(key);
  if (wait > 0) return say(deps, message, TEXT.testPriceCooldown(Math.ceil(wait / 1000)));
  await say(
    deps,
    message,
    md.lines(
      md.title(ICON.waiting, `Moving LINK toward ${target} USDC`),
      md.italic("A real swap from Perch's operator wallet, testnet only."),
    ),
  );
  try {
    const moved = await movePrice(deps, deps.operator, target);
    deps.testPriceCooldown.mark(key);
    await say(
      deps,
      message,
      md.lines(
        md.title("📊", `LINK moved from ${moved.before} to ${moved.after} USDC`),
        txLink("View on Etherscan", moved.hash),
      ),
    );
  } catch (error) {
    if (error instanceof MoveError) return say(deps, message, error.message);
    deps.testPriceCooldown.mark(key); // a transaction may have gone out
    throw error;
  }
}
