import type { ErrorCode } from "./errors.js";
import type { RawResponse } from "./response.js";

export const WIN = "WIN";
export const NO_WIN = "NO_WIN";

export type PrizeStatus = typeof WIN | typeof NO_WIN;

export interface LookupOptions {
  includeRaw?: boolean;
}

export interface BondPrize {
  bondNumber: string;
  amountPence: number;
}

export interface Prize extends BondPrize {
  drawMonth: string | null;
}

export interface MergedPrize extends Prize {
  isThisMonthsDraw: boolean | null;
  isListedAsUnclaimed: boolean | null;
}

export interface SuccessfulCheck {
  status: PrizeStatus;
  retrievedAt: string;
  raw?: RawResponse;
}

export interface FailedCheck {
  status: "ERROR";
  error: { code: ErrorCode; httpStatus?: number };
}

export type Check = (Omit<SuccessfulCheck, "status"> & { status: "OK" }) | FailedCheck;

export interface PrizesResult {
  prizes: MergedPrize[];
  totalPence: number;
  checks: { thisMonth: Check; lastSixMonths: Check; unclaimed: Check };
}

export interface ThisMonthsDrawResult extends SuccessfulCheck {
  drawMonth: string | null;
  prizes: BondPrize[];
  totalPence: number;
}

export interface LastSixMonthsResult extends SuccessfulCheck {
  prizes: Prize[];
  totalPence: number;
}

export interface UnclaimedPrizesResult extends Omit<SuccessfulCheck, "status"> {
  prizes: (Prize & { isListedAsUnclaimed: true })[];
  totalPence: number;
}

export const checkModes = ["this_month", "last_six_month", "unclaimed_prize"] as const;

export type CheckMode = (typeof checkModes)[number];

export interface ClientOptions {
  holderNumber: string;
  endpoint?: string;
  timeoutMs?: number;

  /** Minimum start-to-start spacing per client instance; default 250 ms. */
  minIntervalMs?: number;
  fetch?: typeof globalThis.fetch;
}
