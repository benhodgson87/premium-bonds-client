import { z } from "zod";
import { PremiumBondsError, invalid } from "./errors.js";
import type { CheckMode, Prize, Result } from "./types.js";

const historySchema = z
  .object({
    prize: z.string(),
    bond_number: z.string().min(1),
    date: z.string(),
  })
  .passthrough();

const responseSchema = z
  .object({
    status: z.enum(["no_win", "win"]),
    header: z.string(),
    tagline: z.string(),
    holder_number: z.string().min(1),
    history: z.array(historySchema),
  })
  .passthrough();

export type RawPrize = z.infer<typeof historySchema>;

export type RawResponse = z.infer<typeof responseSchema>;

/** Pounds converted to integer pence; no floating point summation or permissive parseFloat. */
export function parsePrizeAmount(value: string): number {
  const clean = value.trim().replace(/^£\s*/, "");

  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(clean)) {
    return invalid("Unsupported prize amount format");
  }

  const [whole = "", fraction = ""] = clean.replaceAll(",", "").split(".");
  const pence = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

  if (!Number.isSafeInteger(pence)) {
    return invalid("Prize amount exceeds safe precision");
  }

  return pence;
}

export function parseDrawDate(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());

  if (!match) {
    return null;
  }

  const iso = value.trim();
  const date = new Date(`${iso}T00:00:00Z`);

  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

const monthNames = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

export function parseDrawMonth(value: string): string | null {
  const clean = value.trim();
  const date = parseDrawDate(clean);

  if (date) {
    return date.slice(0, 7);
  }

  if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(clean)) {
    return clean;
  }

  const match = /^([a-z]+)\s+(\d{4})$/i.exec(clean);

  if (!match) {
    return null;
  }

  const month = monthNames.indexOf(match[1]!.toLowerCase());

  if (month < 0) {
    return null;
  }

  return `${match[2]}-${String(month + 1).padStart(2, "0")}`;
}

const placeholder = (entry: RawPrize) =>
  entry.prize === "0" && entry.bond_number === "0" && entry.date === "";

export function normalizeResponse(
  input: unknown,
  mode: CheckMode,
  holderNumber: string,
  retrievedAt = new Date().toISOString(),
): Result {
  const parsed = responseSchema.safeParse(input);

  if (!parsed.success) {
    return invalid("Unexpected NS&I response schema");
  }

  const raw = parsed.data;

  if (raw.holder_number === "is invalid") {
    throw new PremiumBondsError("invalid_holder", "NS&I rejected the holder number");
  }

  if (raw.holder_number !== holderNumber) {
    return invalid("Response holder number does not match the request");
  }

  if (raw.status === "no_win" && raw.history.some((entry) => !placeholder(entry))) {
    return invalid("No-win response contains unexpected history records");
  }

  const prizes: Prize[] = [];
  const seen = new Set<string>();

  for (const entry of raw.history) {
    if (placeholder(entry)) {
      continue;
    }

    const amountPence = parsePrizeAmount(entry.prize);

    if (
      amountPence <= 0 ||
      entry.bond_number.trim() === "" ||
      entry.bond_number === "0" ||
      !entry.date.trim()
    ) {
      return invalid("Winning record is incomplete or has a nonpositive amount");
    }

    const drawDate = parseDrawDate(entry.date);
    const drawMonth = parseDrawMonth(entry.date);
    const deduplicationKey = JSON.stringify([
      drawDate ?? drawMonth ?? entry.date,
      entry.bond_number,
      amountPence,
    ]);

    if (seen.has(deduplicationKey)) {
      continue;
    }

    seen.add(deduplicationKey);
    prizes.push({
      bondNumber: entry.bond_number,
      amountPence,
      amount: amountPence / 100,
      drawDate,
      drawMonth,
      raw: entry,
      deduplicationKey,
    });
  }

  if (raw.status === "win" && prizes.length === 0) {
    return invalid("Winning response contains no usable prizes");
  }

  const totalPrizeValuePence = prizes.reduce((sum, prize) => sum + prize.amountPence, 0);

  if (!Number.isSafeInteger(totalPrizeValuePence)) {
    return invalid("Total prize value exceeds safe precision");
  }

  return {
    mode,
    holderNumber,
    status: raw.status,
    prizes,
    totalPrizeValue: totalPrizeValuePence / 100,
    totalPrizeValuePence,
    retrievedAt,
    raw,
  };
}
