// The worker's read-only API. Telegram's signed launch data rides along on every call; the
// worker checks it and answers only with the caller's own data.

import { useQuery } from "@tanstack/react-query";
import { retrieveRawInitData } from "@tma.js/sdk-react";

import type { Market, Me } from "@perch/worker/miniapp-contract";

const REFRESH_MS = 15_000;

class ApiError extends Error {
  override name = "ApiError";
}

async function get<T>(path: string): Promise<T> {
  const initData = retrieveRawInitData();
  if (!initData) throw new ApiError("Open Perch from Telegram to see your data.");
  const response = await fetch(`/api/miniapp/${path}`, { headers: { Authorization: `tma ${initData}` } });
  if (response.status === 401) throw new ApiError("Send /start to Perch in Telegram first, then open this again.");
  if (!response.ok) throw new ApiError("Perch is not reachable right now. Pull down to retry in a moment.");
  return (await response.json()) as T;
}

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => get<Me>("me"), refetchInterval: REFRESH_MS });

export const useMarket = (hours: number) =>
  useQuery({
    queryKey: ["market", hours],
    queryFn: () => get<Market>(`market?hours=${hours}`),
    refetchInterval: REFRESH_MS,
  });
