import type { Address, PublicClient } from "viem";

import { addressUrl } from "@perch/chain";
import { md } from "@perch/channels";
import { formatAmount } from "@perch/common";
import { readBalances } from "@perch/services/wallets";
import { TOKENS } from "@perch/uniswap";

export async function walletCard(client: PublicClient, address: Address): Promise<string> {
  const balances = await readBalances(client, address);
  return md.paragraphs(
    md.title("👛", "Your wallet"),
    md.lines(md.code(address), md.link("View on Etherscan", addressUrl(address))),
    md.lines(
      md.field("LINK", formatAmount(balances.link, TOKENS.LINK.decimals)),
      md.field("USDC", formatAmount(balances.usdc, TOKENS.USDC.decimals)),
      md.field("ETH", `${formatAmount(balances.eth, 18)} (for gas)`),
    ),
    md.footer("Sepolia testnet", `block ${balances.blockNumber}`),
  );
}
