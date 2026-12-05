import { expect, it, vi } from "vitest";
import { PremiumBondsClient, NO_WIN, WIN } from "../src/index.js";
import { base, holder, json, prize, winning } from "./fixtures.js";

function clientFor(...responses: Response[]) {
  return new PremiumBondsClient({
    holderNumber: holder,
    minIntervalMs: 0,
    fetch: vi.fn(async () => responses.shift()!),
  });
}

it("merges overlapping lookups, orders prizes and retains raw only by request", async () => {
  const olderPrize = { ...prize, date: "September 2026" };
  const history = winning([{ ...prize, date: "October 2026" }, olderPrize]);
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json(winning()))
    .mockResolvedValueOnce(json(history));
  const client = new PremiumBondsClient({ holderNumber: holder, minIntervalMs: 0, fetch: fetcher });

  const result = await client.getPrizes({ includeRaw: true });

  const periods = fetcher.mock.calls.map(([, request]) =>
    request?.body instanceof URLSearchParams
      ? request.body.get("field_premium_bond_period")
      : undefined,
  );
  expect(periods).toEqual(["this_month", "last_six_month"]);
  expect(result.prizes).toEqual([
    {
      bondNumber: prize.bond_number,
      amountPence: 100050,
      drawMonth: "2026-10",
      isThisMonthsDraw: true,
    },
    {
      bondNumber: prize.bond_number,
      amountPence: 100050,
      drawMonth: "2026-09",
      isThisMonthsDraw: false,
    },
  ]);
  expect(result.totalPence).toBe(200100);
  expect(result.checks).toEqual({
    thisMonth: { status: "OK", retrievedAt: expect.any(String), raw: winning() },
    lastSixMonths: { status: "OK", retrievedAt: expect.any(String), raw: history },
  });
});

it("returns history prizes when this month’s lookup fails", async () => {
  const result = await clientFor(new Response(null, { status: 503 }), json(winning())).getPrizes();
  expect(result.checks.thisMonth).toEqual({
    status: "ERROR",
    error: { code: "http", httpStatus: 503 },
  });
  expect(result.checks.lastSixMonths).toEqual({ status: "OK", retrievedAt: expect.any(String) });
  expect(result.prizes[0]).toMatchObject({ isThisMonthsDraw: null });
});

it("throws when every lookup fails", async () => {
  await expect(clientFor(json({}), json({})).getPrizes()).rejects.toBeInstanceOf(AggregateError);
});

it("does not merge undated prizes across sources or assume ambiguous membership", async () => {
  const undated = winning([{ ...prize, date: "unknown" }]);
  const result = await clientFor(json(undated), json(undated)).getPrizes();
  expect(result.prizes.map((prize) => prize.isThisMonthsDraw)).toEqual([true, null]);
});

it("exposes the compact single-lookup shapes", async () => {
  const client = clientFor(json(), json(winning()), json(winning()));
  expect(await client.getThisMonthsDraw()).toEqual({
    status: NO_WIN,
    drawMonth: null,
    prizes: [],
    totalPence: 0,
    retrievedAt: expect.any(String),
  });
  const normalized = { bondNumber: prize.bond_number, amountPence: 100050, drawMonth: "2026-10" };
  expect(await client.getLastSixMonths()).toEqual({
    status: WIN,
    prizes: [normalized],
    totalPence: 100050,
    retrievedAt: expect.any(String),
  });
  expect(await client.getUnclaimedPrizes({ includeRaw: true })).toEqual({
    prizes: [{ ...normalized, isListedAsUnclaimed: true }],
    totalPence: 100050,
    retrievedAt: expect.any(String),
    raw: { ...base, status: "win", history: [prize] },
  });
});
