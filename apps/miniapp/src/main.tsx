import "@fontsource-variable/manrope";
import "./styles.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { init, isTMA, miniApp, swipeBehavior, themeParams, viewport } from "@tma.js/sdk-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";

/**
 * Hooks into Telegram: light or dark from the user's theme, full height, no swipe-to-close while
 * reading charts. Never blocks the first render: the viewport finishes in the background, and an
 * SDK failure only costs the styling.
 */
function connectTelegram(): boolean {
  if (!isTMA()) return false;
  try {
    init();
    miniApp.mount();
    themeParams.mount();
    themeParams.bindCssVars();
    miniApp.bindCssVars();
    if (swipeBehavior.isSupported()) {
      swipeBehavior.mount();
      swipeBehavior.disableVertical();
    }
    void viewport
      .mount()
      .then(() => {
        viewport.bindCssVars();
        viewport.expand();
      })
      .catch(() => undefined);
    applyScheme();
    paintTelegramBars();
    miniApp.ready();
  } catch (error) {
    console.warn("Telegram SDK setup failed", error);
    themeFromLaunchUrl();
    applyScheme();
  }
  return true;
}

/** Perch uses Uniswap's palette in light or dark, whichever the user's Telegram theme is. */
function applyScheme(): void {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--tg-theme-bg-color").trim();
  const dark = bg ? luminance(bg) < 0.5 : window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** Telegram's header, background and bottom bar in the app's own background color. */
function paintTelegramBars(): void {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() as `#${string}`;
  if (!bg.startsWith("#")) return;
  if (miniApp.setHeaderColor.isAvailable()) miniApp.setHeaderColor(bg);
  if (miniApp.setBgColor.isAvailable()) miniApp.setBgColor(bg);
  if (miniApp.setBottomBarColor.isAvailable()) miniApp.setBottomBarColor(bg);
}

/** Relative brightness of a #rrggbb color, 0 to 1. */
function luminance(hex: string): number {
  const value = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
  const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** Fallback when the SDK can't start: Telegram also passes the theme in the launch URL. */
function themeFromLaunchUrl(): void {
  try {
    const raw = new URLSearchParams(window.location.hash.slice(1)).get("tgWebAppThemeParams");
    const theme = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    for (const [key, value] of Object.entries(theme)) {
      if (typeof value === "string")
        document.documentElement.style.setProperty(`--tg-theme-${key.replaceAll("_", "-")}`, value);
    }
  } catch {
    // keep the built-in colors
  }
}

const inTelegram = connectTelegram();
const root = document.getElementById("root");
if (!root) throw new Error("no #root");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: 1 } } })}>
      <App inTelegram={inTelegram} />
    </QueryClientProvider>
  </StrictMode>,
);
