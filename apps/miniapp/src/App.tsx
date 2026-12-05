import { ChartSpline, Crosshair, Wallet } from "lucide-react";
import { useState } from "react";

import { Message } from "./components/ui.tsx";
import { MarketScreen } from "./screens/MarketScreen.tsx";
import { PositionScreen } from "./screens/PositionScreen.tsx";
import { WalletScreen } from "./screens/WalletScreen.tsx";

const TABS = [
  { id: "position", text: "Now", Icon: Crosshair, Screen: PositionScreen },
  { id: "wallet", text: "Wallet", Icon: Wallet, Screen: WalletScreen },
  { id: "market", text: "Market", Icon: ChartSpline, Screen: MarketScreen },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** Buttons in chat open a given tab with ?tab=market and so on. */
function initialTab(): TabId {
  const wanted = new URLSearchParams(window.location.search).get("tab");
  return TABS.find((tab) => tab.id === wanted)?.id ?? "position";
}

export function App({ inTelegram }: { inTelegram: boolean }) {
  const [current, setCurrent] = useState<TabId>(initialTab);
  if (!inTelegram) {
    return (
      <Message title="Open Perch in Telegram">
        This dashboard shows your own data, so it runs inside the Perch bot.
      </Message>
    );
  }
  const { Screen } = TABS.find((tab) => tab.id === current) ?? TABS[0];
  return (
    <>
      <main>
        <Screen />
      </main>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map(({ id, text, Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={id === current ? "page" : undefined}
            onClick={() => setCurrent(id)}
          >
            <Icon size={22} strokeWidth={id === current ? 2.2 : 1.8} />
            {text}
          </button>
        ))}
      </nav>
    </>
  );
}
