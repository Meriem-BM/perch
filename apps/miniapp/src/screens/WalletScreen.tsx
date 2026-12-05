// Screen (b): the wallet and everything the user did, with results.

import { ArrowLeftRight, Check, Copy, Crosshair, Droplets, ExternalLink, ShieldCheck } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { HistoryItem } from "@perch/worker/miniapp-contract";

import { useMe } from "../api.ts";
import {
  Card,
  Failed,
  Loading,
  Message,
  Pill,
  shortTime,
  TokenBadge,
  type TokenSymbol,
  toneOf,
} from "../components/ui.tsx";

const KIND: Record<HistoryItem["kind"], { icon: ReactNode; tone: string }> = {
  swap: { icon: <ArrowLeftRight size={18} />, tone: "" },
  stop: { icon: <ShieldCheck size={18} />, tone: "warm" },
  limit: { icon: <Crosshair size={18} />, tone: "" },
  liquidity: { icon: <Droplets size={18} />, tone: "up" },
};

export function WalletScreen() {
  const me = useMe();
  const [copied, setCopied] = useState(false);
  if (me.isPending) return <Loading />;
  if (me.isError) return <Failed error={me.error} />;
  const { wallet, history, feesEarned } = me.data;
  if (!wallet) return <Message title="No wallet yet">Send /start to Perch in chat to create one.</Message>;

  const copy = () => {
    void navigator.clipboard.writeText(wallet.address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  const tokens: { symbol: TokenSymbol; amount: string; note: string }[] = [
    { symbol: "LINK", amount: wallet.link, note: "Chainlink" },
    { symbol: "USDC", amount: wallet.usdc, note: "USD Coin" },
    { symbol: "ETH", amount: wallet.eth, note: "For gas" },
  ];

  return (
    <div className="screen">
      <section className="card">
        <span className="hero-kicker">Your Perch wallet, Sepolia testnet</span>
        <button type="button" className="address" onClick={copy} aria-label="Copy wallet address">
          <code>{wallet.address}</code>
          {copied ? <Check size={18} color="var(--up)" /> : <Copy size={18} color="var(--hint)" />}
        </button>
        <div className="list" style={{ marginTop: 6 }}>
          {tokens.map((token) => (
            <div className="list-item" key={token.symbol}>
              <TokenBadge symbol={token.symbol} />
              <div className="grow">
                <div className="item-title">{token.symbol}</div>
                <div className="item-sub">{token.note}</div>
              </div>
              <div className="item-end num" style={{ fontSize: 17, fontWeight: 600 }}>
                {token.amount}
              </div>
            </div>
          ))}
        </div>
        <a className="link-row" href={wallet.explorerUrl} target="_blank" rel="noreferrer">
          View on Etherscan
          <ExternalLink size={15} />
        </a>
      </section>

      <Card
        title="History"
        note={`Trading fees earned in total: ${feesEarned.usdc} USDC + ${feesEarned.link} LINK. The key is held by Turnkey, never by Perch.`}
      >
        {history.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            Your swaps, orders and positions show up here once they run.
          </p>
        ) : (
          <div className="list">
            {history.map((item) => (
              <HistoryRow key={`${item.kind}-${item.id}`} item={item} />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function HistoryRow({ item }: { item: HistoryItem }) {
  const kind = KIND[item.kind];
  const body = (
    <>
      <span className={`icon-tile ${kind.tone}`}>{kind.icon}</span>
      <div className="grow">
        <div className="item-title">{item.title}</div>
        <div className="item-sub">{item.result}</div>
      </div>
      <div className="item-end">
        {item.vsPlan && <Pill tone={toneOf(item.vsPlan)}>{item.vsPlan}%</Pill>}
        {item.when && <div className="item-sub">{shortTime(item.when)}</div>}
      </div>
    </>
  );
  return item.txUrl ? (
    <a className="list-item" href={item.txUrl} target="_blank" rel="noreferrer">
      {body}
    </a>
  ) : (
    <div className="list-item">{body}</div>
  );
}
