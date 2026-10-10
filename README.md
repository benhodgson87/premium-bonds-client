# Premium Bonds client

Small TypeScript client for the **unofficial, unsupported** NS&I prize-checker AJAX endpoint. It uses native Node.js `fetch` and form-encoded POST requests; no authentication, browser automation, cookies or CSRF tokens are added. NS&I can change the endpoint or block requests at any time. Verify important results with the official prize checker.

## Install and validate

Requires Node.js 22 or later and npm.

```sh
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

Run `npm run format` to apply oxfmt formatting and `npm run lint:fix` for safe oxlint fixes. `npm run lint` treats warnings as failures.

The lockfile pins dependencies. Unit tests use synthetic responses and a local mock HTTP server, never NS&I. Build output and private environment files are ignored by Git.

## CLI

Set `NSANDI_HOLDER_NUMBER` privately in your shell or environment settings. `.env.example` describes the variable; `.env` is not automatically loaded. With Node.js you can load a private file explicitly using `node --env-file=.env --import tsx src/cli.ts --period this_month`.

```sh
npm run check -- --period this_month
npm run check -- --period last_six_month
npm run check -- --period unclaimed_prize
npm run check -- --period this_month --json
```

Human output includes status, count, total and individual prizes. JSON output includes the requested period, prizes, totals in pounds and integer pence, and retrieval timestamp. CLI output deliberately omits the holder number and top-level raw response. Prize bond numbers still constitute personal financial information; protect any stored output. Failures exit with code 1 and sanitized error messages.

## Library

```ts
import { PremiumBondsClient } from "./dist/client.js";

const client = new PremiumBondsClient({ timeoutMs: 15_000, minIntervalMs: 5_000 });
const result = await client.getCurrentDraw(process.env.NSANDI_HOLDER_NUMBER!);
// Also: getRecentHistory(holder), getUnclaimedPrizes(holder).
```

Options are `endpoint`, `timeoutMs`, `minIntervalMs` and an injectable `fetch`. The default endpoint is `https://www.nsandi.com/premium-bonds-have-i-won-ajax`. Requests are serialized and spaced at least five seconds apart per client instance. Reuse one instance; separate instances/processes do not share a limiter. Coordinate scheduled jobs yourself. Timeout covers the HTTP request and body reading, beginning after queue/rate-limit waiting. A custom fetch implementation should honor its abort signal to release resources.

The library result contains `period`, `holderNumber`, `status`, `prizes`, `totalPrizeValue` (GBP), `totalPrizeValuePence`, `retrievedAt` (UTC ISO timestamp), and `raw`. Raw response fields are preserved for inspection and are sensitive. Each prize has `bondNumber`, `amount`, `amountPence`, `drawDate`, `raw` and `deduplicationKey`. `PremiumBondsError.code` distinguishes `validation`, `http`, `network` and `timeout`; HTTP errors also contain `httpStatus`.

No requests are retried, including 403, 429, redirects and access challenges. Cookies are omitted, redirects are rejected, and there is no cookie persistence or access-restriction bypass. HTML or malformed JSON is a validation error rather than a no-win result.

## Response interpretation and limitations

The observed `no_win` envelope has string `header`, `tagline`, `holder_number` and an array `history`. An empty history or the exact placeholder `{prize: "0", bond_number: "0", date: ""}` produces no prizes and a zero total. Non-placeholder history with `no_win` is rejected to avoid hiding data. The response holder must exactly match the requested holder.

**Winning responses have not been observed.** Tests use a provisional `status: "win"` envelope with the same fields and string `prize`, `bond_number`, `date` records. This is an explicit hypothesis, not confirmation of NS&I's actual winning schema. Unknown statuses, missing fields, malformed amounts, blank dates/bonds and contradictory results produce validation errors. Supporting an actual winning envelope requires a redacted real example and corresponding schema/tests; never infer no winnings from an unsupported response.

Amounts accept pounds, optional leading `£`, correctly grouped thousands separators, and up to two decimal places. Integer pence arithmetic avoids floating point summation. Zero/negative winnings and unsafe numeric totals are rejected. Only valid ISO `YYYY-MM-DD` dates are normalized; uncertain date strings (including month labels and ambiguous numeric dates) remain in `raw.date` with `drawDate: null`, rather than being guessed. Additional JSON fields remain in library raw data.

Duplicate normalized records use the tuple `[drawDate ?? raw.date, bondNumber, amountPence]`. Repeated copies collapse; different bonds or amounts in the same draw remain separate. Original history remains available in `raw`. Identical legitimate prizes with identical bond/date/amount cannot be distinguished without an upstream prize identifier. Date/bond alone is not always a sufficient uniqueness constraint. A future Sheets integration should upsert on the stable key, keep raw dates when unresolved, and reconcile keys if date normalization changes. No persistence is implemented here.

## Explicit live smoke test

```sh
npm run smoke
```

Run only with `NSANDI_HOLDER_NUMBER` configured and NS&I network access permitted. This makes **one** current-draw request, validates the response, and prints only status and prize count. It is not part of `npm test`. Network failures, HTTP denial/rate limiting and non-JSON challenges are reported without retries or workarounds. Default endpoint access requires the `www.nsandi.com` domain where outbound networking is restricted.

## Future integrations

The standalone client can be imported into a read-only MCP server, a monthly scheduler or a Sheets adapter. An MCP wrapper would need the MCP SDK, three read-only tool definitions, secure holder-number configuration, sanitized result/error mapping and an appropriate stdio or HTTP transport. Reuse one client for rate limiting. Scheduled checks need job execution and secure environment configuration; Sheets needs authenticated API access and durable upsert keys. These integrations, hosting, databases and queues are intentionally not implemented.
