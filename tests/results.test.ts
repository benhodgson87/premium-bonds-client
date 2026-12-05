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
  const olderPrize = { ...prize, date: "January 2020" };
  const result = await clientFor(
    json(winning()),
    json(winning([{ ...prize, date: "October 2026" }])),
    json(winning([olderPrize])),
  ).getPrizes({ includeRaw: true });
  expect(result.prizes).toEqual([
    {
      bondNumber: prize.bond_number,
      amountPence: 100050,
      drawMonth: "2026-10",
      isThisMonthsDraw: true,
      isListedAsUnclaimed: false,
    },
    {
      bondNumber: prize.bond_number,
      amountPence: 100050,
      drawMonth: "2020-01",
      isThisMonthsDraw: false,
      isListedAsUnclaimed: true,
    },
  ]);
  expect(result.totalPence).toBe(200100);
  expect(result.checks).toMatchObject({
    thisMonth: { status: "OK" },
    lastSixMonths: { status: "OK" },
    unclaimed: { status: "OK", raw: winning([olderPrize]) },
  });
});

it("reports failures separately from verified absence", async () => {
  const result = await clientFor(
    new Response(null, { status: 503 }),
    json(winning()),
    json(),
  ).getPrizes();
  expect(result.checks.thisMonth).toEqual({
    status: "ERROR",
    error: { code: "http", httpStatus: 503 },
  });
  expect(result.checks.unclaimed).toEqual({ status: "OK", retrievedAt: expect.any(String) });
  expect(result.prizes[0]).toMatchObject({ isThisMonthsDraw: null, isListedAsUnclaimed: false });
});

it("throws when every lookup fails", async () => {
  await expect(clientFor(json({}), json({}), json({})).getPrizes()).rejects.toBeInstanceOf(
    AggregateError,
  );
});

it("does not merge undated prizes across sources or assume ambiguous membership", async () => {
  const undated = winning([{ ...prize, date: "unknown" }]);
  const result = await clientFor(json(undated), json(), json(undated)).getPrizes();
  expect(result.prizes.map((prize) => [prize.isThisMonthsDraw, prize.isListedAsUnclaimed])).toEqual(
    [
      [true, null],
      [null, true],
    ],
  );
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
