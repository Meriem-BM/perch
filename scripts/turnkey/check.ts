// Verifies the Turnkey setup without sending anything on chain.
//   pnpm turnkey:check                 key is non-root, wallets readable, faucet wallet found
//   pnpm turnkey:check --policy-test   also asks Turnkey to SIGN (never broadcast) two transactions
//                                      from the faucet wallet: one the policies must deny, one they
//                                      must allow. Uses at most 1 billable signature.

import { encodeFunctionData, getAddress, parseEther } from "viem";
import { sepolia } from "viem/chains";

import { errorMessage } from "@perch/common";
import { faucetConfig, turnkeyConfig } from "@perch/config";
import { erc20Abi } from "@perch/contracts";
import { turnkeyWallets } from "@perch/turnkey";
import { TOKENS, UNISWAP } from "@perch/uniswap";

import { hasFlag } from "../lib/cli.ts";

const turnkey = turnkeyWallets(turnkeyConfig());
const { userId } = await turnkey.assertNotRoot();
console.log(`ok: API user ${userId} is not in the root quorum`);

const faucet = faucetConfig();
if (!faucet.enabled) {
  console.log("faucet disabled (FAUCET_ENABLED=false); skipping faucet checks");
  process.exit(0);
}
const account = await turnkey.provider.account(faucet.address);
console.log(`ok: faucet wallet ${account.address} is visible to the API user`);
if (!hasFlag("policy-test")) process.exit(0);

const base = {
  chainId: sepolia.id,
  nonce: 0,
  gas: 100_000n,
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
  type: "eip1559",
} as const;
try {
  await account.signTransaction({
    ...base,
    to: getAddress("0x000000000000000000000000000000000000dEaD"),
    value: parseEther("1"),
  });
  console.error(
    "FAIL: Turnkey signed a 1 ETH transfer to 0x...dEaD. Policies are too loose. Fix them before going live.",
  );
  process.exit(1);
} catch (error) {
  console.log(`ok: 1 ETH to 0x...dEaD was refused (${errorMessage(error).slice(0, 160)})`);
}
await account.signTransaction({
  ...base,
  to: TOKENS.LINK.address,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [UNISWAP.positionManager, 0n] }),
});
console.log("ok: LINK approve(positionManager, 0) was signed (not broadcast)");
