import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { DEFAULT_ENDPOINT } from "../dist/client.js";

const port = Number(process.env.DEMO_PORT ?? 4173);
const origin = `http://127.0.0.1:${port}`;
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
]);
const periods = new Set(["this_month", "last_six_month", "unclaimed_prize"]);

async function relayLookup(request, response) {
  // Restrict the loopback relay to requests from its own page.
  if (request.headers.host !== new URL(origin).host || request.headers.origin !== origin) {
    response.writeHead(403).end();
    return;
  }

  if (!request.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) {
    response.writeHead(415).end();
    return;
  }

  let encoded = "";
  for await (const chunk of request) {
    encoded += chunk.toString();
    if (encoded.length > 1024) {
      response.writeHead(413).end();
      return;
    }
  }

  const fields = new URLSearchParams(encoded);
  const holderNumber = fields.get("field_premium_bond_number");
  const period = fields.get("field_premium_bond_period");
  if (!holderNumber?.trim() || holderNumber.length > 32 || !periods.has(period)) {
    response.writeHead(400).end();
    return;
  }

  const upstream = await fetch(DEFAULT_ENDPOINT, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      field_premium_bond_number: holderNumber,
      field_premium_bond_period: period,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(14_000),
  });
  const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
  const body = await upstream.text();

  response.writeHead(upstream.status, { "content-type": contentType }).end(body);
}

createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");

  try {
    if (request.method === "POST" && request.url === "/api/prizes") {
      await relayLookup(request, response);
      return;
    }

    const asset = assets.get(request.url);
    if (request.method !== "GET" || !asset) {
      response.writeHead(404).end();
      return;
    }

    const [filename, contentType] = asset;
    const body = await readFile(new URL(`../demo-dist/${filename}`, import.meta.url));
    response.writeHead(200, { "content-type": contentType }).end(body);
  } catch {
    response.writeHead(502).end();
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`Premium Bonds demo listening on ${origin}`);
});
