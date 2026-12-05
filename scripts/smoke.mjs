import { PremiumBondsClient } from "../dist/index.js";

try {
  const holder = process.env.NSANDI_HOLDER_NUMBER;

  if (!holder?.trim()) {
    throw new Error("Set NSANDI_HOLDER_NUMBER to run the explicitly invoked live smoke test");
  }

  const result = await new PremiumBondsClient({ holderNumber: holder }).getThisMonthsDraw();

  console.log(`Live NS&I check: status=${result.status}, prizeCount=${result.prizes.length}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Live check failed");
  process.exitCode = 1;
}
