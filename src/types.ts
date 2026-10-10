import type { RawPrize, RawResponse } from "./response.js";

export const checkModes = ["this_month", "last_six_month", "unclaimed_prize"] as const;

export type CheckMode = (typeof checkModes)[number];

export interface Prize {
  bondNumber: string;
  amountPence: number;
  amount: number;

  /** ISO calendar date only when the raw date is unambiguous; otherwise null. */
  drawDate: string | null;

  /** ISO year-month when the draw month is unambiguous, without inventing a day. */
  drawMonth: string | null;
  raw: RawPrize;

  /** Stable normalized-record identity; different amounts on the same bond/draw stay distinct. */
  deduplicationKey: string;
}

export interface Result {
  mode: CheckMode;
  holderNumber: string;
  status: "no_win" | "win";
  prizes: Prize[];
  totalPrizeValue: number;
  totalPrizeValuePence: number;
  retrievedAt: string;
  raw: RawResponse;
}

export interface ClientOptions {
  holderNumber: string;
  endpoint?: string;
  timeoutMs?: number;

  /** Minimum start-to-start spacing per client instance; default 5 seconds. */
  minIntervalMs?: number;
  fetch?: typeof globalThis.fetch;
}
