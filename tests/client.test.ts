import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PremiumBondsClient,
  PremiumBondsError,
  normalizeResponse,
  parsePrizeAmount,
  parseDrawDate,
  parseDrawMonth,
  checkModes,
} from "../src/client.js";

const holder = "123456789";

const zero = { prize: "0", bond_number: "0", date: "" };

const base = {
  status: "no_win",
  header: "Sorry you didn't win",
  tagline: "Good luck next month",
  holder_number: holder,
  history: [zero],
};

const prize = { prize: "£1,000.50", bond_number: "AB123", date: "2026-10-01" };

const winning = (history = [prize]) => ({ ...base, status: "win", history });

const json = (input: unknown = base) =>
  new Response(JSON.stringify(input), { headers: { "content-type": "application/json" } });

const setup = (response: Response = json(), options = {}) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);

  return {
    fetcher,
    client: new PremiumBondsClient({
      holderNumber: holder,
      fetch: fetcher,
      minIntervalMs: 0,
      ...options,
    }),
  };
};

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
});

describe("normalization (provisional synthetic winning schema)", () => {
  it("normalizes a single prize and retains raw fields", () => {
    const result = normalizeResponse(winning(), "this_month", holder);

    expect(result.prizes[0]).toMatchObject({
      amount: 1000.5,
      amountPence: 100050,
      drawDate: "2026-10-01",
      raw: prize,
    });
    expect(result.totalPrizeValue).toBe(1000.5);
  });

  it("deduplicates exact records and preserves distinct prizes in the same draw", () => {
    const other = { ...prize, bond_number: "CD456", prize: "25" };
    const sameBond = { ...prize, prize: "50" };
    const result = normalizeResponse(
      winning([prize, prize, other, sameBond]),
      "last_six_month",
      holder,
    );

    expect(result.prizes).toHaveLength(3);
    expect(result.totalPrizeValuePence).toBe(107550);
    expect(new Set(result.prizes.map((p) => p.deduplicationKey)).size).toBe(3);
  });

  it("preserves uncertain dates instead of guessing", () => {
    const result = normalizeResponse(
      winning([{ ...prize, date: "October 2026" }]),
      "this_month",
      holder,
    );

    expect(result.prizes[0]?.drawDate).toBeNull();
    expect(result.prizes[0]?.drawMonth).toBe("2026-10");
    expect(result.prizes[0]?.raw.date).toBe("October 2026");
  });

  it.each([
    null,
    {},
    { ...base, status: "unknown" },
    { ...base, history: {} },
    { ...base, holder_number: "other" },
    { ...base, history: [prize] },
    winning([]),
    winning([zero]),
    winning([{ ...prize, prize: "£???" }]),
    winning([{ ...prize, prize: "0" }]),
    winning([{ ...prize, date: "" }]),
  ])("rejects unexpected or inconsistent data: %#", (input) => {
    expect(() => normalizeResponse(input, "this_month", holder)).toThrow(PremiumBondsError);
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

  it("deduplicates equivalent month labels while preserving different bonds and amounts", () => {
    const entry = { ...prize, date: "October 2026" };
    const result = normalizeResponse(
      winning([
        entry,
        { ...entry, date: " october  2026 " },
        { ...entry, date: "2026-10" },
        { ...entry, bond_number: "ANOTHER-BOND" },
        { ...entry, prize: "25" },
      ]),
      "last_six_month",
      holder,
    );

    expect(result.prizes).toHaveLength(3);
    expect(result.raw.history).toHaveLength(5);
  });

  it("retains unknown raw fields", () => {
    const result = normalizeResponse({ ...base, extra: { future: true } }, "this_month", holder);

    expect(result.raw.extra).toEqual({ future: true });
  });

  it("omits a placeholder among real winning records", () => {
    expect(normalizeResponse(winning([zero, prize]), "this_month", holder).prizes).toHaveLength(1);
  });
});

describe("amounts and dates", () => {
  it.each([
    ["25", 2500],
    ["£25", 2500],
    ["£ 1,000", 100000],
    ["1,234.56", 123456],
    ["0.1", 10],
  ])("parses %s", (raw, expected) => expect(parsePrizeAmount(raw)).toBe(expected));

  it.each(["", "-25", "1,23", "25 pounds", "1.001", "NaN", "1e3", "99999999999999999"])(
    "rejects %s",
    (raw) => expect(() => parsePrizeAmount(raw)).toThrow(),
  );

  it.each([
    ["2024-02-29", "2024-02-29"],
    ["2026-02-29", null],
    ["01/02/2026", null],
    ["October 2026", null],
  ])("handles date %s", (raw, expected) => expect(parseDrawDate(raw)).toBe(expected));
});

describe("draw month parsing", () => {
  it.each([
    ["January 2026", "2026-01"],
    ["December 2026", "2026-12"],
    [" october  2026 ", "2026-10"],
    ["2026-10", "2026-10"],
    ["2024-02-29", "2024-02"],
    ["2026-02-29", null],
    ["2026-13", null],
    ["Oct 2026", null],
    ["01/02/2026", null],
    ["October", null],
    ["", null],
  ])("parses %s without guessing", (value, expected) => {
    expect(parseDrawMonth(value)).toBe(expected);
  });
});
