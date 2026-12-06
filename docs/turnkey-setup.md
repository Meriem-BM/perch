# Turnkey setup

One time, in the Turnkey dashboard. Perch's server must use a **non-root** API user: Turnkey's root quorum bypasses every policy, so a root key on the server would make the policies below decorative. `pnpm worker`, `pnpm handoff` and `pnpm turnkey:check` refuse to run with a root key.

## 1. Organization and root user

Sign up at app.turnkey.com. You (with your passkey) are the root user. Keep it that way: the root credential never goes on the server.

## 2. Backend API user (non-root)

1. Users -> Add user, name `perch-backend`, API access only, **not** in the root quorum.
2. Give it an API key (P-256). Generate it in the dashboard flow or with the Turnkey CLI. Copy the public key, private key, and organization ID into `.env`:
   `TURNKEY_ORGANIZATION_ID`, `TURNKEY_API_PUBLIC_KEY`, `TURNKEY_API_PRIVATE_KEY`.
3. Note the user ID of `perch-backend` (shown in the dashboard; `pnpm turnkey:check` also prints it).

## 3. Faucet wallet

1. Wallets -> Create wallet, name `perch-faucet`, one Ethereum account (default path `m/44'/60'/0'/0/0`).
2. Put its address in `.env` as `FAUCET_ADDRESS` and set `FAUCET_ENABLED=true` when ready.
3. Fund it from MetaMask with Sepolia ETH, and LINK from faucets.chain.link. With the defaults (0.01 ETH + 1 LINK per user), 0.3 ETH and 25 LINK cover about 25 users.
4. Note its wallet ID.

## 4. Policies

Policies deny by default for non-root users; these four allow only what Perch needs (the free plan allows five). Replace `<API_USER_ID>` and `<FAUCET_WALLET_ID>`.

**A. Create wallets** (one per Telegram user):

```json
{
  "policyName": "perch-backend may create wallets",
  "effect": "EFFECT_ALLOW",
  "consensus": "approvers.any(user, user.id == '<API_USER_ID>')",
  "condition": "activity.type == 'ACTIVITY_TYPE_CREATE_WALLET'",
  "notes": ""
}
```

**B. Sign only Uniswap and test-token calls on Sepolia, with no ETH value:**

```json
{
  "policyName": "perch-backend may sign Uniswap and test-token calls on Sepolia",
  "effect": "EFFECT_ALLOW",
  "consensus": "approvers.any(user, user.id == '<API_USER_ID>')",
  "condition": "activity.action == 'SIGN' && eth.tx.chain_id == 11155111 && eth.tx.value == 0 && eth.tx.to in ['0x1238536071E1c677A632429e3655c799b22cDA52', '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E', '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', '0x779877A7B0D9E8603169DdbD7836e478b4624789']",
  "notes": "NonfungiblePositionManager, SwapRouter02, USDC, LINK"
}
```

**C. Faucet wallet may send small ETH amounts on Sepolia:**

```json
{
  "policyName": "perch-faucet may send up to 0.05 ETH on Sepolia",
  "effect": "EFFECT_ALLOW",
  "consensus": "approvers.any(user, user.id == '<API_USER_ID>')",
  "condition": "activity.action == 'SIGN' && wallet.id == '<FAUCET_WALLET_ID>' && eth.tx.chain_id == 11155111 && eth.tx.value <= 50000000000000000 && eth.tx.data == '0x'",
  "notes": ""
}
```

**D. Worker and admin wallets may write perch.eth's resolver:**

perch.eth's own resolver has a fixed address, `0xf502C652810914F3402b1af04a554436d06CAeEe`: the factory
derives it from the owner address and a fixed salt (`pnpm ens:setup` prints it). The resolver itself
decides who may write which record, so this policy only limits the destination.

```json
{
  "policyName": "perch-ens-resolver",
  "effect": "EFFECT_ALLOW",
  "consensus": "approvers.any(user, user.id == '<API_USER_ID>')",
  "condition": "activity.action == 'SIGN' && eth.tx.chain_id == 11155111 && eth.tx.value == 0 && eth.tx.to == '0xf502C652810914F3402b1af04a554436d06CAeEe'",
  "notes": ""
}
```

Workers close positions as the position's approved operator. Those calls go to the position manager,
which Policy B already allows.

## 5. ENS wallets

Create these in the dashboard, one Ethereum account each, path `m/44'/60'/0'/0/0`. The policies above already cover them.

| Wallet                 | Role                                                                                       | Needs                  |
| ---------------------- | ------------------------------------------------------------------------------------------ | ---------------------- |
| `perch-admin`          | Holds the text-record admin role on perch.eth's resolver; grants and revokes worker rights | about 0.02 Sepolia ETH |
| `perch-worker-primary` | The primary worker's signer: publishes its URL, closes positions                           | about 0.02 Sepolia ETH |
| `perch-worker-backup`  | The backup worker's signer                                                                 | about 0.02 Sepolia ETH |

Put `perch-admin`'s address in `ENS_ADMIN_ADDRESS` before `pnpm ens:setup`; the owner's setup
transaction grants it the admin role. A worker's address goes in its own `WORKER_ADDRESS`, and its name (`primary` or `backup`) in `WORKER_NAME`. Perch finds wallets by address, so the dashboard labels are only for you.

## 6. Verify

```sh
pnpm turnkey:check                # non-root key, faucet wallet visible
pnpm turnkey:check --policy-test  # Turnkey must refuse 1 ETH to 0x...dEaD and sign a LINK approve (nothing is broadcast)
```

## Known limits

- Policy B checks the contract address, not calldata. A LINK or USDC `transfer` to any recipient would pass Turnkey; Perch's code only ever sends the calls in the executor. Uploading the ERC-20 ABI to Turnkey would let a policy check the recipient too (later, if time allows).
- The field names (`eth.tx.chain_id`, `eth.tx.data`) come from Turnkey's policy docs as of 2026-12-03. `--policy-test` proves they behave as intended; if the dashboard rejects a policy, check the names against Turnkey's current docs.
- Free plan: 25 signatures per month, then $0.10 per signature. Each transaction Perch sends is one signature; `pnpm handoff <name>` without `--send` prints what a handoff would sign.
