import { appButton } from "@perch/services/orders";
import { walletAddressOf } from "@perch/services/wallets";

import { TEXT } from "../copy.ts";
import { say } from "../respond.ts";
import type { BotDeps, UserMessage } from "../types.ts";
import { walletCard } from "../wallet-card.ts";

export async function walletCommand(deps: BotDeps, message: UserMessage): Promise<void> {
  const address = await walletAddressOf(deps.db, message.userId);
  if (!address) return say(deps, message, TEXT.noWallet);
  await say(deps, message, await walletCard(deps.client, address), [appButton("wallet")]);
}
