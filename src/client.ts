import { z } from "zod";

export const periods = ["this_month", "last_six_month", "unclaimed_prize"] as const;

export type Period = (typeof periods)[number];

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
  raw: RawPrize;

  /** Stable exact-record identity; different amounts on the same bond/date stay distinct. */
  deduplicationKey: string;
}

export interface Result {
  period: Period;
  holderNumber: string;
  status: "no_win" | "win";
  prizes: Prize[];
  totalPrizeValue: number;
  totalPrizeValuePence: number;
  retrievedAt: string;
  raw: RawResponse;
}

export type ErrorCode = "validation" | "http" | "network" | "timeout";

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

const placeholder = (entry: RawPrize) =>
  entry.prize === "0" && entry.bond_number === "0" && entry.date === "";

export function normalizeResponse(
  input: unknown,
  period: Period,
  holderNumber: string,
  retrievedAt = new Date().toISOString(),
): Result {
  const parsed = responseSchema.safeParse(input);

  if (!parsed.success) {
    return invalid("Unexpected NS&I response schema");
  }

  const raw = parsed.data;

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
    const deduplicationKey = JSON.stringify([
      drawDate ?? entry.date,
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
    period,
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
  endpoint?: string;
  timeoutMs?: number;

  /** Minimum start-to-start spacing per client instance; default 5 seconds. */
  minIntervalMs?: number;
  fetch?: typeof globalThis.fetch;
}

export class PremiumBondsClient {
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly minIntervalMs: number;
  private readonly fetcher: typeof globalThis.fetch;
  private queue: Promise<void> = Promise.resolve();
  private lastStarted: number | undefined;

  constructor(options: ClientOptions = {}) {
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

  getCurrentDraw(holderNumber: string): Promise<Result> {
    return this.check(holderNumber, "this_month");
  }

  getRecentHistory(holderNumber: string): Promise<Result> {
    return this.check(holderNumber, "last_six_month");
  }

  getUnclaimedPrizes(holderNumber: string): Promise<Result> {
    return this.check(holderNumber, "unclaimed_prize");
  }

  check(holderNumber: string, period: Period): Promise<Result> {
    if (typeof holderNumber !== "string" || !holderNumber.trim()) {
      return Promise.reject(new TypeError("Holder number is required"));
    }

    if (!periods.includes(period)) {
      return Promise.reject(new TypeError("Invalid period"));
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

      return this.request(holderNumber, period);
    });

    this.queue = work.then(
      () => undefined,
      () => undefined,
    );

    return work;
  }

  private async request(holderNumber: string, period: Period): Promise<Result> {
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
          field_premium_bond_number: holderNumber,
          field_premium_bond_period: period,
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

      return normalizeResponse(input, period, holderNumber);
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
