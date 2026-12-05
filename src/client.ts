import { PremiumBondsError, invalid } from "./errors.js";
import { normalizeResponse, type ParsedResult } from "./response.js";
import {
  formatPrizes,
  formatThisMonthsDraw,
  formatLastSixMonths,
  formatUnclaimedPrizes,
} from "./results.js";
import {
  type CheckMode,
  type ClientOptions,
  type LookupOptions,
  type ThisMonthsDrawResult,
  type LastSixMonthsResult,
  type UnclaimedPrizesResult,
  type PrizesResult,
} from "./types.js";

export const DEFAULT_ENDPOINT = "https://www.nsandi.com/premium-bonds-have-i-won-ajax";

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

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
    this.minIntervalMs = options.minIntervalMs ?? 250;

    this.validateRequestTiming();

    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async getThisMonthsDraw(options: LookupOptions = {}): Promise<ThisMonthsDrawResult> {
    const result = await this.check("this_month");
    return formatThisMonthsDraw(result, options);
  }

  async getLastSixMonths(options: LookupOptions = {}): Promise<LastSixMonthsResult> {
    const result = await this.check("last_six_month");
    return formatLastSixMonths(result, options);
  }

  async getUnclaimedPrizes(options: LookupOptions = {}): Promise<UnclaimedPrizesResult> {
    const result = await this.check("unclaimed_prize");
    return formatUnclaimedPrizes(result, options);
  }

  async getPrizes(options: LookupOptions = {}): Promise<PrizesResult> {
    const checks = await Promise.allSettled([
      this.check("this_month"),
      this.check("last_six_month"),
    ]);
    return formatPrizes(checks, options);
  }

  private validateRequestTiming(): void {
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
  }

  private check(mode: CheckMode): Promise<ParsedResult> {
    const scheduled = this.queue.then(async () => {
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

    this.queue = scheduled
      .then((request) => request.settled)
      .then(
        () => undefined,
        () => undefined,
      );

    return scheduled.then((request) => request.result);
  }

  private request(mode: CheckMode): { result: Promise<ParsedResult>; settled: Promise<void> } {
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
        redirect: "manual",
      });

      // Browsers may hide the status and destination of a manual redirect.
      if (response.type === "opaqueredirect" || redirectStatuses.has(response.status)) {
        throw new PremiumBondsError(
          "redirect",
          "NS&I returned an unexpected redirect",
          response.status || undefined,
        );
      }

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

    const transport = perform();
    // Caller timeout and transport completion are separate: abort may be ignored.
    const settled = transport.then(
      () => undefined,
      () => undefined,
    );
    const result = (async () => {
      try {
        return await Promise.race([transport, deadline]);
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
    })();

    return { result, settled };
  }
}
