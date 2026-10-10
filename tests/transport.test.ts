import { createServer } from "node:http";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { PremiumBondsClient } from "../src/client.js";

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
    }).getCurrentDraw();

    expect(result.status).toBe("no_win");
    expect(contentType).toBe("application/x-www-form-urlencoded");
    expect(new URLSearchParams(body).get("field_premium_bond_period")).toBe("this_month");
  } finally {
    server.closeAllConnections();

    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

it("CLI rejects missing holder numbers and invalid periods without requests", () => {
  const env = { ...process.env, NSANDI_HOLDER_NUMBER: "" };

  for (const args of [[], ["--period", "invalid"]]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      env,
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(args.length ? /--period must be/ : /Set NSANDI_HOLDER_NUMBER/);
  }
});
