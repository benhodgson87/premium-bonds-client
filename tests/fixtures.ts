import { vi } from "vitest";
import { PremiumBondsClient } from "../src/index.js";
import type { ClientOptions } from "../src/index.js";

export const holder = "123456789";

export const zero = { prize: "0", bond_number: "0", date: "" };

export const base = {
  status: "no_win",
  header: "Sorry you didn't win",
  tagline: "Good luck next month",
  holder_number: holder,
  history: [zero],
};

export const prize = { prize: "£1,000.50", bond_number: "AB123", date: "2026-10-01" };

export const winning = (history = [prize]) => ({ ...base, status: "win", history });

export const json = (input: unknown = base) =>
  new Response(JSON.stringify(input), { headers: { "content-type": "application/json" } });

export const setup = (response: Response = json(), options: Partial<ClientOptions> = {}) => {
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
