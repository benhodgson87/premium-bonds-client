import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it } from "vitest";
import { PremiumBondsClient } from "../src/index.js";

it("uses native fetch against a local mock HTTP endpoint", async () => {
  let body = "";
  let contentType: string | undefined;
  const server = createServer(async (request, response) => {
    contentType = request.headers["content-type"];

    for await (const chunk of request) {
      body += chunk.toString();
    }

    response.setHeader("Content-Type", "application/json");
    response.end(
      JSON.stringify({
        status: "no_win",
        holder_number: "synthetic",
        header: "No win",
        tagline: "Next time",
        history: [],
      }),
    );
  });

  server.listen(0, "127.0.0.1");

  await once(server, "listening");

  try {
    const address = server.address();

    if (!address || typeof address === "string") {
      throw new Error("Missing server address");
    }

    const result = await new PremiumBondsClient({
      holderNumber: "synthetic",
      endpoint: `http://127.0.0.1:${address.port}/check`,
    }).getThisMonthsDraw();

    expect(result.status).toBe("NO_WIN");
    expect(contentType).toBe("application/x-www-form-urlencoded");
    expect(new URLSearchParams(body).get("field_premium_bond_period")).toBe("this_month");
  } finally {
    server.closeAllConnections();

    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
