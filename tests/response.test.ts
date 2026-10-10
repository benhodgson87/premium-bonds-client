import { describe, expect, it } from "vitest";
import { PremiumBondsError } from "../src/index.js";
import {
  normalizeResponse,
  parsePrizeAmount,
  parseDrawDate,
  parseDrawMonth,
} from "../src/response.js";
import { holder, zero, base, prize, winning } from "./fixtures.js";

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
