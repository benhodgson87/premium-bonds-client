import { PremiumBondsError } from "./errors.js";
import { comparePrizes, totalPence, type ParsedPrize, type ParsedResult } from "./response.js";
import type {
  Check,
  LookupOptions,
  Prize,
  PrizesResult,
  SuccessfulCheck,
  ThisMonthsDrawResult,
  LastSixMonthsResult,
  UnclaimedPrizesResult,
} from "./types.js";

function datedPrize({ bondNumber, amountPence, drawMonth }: Prize): Prize {
  return { bondNumber, amountPence, drawMonth };
}

function summary(result: ParsedResult, options: LookupOptions): SuccessfulCheck {
  return {
    status: result.status,
    retrievedAt: result.retrievedAt,
    ...(options.includeRaw && { raw: result.raw }),
  };
}

export function formatThisMonthsDraw(
  result: ParsedResult,
  options: LookupOptions,
): ThisMonthsDrawResult {
  return {
    ...summary(result, options),
    drawMonth: result.prizes[0]?.drawMonth ?? null,
    prizes: result.prizes.map(({ bondNumber, amountPence }) => ({ bondNumber, amountPence })),
    totalPence: result.totalPence,
  };
}

export function formatLastSixMonths(
  result: ParsedResult,
  options: LookupOptions,
): LastSixMonthsResult {
  return {
    ...summary(result, options),
    prizes: result.prizes.map(datedPrize),
    totalPence: result.totalPence,
  };
}

export function formatUnclaimedPrizes(
  result: ParsedResult,
  options: LookupOptions,
): UnclaimedPrizesResult {
  return {
    retrievedAt: result.retrievedAt,
    ...(options.includeRaw && { raw: result.raw }),
    prizes: result.prizes.map((p) => ({ ...datedPrize(p), isListedAsUnclaimed: true })),
    totalPence: result.totalPence,
  };
}

type Source = keyof PrizesResult["checks"];
interface Entry {
  source: Source;
  prize: ParsedPrize;
}

function checkSummary(outcome: PromiseSettledResult<ParsedResult>, options: LookupOptions): Check {
  if (outcome.status === "fulfilled") {
    return { ...summary(outcome.value, options), status: "OK" };
  }
  const error: unknown = outcome.reason;
  if (!(error instanceof PremiumBondsError)) {
    throw error;
  }
  return {
    status: "ERROR",
    error: {
      code: error.code,
      ...(error.httpStatus !== undefined && { httpStatus: error.httpStatus }),
    },
  };
}

export function formatPrizes(
  outcomes: PromiseSettledResult<ParsedResult>[],
  options: LookupOptions,
): PrizesResult {
  if (outcomes.every((check) => check.status === "rejected")) {
    throw new AggregateError(
      outcomes.map((check) => check.reason),
      "All NS&I lookups failed",
    );
  }

  const sources = ["thisMonth", "lastSixMonths", "unclaimed"] as const;
  const checks = {
    thisMonth: checkSummary(outcomes[0]!, options),
    lastSixMonths: checkSummary(outcomes[1]!, options),
    unclaimed: checkSummary(outcomes[2]!, options),
  };
  // Resolve date precision only among records for the same bond and amount.
  const groups = new Map<string, Entry[]>();
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status !== "fulfilled") {
      continue;
    }
    for (const prize of outcome.value.prizes) {
      const key = JSON.stringify([prize.bondNumber, prize.amountPence]);
      const entries = groups.get(key) ?? [];
      entries.push({ source: sources[index]!, prize });
      groups.set(key, entries);
    }
  }

  const prizes: PrizesResult["prizes"] = [];
  for (const entries of groups.values()) {
    const draws = new Map<string, Entry[]>();
    for (const entry of entries) {
      const { source, prize } = entry;
      let key = prize.drawDate ?? prize.drawMonth;
      if (!key) {
        key = JSON.stringify([source, prize.deduplicationKey]);
      } else if (!prize.drawDate) {
        const days = new Set(
          entries
            .filter((e) => e.prize.drawMonth === key && e.prize.drawDate)
            .map((e) => e.prize.drawDate!),
        );
        if (days.size === 1) {
          key = [...days][0]!;
        }
      }
      const matches = draws.get(key) ?? [];
      matches.push(entry);
      draws.set(key, matches);
    }

    for (const matches of draws.values()) {
      const prize = matches[0]!.prize;
      const membership = (source: Source): boolean | null => {
        if (matches.some((entry) => entry.source === source)) {
          return true;
        }
        if (checks[source].status === "ERROR") {
          return null;
        }
        const ambiguous = entries.some(
          (e) =>
            e.source === source &&
            (!prize.drawMonth ||
              !e.prize.drawMonth ||
              (prize.drawMonth === e.prize.drawMonth && (!prize.drawDate || !e.prize.drawDate))),
        );
        return ambiguous ? null : false;
      };
      prizes.push({
        ...datedPrize(prize),
        isThisMonthsDraw: membership("thisMonth"),
        isListedAsUnclaimed: membership("unclaimed"),
      });
    }
  }
  return { prizes: prizes.sort(comparePrizes), totalPence: totalPence(prizes), checks };
}
