import { z } from "zod";

export const checkModes = ["this_month", "last_six_month", "unclaimed_prize"] as const;

export type CheckMode = (typeof checkModes)[number];

export const DEFAULT_ENDPOINT = "https://www.nsandi.com/premium-bonds-have-i-won-ajax";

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

export type ErrorCode = "validation" | "invalid_holder" | "http" | "network" | "timeout";

export class PremiumBondsError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "PremiumBondsError";
  }
}

const invalid = (message: string): never => {
  throw new PremiumBondsError("validation", message);
};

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

export interface ClientOptions {
  holderNumber: string;
  endpoint?: string;
  timeoutMs?: number;

  /** Minimum start-to-start spacing per client instance; default 5 seconds. */
  minIntervalMs?: number;
  fetch?: typeof globalThis.fetch;
}

export class PremiumBondsClient {
  private readonly holderNumber: string;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly minIntervalMs: number;
  private readonly fetcher: typeof globalThis.fetch;
  private queue: Promise<void> = Promise.resolve();
  private lastStarted: number | undefined;

  constructor(options: ClientOptions) {
    if (typeof options?.holderNumber !== "string" || !options.holderNumber.trim()) {
      throw new TypeError("Holder number is required");
    }

    this.holderNumber = options.holderNumber;

    this.endpoint = options.endpoint ?? DEFAULT_ENDPOINT;

    const url = new URL(this.endpoint);

    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
      throw new TypeError("Endpoint must be an HTTP(S) URL without credentials");
    }

    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.minIntervalMs = options.minIntervalMs ?? 5_000;

    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0 || this.timeoutMs > 2_147_483_647) {
      throw new TypeError("Invalid timeoutMs");
    }

    if (
      !Number.isFinite(this.minIntervalMs) ||
      this.minIntervalMs < 0 ||
      this.minIntervalMs > 2_147_483_647
    ) {
      throw new TypeError("Invalid minIntervalMs");
    }

    this.fetcher = options.fetch ?? globalThis.fetch;
  }

  getCurrentDraw(): Promise<Result> {
    return this.check("this_month");
  }

  getRecentHistory(): Promise<Result> {
    return this.check("last_six_month");
  }

  getUnclaimedPrizes(): Promise<Result> {
    return this.check("unclaimed_prize");
  }

  check(mode: CheckMode): Promise<Result> {
    if (!checkModes.includes(mode)) {
      return Promise.reject(new TypeError("Invalid check mode"));
    }

    const work = this.queue.then(async () => {
      const wait =
        this.lastStarted === undefined
          ? 0
          : Math.max(0, this.lastStarted + this.minIntervalMs - Date.now());

      if (wait) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }

      this.lastStarted = Date.now();

      return this.request(mode);
    });

    this.queue = work.then(
      () => undefined,
      () => undefined,
    );

    return work;
  }

  private async request(mode: CheckMode): Promise<Result> {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new PremiumBondsError("timeout", "NS&I request timed out"));
      }, this.timeoutMs);
    });
    const perform = async () => {
      const response = await this.fetcher(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          field_premium_bond_number: this.holderNumber,
          field_premium_bond_period: mode,
        }),
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
      });

      if (!response.ok) {
        throw new PremiumBondsError(
          "http",
          `NS&I returned HTTP ${response.status}; request was not retried`,
          response.status,
        );
      }

      if (
        !/\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(response.headers.get("content-type") ?? "")
      ) {
        return invalid(
          "NS&I returned non-JSON content, possibly an access challenge; request was not retried",
        );
      }

      let input: unknown;

      try {
        input = await response.json();
      } catch {
        if (timedOut) {
          throw new PremiumBondsError("timeout", "NS&I request timed out");
        }

        return invalid("NS&I returned invalid JSON");
      }

      return normalizeResponse(input, mode, this.holderNumber);
    };

    try {
      return await Promise.race([perform(), deadline]);
    } catch (error) {
      if (timedOut) {
        throw new PremiumBondsError("timeout", "NS&I request timed out");
      }

      if (error instanceof PremiumBondsError) {
        throw error;
      }

      throw new PremiumBondsError(
        "network",
        "NS&I request failed; check connectivity or access restrictions. Request was not retried",
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
