import { PremiumBondsClient, PremiumBondsError } from "../../src/index.js";

const endpoint = "https://fixture.invalid";

export default {
  async test() {
    const client = new PremiumBondsClient({
      holderNumber: "synthetic",
      endpoint: `${endpoint}/check`,
    });
    const result = await client.getThisMonthsDraw();
    if (result.status !== "NO_WIN") {
      throw new Error("The Workers runtime did not complete the normal prize check");
    }

    const redirectingClient = new PremiumBondsClient({
      holderNumber: "synthetic",
      endpoint: `${endpoint}/redirect`,
    });
    try {
      await redirectingClient.getPrizes();
      throw new Error("The combined lookup unexpectedly succeeded");
    } catch (error) {
      if (
        !(error instanceof AggregateError) ||
        error.errors.length !== 2 ||
        !error.errors.every(
          (failure) =>
            failure instanceof PremiumBondsError &&
            failure.code === "redirect" &&
            failure.httpStatus === 307,
        )
      ) {
        throw error;
      }
    }

    const response = await fetch(`${endpoint}/redirect-count`);
    if ((await response.json()) !== 0) {
      throw new Error("The Workers runtime sent a request to the redirect target");
    }
  },
};
