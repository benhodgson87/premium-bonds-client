import { afterEach, describe, expect, it, vi } from "vitest";
import { PremiumBondsClient, PremiumBondsError } from "../src/index.js";
import { checkModes } from "../src/types.js";
import { holder, base, json, setup, winning } from "./fixtures.js";

afterEach(() => vi.useRealTimers());

describe("requests", () => {
  it.each(checkModes)("sends %s and normalizes no-win", async (mode) => {
    const { client, fetcher } = setup();
    const result = await client.check(mode);
    const [url, request] = fetcher.mock.calls[0]!;

    expect(url).toBe("https://www.nsandi.com/premium-bonds-have-i-won-ajax");
    expect(request).toMatchObject({ method: "POST", credentials: "omit", redirect: "error" });
    expect(request?.body?.toString()).toBe(
      `field_premium_bond_number=${holder}&field_premium_bond_period=${mode}`,
    );
    expect(result).toMatchObject({
      mode,
      holderNumber: holder,
      status: "no_win",
      prizes: [],
      totalPrizeValue: 0,
    });
    expect(Number.isFinite(Date.parse(result.retrievedAt))).toBe(true);
  });

  it("encodes special characters with URLSearchParams", async () => {
    const special = "A&B +/=";
    const { client, fetcher } = setup(json({ ...base, holder_number: special }), {
      holderNumber: special,
    });

    await client.getCurrentDraw();

    expect(fetcher.mock.calls[0]![1]?.body?.toString()).toContain("A%26B+%2B%2F%3D");
  });

  it("maps convenience methods to all check modes", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json());
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 0,
    });

    await client.getCurrentDraw();
    await client.getRecentHistory();
    await client.getUnclaimedPrizes();

    expect(
      fetcher.mock.calls.map((call) =>
        (call[1]?.body as URLSearchParams | undefined)?.get("field_premium_bond_period"),
      ),
    ).toEqual([...checkModes]);
  });

  it("lists supported modes without fetching when the mode is invalid", async () => {
    const { client, fetcher } = setup();
    // JavaScript callers can supply values outside the TypeScript union.
    // @ts-expect-error Intentionally invalid check mode.
    const result = client.check("invalid");
    await expect(result).rejects.toBeInstanceOf(TypeError);
    await expect(result).rejects.toThrow(
      "Invalid check mode. Must be one of this_month, last_six_month, unclaimed_prize",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses configurable endpoint", async () => {
    const { client, fetcher } = setup(json(), { endpoint: "https://example.com/check" });

    await client.getCurrentDraw();

    expect(fetcher.mock.calls[0]![0]).toBe("https://example.com/check");
  });

  it.each([403, 429, 500])("reports HTTP %s without retries", async (status) => {
    const { client, fetcher } = setup(new Response("blocked", { status }));

    await expect(client.getCurrentDraw()).rejects.toMatchObject({
      code: "http",
      httpStatus: status,
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("reports network failures without exposing underlying sensitive errors", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error(`failed for ${holder}`));
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 0,
    });

    await expect(client.getCurrentDraw()).rejects.toMatchObject({ code: "network" });
    await expect(client.getCurrentDraw()).rejects.not.toThrow(holder);
  });

  it("enforces timeout even when transport ignores abort", async () => {
    vi.useFakeTimers();

    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
    const client = new PremiumBondsClient({ holderNumber: holder, fetch: fetcher, timeoutMs: 100 });
    const assertion = expect(client.getCurrentDraw()).rejects.toMatchObject({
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
      const first = expect(client.getCurrentDraw()).rejects.toMatchObject({ code: "timeout" });
      const second = client.getRecentHistory();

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
      await expect(second).resolves.toMatchObject({ status: "no_win" });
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
    const assertion = expect(client.getCurrentDraw()).rejects.toMatchObject({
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
    const first = expect(client.getCurrentDraw()).rejects.toMatchObject({ code: "timeout" });
    const second = client.getRecentHistory();
    await vi.advanceTimersByTimeAsync(100);
    await first;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    body.error(new Error("Late body failure"));
    await expect(second).resolves.toMatchObject({ status: "no_win" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects HTML challenges and malformed JSON", async () => {
    for (const response of [
      new Response("<html>challenge</html>"),
      new Response("{", { headers: { "content-type": "application/json" } }),
    ]) {
      const { client, fetcher } = setup(response);

      await expect(client.getCurrentDraw()).rejects.toMatchObject({ code: "validation" });

      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("spaces concurrent requests conservatively", async () => {
    vi.useFakeTimers();

    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json());
    const client = new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 5000,
    });
    const first = client.getCurrentDraw();
    const second = client.getRecentHistory();

    await first;
    await vi.advanceTimersByTimeAsync(4999);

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

    await expect(client.getCurrentDraw()).rejects.toBeInstanceOf(PremiumBondsError);
    await expect(client.getRecentHistory()).resolves.toMatchObject({ status: "no_win" });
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

    const result = await client.getCurrentDraw();

    expect(result.holderNumber).toBe(holder);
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

    await expect(client.getCurrentDraw()).rejects.toMatchObject({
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

    const result = await client.getCurrentDraw();

    expect(result.totalPrizeValue).toBe(225);
    expect(result.prizes).toHaveLength(3);
    expect(result.prizes.every((p) => p.drawDate === null && p.drawMonth === "2026-10")).toBe(true);
    expect(result.prizes.map((p) => p.raw)).toEqual(entries);
  });
});
