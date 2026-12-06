// Swap and stop-loss button presses, handled by code only. Approve runs a market swap at once or
// arms a stop; Revoke disarms a stop. Every press is checked against the owner and the plan hash.

import { md } from "@perch/channels";
import { appButton, ICON } from "@perch/services/orders";
import {
  arm,
  cancelSwapProposal,
  claimSwapApproval,
  type DecodedSwapAction,
  executeSwap,
  revokeStop,
  swapResultText,
} from "@perch/services/swaps";

import { say } from "./respond.ts";
import type { BotDeps, ButtonPress } from "./types.ts";

export async function handleSwapButton(deps: BotDeps, press: ButtonPress, decoded: DecodedSwapAction): Promise<void> {
  const { action, id: swapId, hashPrefix } = decoded;
  switch (action) {
    case "approve":
      return approve(deps, press, decoded);
    case "cancel": {
      const cancelled = await cancelSwapProposal(deps.db, press.userId, swapId, hashPrefix);
      return say(
        deps,
        press,
        cancelled ? md.lines(md.bold(`Swap #${swapId} cancelled`), "Nothing was sent.") : "There is nothing to cancel.",
      );
    }
    case "revoke": {
      const revoked = await revokeStop(deps.db, press.userId, swapId, hashPrefix);
      return say(
        deps,
        press,
        revoked
          ? md.lines(md.title(ICON.stop, `Stop-loss #${swapId} revoked`), "Nothing will be sold.")
          : `Stop-loss #${swapId} is not armed any more (it ran, expired or was revoked).`,
      );
    }
  }
}

async function approve(
  deps: BotDeps,
  press: ButtonPress,
  { id: swapId, hashPrefix }: DecodedSwapAction,
): Promise<void> {
  const claim = await claimSwapApproval(deps.db, press.userId, swapId, hashPrefix);
  if (!claim.ok) return say(deps, press, claim.message);
  const { swap } = claim;
  if (swap.kind === "stop") {
    await say(
      deps,
      press,
      md.lines(
        md.title(ICON.waiting, `Arming stop-loss #${swap.id}`),
        "Approving Uniswap to swap this amount when the time comes. About a minute.",
      ),
    );
    const result = await arm(deps, swap); // tells the user, with a Revoke button
    if (result.status === "uncertain") await say(deps, press, swapResultText(swap, result));
    return;
  }
  await say(
    deps,
    press,
    md.lines(md.title(ICON.waiting, `Swapping now (#${swap.id})`), "Token approval if needed, then the swap."),
  );
  await say(deps, press, swapResultText(swap, await executeSwap(deps, swap)), [appButton("wallet", "📊 See history")]);
}
