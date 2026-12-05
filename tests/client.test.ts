import { afterEach, describe, expect, it, vi } from "vitest";
import { PremiumBondsClient, PremiumBondsError } from "../src/index.js";
import { checkModes } from "../src/types.js";
import { holder, base, json, setup, winning } from "./fixtures.js";

afterEach(() => vi.useRealTimers());

describe("requests", () => {
  it.each(checkModes)("sends %s and normalizes no-win", async (mode) => {
    const { client, fetcher } = setup();
    const result =
      await client[
        (
          {
            this_month: "getThisMonthsDraw",
            last_six_month: "getLastSixMonths",
            unclaimed_prize: "getUnclaimedPrizes",
          } as const
        )[mode]
      ]();
    const [url, request] = fetcher.mock.calls[0]!;

    expect(url).toBe("https://www.nsandi.com/premium-bonds-have-i-won-ajax");
    expect(request).toMatchObject({ method: "POST", credentials: "omit", redirect: "manual" });
    expect(request?.body?.toString()).toBe(
      `field_premium_bond_number=${holder}&field_premium_bond_period=${mode}`,
    );
    expect(result).toMatchObject({
      ...(mode !== "unclaimed_prize" && { status: "NO_WIN" }),
      prizes: [],
      totalPence: 0,
    });
    expect(Number.isFinite(Date.parse(result.retrievedAt))).toBe(true);
  });

  it("encodes special characters with URLSearchParams", async () => {
    const special = "A&B +/=";
    const { client, fetcher } = setup(json({ ...base, holder_number: special }), {
      holderNumber: special,
    });

    await client.getThisMonthsDraw();

    expect(fetcher.mock.calls[0]![1]?.body?.toString()).toContain("A%26B+%2B%2F%3D");
  });

  it("maps convenience methods to all check modes", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json());
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 0,
    });

    await client.getThisMonthsDraw();
    await client.getLastSixMonths();
    await client.getUnclaimedPrizes();

    expect(
      fetcher.mock.calls.map((call) =>
        (call[1]?.body as URLSearchParams | undefined)?.get("field_premium_bond_period"),
      ),
    ).toEqual([...checkModes]);
  });

  it("uses configurable endpoint", async () => {
    const { client, fetcher } = setup(json(), { endpoint: "https://example.com/check" });

    await client.getThisMonthsDraw();

    expect(fetcher.mock.calls[0]![0]).toBe("https://example.com/check");
  });

  it.each([403, 429, 500])("reports HTTP %s without retries", async (status) => {
    const { client, fetcher } = setup(new Response("blocked", { status }));

    await expect(client.getThisMonthsDraw()).rejects.toMatchObject({
      code: "http",
      httpStatus: status,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([301, 302, 303, 307, 308])("reports redirect %s without retries", async (status) => {
    const { client, fetcher } = setup(Response.redirect("https://example.invalid/target", status));

    await expect(client.getThisMonthsDraw()).rejects.toMatchObject({
      code: "redirect",
      httpStatus: status,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps individual redirect errors when both lookups fail", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.redirect("https://example.invalid/target", 307));
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 0,
    });

    await expect(client.getPrizes()).rejects.toMatchObject({
      name: "AggregateError",
      errors: [
        { code: "redirect", httpStatus: 307 },
        { code: "redirect", httpStatus: 307 },
      ],
    });
  });

  it("reports network failures without exposing underlying sensitive errors", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error(`failed for ${holder}`));
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 0,
    });

    await expect(client.getThisMonthsDraw()).rejects.toMatchObject({ code: "network" });
    await expect(client.getThisMonthsDraw()).rejects.not.toThrow(holder);
  });

  it("enforces timeout even when transport ignores abort", async () => {
    vi.useFakeTimers();

    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
    const client = new PremiumBondsClient({ holderNumber: holder, fetch: fetcher, timeoutMs: 100 });
    const assertion = expect(client.getThisMonthsDraw()).rejects.toMatchObject({
      code: "timeout",
    });

    await vi.advanceTimersByTimeAsync(100);
    await assertion;

    expect(fetcher.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  });

  it.each(["resolve", "reject"] as const)(
    "holds the queue after timeout until the ignored-abort transport settles (%s)",
    async (outcome) => {
      vi.useFakeTimers();
      let resolveTransport!: (response: Response) => void;
      let rejectTransport!: (error: Error) => void;
      const pending = new Promise<Response>((resolve, reject) => {
        resolveTransport = resolve;
        rejectTransport = reject;
      });
      const fetcher = vi
        .fn<typeof fetch>()
        .mockReturnValueOnce(pending)
        .mockImplementation(async () => json());
      const client = new PremiumBondsClient({
        holderNumber: holder,
        fetch: fetcher,
        timeoutMs: 100,
        minIntervalMs: 0,
      });
      const first = expect(client.getThisMonthsDraw()).rejects.toMatchObject({ code: "timeout" });
      const second = client.getLastSixMonths();

      await vi.advanceTimersByTimeAsync(100);
      await first;
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher.mock.calls[0]![1]?.signal?.aborted).toBe(true);

      if (outcome === "resolve") {
        resolveTransport(json());
      } else {
        rejectTransport(new Error("Late transport failure"));
      }
      await expect(second).resolves.toMatchObject({ status: "NO_WIN" });
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it("times out while reading a stalled body", async () => {
    vi.useFakeTimers();

    const stream = new ReadableStream({ start() {} });
    const { client } = setup(
      new Response(stream, { headers: { "content-type": "application/json" } }),
      { timeoutMs: 50 },
    );
    const assertion = expect(client.getThisMonthsDraw()).rejects.toMatchObject({
      code: "timeout",
    });

    await vi.advanceTimersByTimeAsync(50);
    await assertion;
  });

  it("holds the queue until a timed-out response body settles", async () => {
    vi.useFakeTimers();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        body = controller;
      },
    });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(stream, { headers: { "content-type": "application/json" } }),
      )
      .mockImplementation(async () => json());
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      timeoutMs: 100,
      minIntervalMs: 0,
    });
    const first = expect(client.getThisMonthsDraw()).rejects.toMatchObject({ code: "timeout" });
    const second = client.getLastSixMonths();
    await vi.advanceTimersByTimeAsync(100);
    await first;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    body.error(new Error("Late body failure"));
    await expect(second).resolves.toMatchObject({ status: "NO_WIN" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects HTML challenges and malformed JSON", async () => {
    for (const response of [
      new Response("<html>challenge</html>"),
      new Response("{", { headers: { "content-type": "application/json" } }),
    ]) {
      const { client, fetcher } = setup(response);

      await expect(client.getThisMonthsDraw()).rejects.toMatchObject({ code: "validation" });

      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    { options: {}, interval: 250 },
    { options: { minIntervalMs: 5000 }, interval: 5000 },
  ])("spaces request starts by $interval ms", async ({ options, interval }) => {
    vi.useFakeTimers();

    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json());
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      ...options,
    });
    const first = client.getThisMonthsDraw();
    const second = client.getLastSixMonths();

    await first;
    await vi.advanceTimersByTimeAsync(interval - 1);

    expect(fetcher).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await second;

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("continues queue after a failed request", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(json());
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 0,
    });

    await expect(client.getThisMonthsDraw()).rejects.toBeInstanceOf(PremiumBondsError);
    await expect(client.getLastSixMonths()).resolves.toMatchObject({ status: "NO_WIN" });
  });

  it("rejects invalid configuration and missing or blank holders", () => {
    expect(() => new PremiumBondsClient({ holderNumber: holder, timeoutMs: 0 })).toThrow();
    expect(() => new PremiumBondsClient({ holderNumber: holder, minIntervalMs: -1 })).toThrow();
    expect(
      () => new PremiumBondsClient({ holderNumber: holder, endpoint: "file:///tmp/test" }),
    ).toThrow();

    const fetcher = vi.fn<typeof fetch>();

    for (const holderNumber of ["", "   "]) {
      expect(() => new PremiumBondsClient({ holderNumber, fetch: fetcher })).toThrow(
        "Holder number is required",
      );
    }

    // JavaScript callers may omit the required TypeScript option.
    // @ts-expect-error Missing required holderNumber.
    expect(() => new PremiumBondsClient({ fetch: fetcher })).toThrow("Holder number is required");

    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps the constructor holder even if the caller changes its options object", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json());
    const options = { holderNumber: holder, fetch: fetcher, minIntervalMs: 0 };
    const client = new PremiumBondsClient(options);

    options.holderNumber = "another-holder";

    const result = await client.getThisMonthsDraw();

    expect(result).not.toHaveProperty("holderNumber");
    expect(
      (fetcher.mock.calls[0]![1]?.body as URLSearchParams | undefined)?.get(
        "field_premium_bond_number",
      ),
    ).toBe(holder);
  });
  it("reports invalid holders without exposing their number", async () => {
    const { client, fetcher } = setup(
      json({
        ...base,
        holder_number: "is invalid",
        header: "Invalid holder's number",
      }),
    );

    await expect(client.getThisMonthsDraw()).rejects.toMatchObject({
      code: "invalid_holder",
      message: "NS&I rejected the holder number",
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("normalizes multiple prizes with month labels without inventing a draw day", async () => {
    const entries = [
      { prize: "100", bond_number: "SYNTHETIC-A", date: "October 2026" },
      { prize: "100", bond_number: "SYNTHETIC-B", date: "October 2026" },
      { prize: "25", bond_number: "SYNTHETIC-C", date: "October 2026" },
    ];
    const { client } = setup(json(winning(entries)));

    const result = await client.getThisMonthsDraw();

    expect(result.totalPence).toBe(22500);
    expect(result.drawMonth).toBe("2026-10");
    expect(result.prizes).toEqual(
      entries.map((p) => ({ bondNumber: p.bond_number, amountPence: Number(p.prize) * 100 })),
    );
  });
});
