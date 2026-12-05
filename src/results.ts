import { PremiumBondsError } from "./errors.js";
import { comparePrizes, sumPrizePence, type ParsedPrize, type ParsedResult } from "./response.js";
import type {
  Check,
  LastSixMonthsResult,
  LookupOptions,
  Prize,
  PrizesResult,
  ThisMonthsDrawResult,
  UnclaimedPrizesResult,
} from "./types.js";

function formatDatedPrize({ bondNumber, amountPence, drawMonth }: Prize): Prize {
  return { bondNumber, amountPence, drawMonth };
}

function responseDetails(result: ParsedResult, options: LookupOptions) {
  return {
    retrievedAt: result.retrievedAt,
    ...(options.includeRaw && { raw: result.raw }),
  };
}

export function formatThisMonthsDraw(
  result: ParsedResult,
  options: LookupOptions,
): ThisMonthsDrawResult {
  return {
    status: result.status,
    ...responseDetails(result, options),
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
    status: result.status,
    ...responseDetails(result, options),
    prizes: result.prizes.map(formatDatedPrize),
    totalPence: result.totalPence,
  };
}

export function formatUnclaimedPrizes(
  result: ParsedResult,
  options: LookupOptions,
): UnclaimedPrizesResult {
  return {
    ...responseDetails(result, options),
    prizes: result.prizes.map((prize) => ({
      ...formatDatedPrize(prize),
      isListedAsUnclaimed: true,
    })),
    totalPence: result.totalPence,
  };
}

type LookupSource = keyof PrizesResult["checks"];

interface LookupPrize {
  source: LookupSource;
  prize: ParsedPrize;
}

function formatCheckOutcome(
  outcome: PromiseSettledResult<ParsedResult>,
  options: LookupOptions,
): Check {
  if (outcome.status === "fulfilled") {
    return { status: "OK", ...responseDetails(outcome.value, options) };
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
  outcomes: [
    thisMonth: PromiseSettledResult<ParsedResult>,
    lastSixMonths: PromiseSettledResult<ParsedResult>,
    unclaimed: PromiseSettledResult<ParsedResult>,
  ],
  options: LookupOptions,
): PrizesResult {
  const failures = outcomes.filter((outcome) => outcome.status === "rejected");
  if (failures.length === outcomes.length) {
    throw new AggregateError(
      failures.map((failure) => failure.reason),
      "All NS&I lookups failed",
    );
  }

  const [thisMonth, lastSixMonths, unclaimed] = outcomes;
  const checks = {
    thisMonth: formatCheckOutcome(thisMonth, options),
    lastSixMonths: formatCheckOutcome(lastSixMonths, options),
    unclaimed: formatCheckOutcome(unclaimed, options),
  };
  const lookups = [
    ["thisMonth", thisMonth],
    ["lastSixMonths", lastSixMonths],
    ["unclaimed", unclaimed],
  ] as const;

  // Match draws only among records for the same bond and amount.
  const prizesByBondAndAmount = new Map<string, LookupPrize[]>();
  for (const [source, outcome] of lookups) {
    if (outcome.status !== "fulfilled") {
      continue;
    }

    for (const prize of outcome.value.prizes) {
      const bondAndAmount = JSON.stringify([prize.bondNumber, prize.amountPence]);
      const entries = prizesByBondAndAmount.get(bondAndAmount) ?? [];
      entries.push({ source, prize });
      prizesByBondAndAmount.set(bondAndAmount, entries);
    }
  }

  const prizes: PrizesResult["prizes"] = [];
  for (const entries of prizesByBondAndAmount.values()) {
    const prizesByDraw = new Map<string, LookupPrize[]>();
    for (const entry of entries) {
      const { source, prize } = entry;
      let drawKey = prize.drawDate ?? prize.drawMonth;
      if (!drawKey) {
        drawKey = JSON.stringify([source, prize.deduplicationKey]);
      } else if (!prize.drawDate) {
        const days = new Set(
          entries.flatMap(({ prize: candidate }) =>
            candidate.drawMonth === drawKey && candidate.drawDate ? [candidate.drawDate] : [],
          ),
        );
        if (days.size === 1) {
          drawKey = [...days][0]!;
        }
      }
      const matches = prizesByDraw.get(drawKey) ?? [];
      matches.push(entry);
      prizesByDraw.set(drawKey, matches);
    }

    for (const matches of prizesByDraw.values()) {
      const prize = matches[0]!.prize;
      const lookupMembership = (source: LookupSource): boolean | null => {
        if (matches.some((entry) => entry.source === source)) {
          return true;
        }
        if (checks[source].status === "ERROR") {
          return null;
        }
        const ambiguous = entries.some(
          ({ source: candidateSource, prize: candidate }) =>
            candidateSource === source &&
            (!prize.drawMonth ||
              !candidate.drawMonth ||
              (prize.drawMonth === candidate.drawMonth &&
                (!prize.drawDate || !candidate.drawDate))),
        );
        return ambiguous ? null : false;
      };
      prizes.push({
        ...formatDatedPrize(prize),
        isThisMonthsDraw: lookupMembership("thisMonth"),
        isListedAsUnclaimed: lookupMembership("unclaimed"),
      });
    }
  }

  return { prizes: prizes.sort(comparePrizes), totalPence: sumPrizePence(prizes), checks };
}
