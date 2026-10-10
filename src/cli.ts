#!/usr/bin/env node
import { parseArgs } from "node:util";
import { PremiumBondsClient, periods, type Period } from "./client.js";

try {
  const { values } = parseArgs({
    options: {
      period: { type: "string", default: "this_month" },
      json: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (!periods.includes(values.period as Period)) {
    throw new Error(`--period must be one of: ${periods.join(", ")}`);
  }

  const holder = process.env.NSANDI_HOLDER_NUMBER;

  if (!holder?.trim()) {
    throw new Error("Set NSANDI_HOLDER_NUMBER in your environment");
  }

  const result = await new PremiumBondsClient({ holderNumber: holder }).check(
    values.period as Period,
  );

  // CLI output deliberately excludes holderNumber and the raw response (which repeats it).
  const output = {
    period: result.period,
    status: result.status,
    prizes: result.prizes.map(({ raw, ...prize }) => ({
      ...prize,
      raw: { prize: raw.prize, bond_number: raw.bond_number, date: raw.date },
    })),
    totalPrizeValue: result.totalPrizeValue,
    totalPrizeValuePence: result.totalPrizeValuePence,
    retrievedAt: result.retrievedAt,
  };

  if (values.json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(
      `${result.period}: ${result.status}; ${result.prizes.length} prizes; total £${result.totalPrizeValue.toFixed(2)}`,
    );

    for (const prize of result.prizes) {
      console.log(
        `£${prize.amount.toFixed(2)} | ${prize.drawDate ?? prize.raw.date} | bond ${prize.bondNumber}`,
      );
    }

    console.log(`Retrieved ${result.retrievedAt}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Prize check failed");
  process.exitCode = 1;
}
