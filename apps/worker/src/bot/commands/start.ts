import { formatEther, formatUnits } from "viem";

import { md } from "@perch/channels";
import { errorMessage } from "@perch/common";
import { ICON, txLink, usdcPerLink } from "@perch/services/orders";
import { dripAllowed, dripCompleted, dripOnce, ensureWallet } from "@perch/services/wallets";
import { readTestPool } from "@perch/uniswap";

import { TEXT } from "../copy.ts";
import { firstOrderText } from "../guide.ts";
import { say } from "../respond.ts";
import type { BotDeps, UserMessage } from "../types.ts";
import { walletCard } from "../wallet-card.ts";

/** Creates (or shows) the user's wallet, then funds it once if the faucet is on. */
export async function startCommand(deps: BotDeps, message: UserMessage): Promise<void> {
  const wallet = await ensureWallet(deps.db, deps.wallets, message.userId);
  deps.logger.info("wallet ready", { user: message.userId, address: wallet.address, created: wallet.created });
  const intro = wallet.created ? TEXT.walletCreated : TEXT.walletExisting;
  await say(deps, message, md.paragraphs(intro, await walletCard(deps.client, wallet.address)));

  const { faucet } = deps;
  if (!faucet.enabled) return say(deps, message, TEXT.fundManually);
  if (await dripCompleted(deps.db, faucet, message.userId)) return;
  if (!(await dripAllowed(deps.db, message.userId))) return say(deps, message, TEXT.faucetDailyLimit);
  await say(
    deps,
    message,
    md.lines(
      md.title(ICON.waiting, "Sending you test funds"),
      `${formatEther(faucet.eth)} ETH for gas and ${formatUnits(faucet.link, 18)} LINK. About a minute.`,
    ),
  );
  try {
    const drip = await dripOnce(deps, faucet, message.userId, wallet.address);
    const links = [
      txLink(`ETH ${drip.eth.status}`, drip.eth.hash),
      drip.link && txLink(`LINK ${drip.link.status}`, drip.link.hash),
    ];
    const sent = md.lines(
      md.title(ICON.done, "Test funds sent"),
      `View on Etherscan: ${links.filter(Boolean).join(" · ")}`,
    );
    await say(deps, message, md.paragraphs(sent, await walletCard(deps.client, wallet.address)));
  } catch (error) {
    deps.logger.warn("drip failed", { user: message.userId, error: errorMessage(error) });
    return say(deps, message, TEXT.dripFailed);
  }
  await suggestFirstOrder(deps, message);
}

/** Once funded, the first thing to try, priced from the pool. Skipped if the pool can't be read. */
async function suggestFirstOrder(deps: BotDeps, message: UserMessage): Promise<void> {
  const pool = await readTestPool(deps.client).catch(() => null);
  if (!pool) return;
  await say(deps, message, firstOrderText(Number(usdcPerLink(pool.sqrtPriceX96)), deps.operator !== null));
}
