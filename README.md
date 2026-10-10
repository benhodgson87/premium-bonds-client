# Premium Bonds client

Small TypeScript client for the **unofficial, unsupported** NS&I prize-checker AJAX endpoint. It uses native Node.js `fetch` and form-encoded POST requests; no authentication, browser automation, cookies or CSRF tokens are added. NS&I can change the endpoint or block requests at any time. Verify important results with the official prize checker.

## Install

Requires **Node.js 22 or later**. This is an ES module package.

The package is prepared for publication as `premium-bonds-client`, but **has not been published to npm**. After publication, install it with:

```sh
npm install premium-bonds-client
```

To try it before publication, build a package from this repository and install the generated tarball in your application:

```sh
# In this repository; npm pack builds the package first.
npm ci
npm pack

# In your application's directory; adjust the path to the tarball.
npm install /path/to/premium-bonds-client-0.1.0.tgz
```

The package includes compiled JavaScript, TypeScript declarations, and the CLI. Consumers do not need TypeScript or `tsx` to run it.

## SDK usage

Pass the holder number as a **string argument to each method**. The SDK does not read environment variables or store a default holder number in its constructor. Your application decides how to obtain and protect the number.

```ts
import { PremiumBondsClient } from "premium-bonds-client";

const client = new PremiumBondsClient();

async function checkCurrentDraw(holderNumber: string) {
  const result = await client.getCurrentDraw(holderNumber);

  return {
    status: result.status,
    totalPence: result.totalPrizeValuePence,
    prizes: result.prizes,
  };
}
```

Reuse the client for subsequent checks. Each call makes a request; results are not cached.

| Method                             | Period sent to NS&I            |
| ---------------------------------- | ------------------------------ |
| `getCurrentDraw(holderNumber)`     | `this_month`                   |
| `getRecentHistory(holderNumber)`   | `last_six_month`               |
| `getUnclaimedPrizes(holderNumber)` | `unclaimed_prize`              |
| `check(holderNumber, period)`      | One of the three periods above |

Options are `endpoint`, `timeoutMs`, `minIntervalMs` and an injectable `fetch`. The default endpoint is `https://www.nsandi.com/premium-bonds-have-i-won-ajax`. Requests are serialized and spaced at least five seconds apart per client instance. Reuse one instance; separate instances/processes do not share a limiter. Coordinate scheduled jobs yourself. Timeout covers the HTTP request and body reading, beginning after queue/rate-limit waiting. A custom fetch implementation should honor its abort signal to release resources.

The library result contains `period`, `holderNumber`, `status`, `prizes`, `totalPrizeValue` (GBP), `totalPrizeValuePence`, `retrievedAt` (UTC ISO timestamp), and `raw`. Raw response fields are preserved for inspection and are sensitive. Each prize has `bondNumber`, `amount`, `amountPence`, `drawDate`, `raw` and `deduplicationKey`. `PremiumBondsError.code` distinguishes `validation`, `http`, `network` and `timeout`; HTTP errors also contain `httpStatus`.

No requests are retried, including 403, 429, redirects and access challenges. Cookies are omitted, redirects are rejected, and there is no cookie persistence or access-restriction bypass. HTML or malformed JSON is a validation error rather than a no-win result.

## CLI usage

The CLI uses `NSANDI_HOLDER_NUMBER` for its holder number. Configure it privately in your shell or environment settings; avoid putting the number in shell history or committed files. This variable is a CLI convention, not an SDK requirement.

After installing the package, run:

```sh
npx premium-bonds-check --period this_month
npx premium-bonds-check --period last_six_month
npx premium-bonds-check --period unclaimed_prize
npx premium-bonds-check --period this_month --json
```

The default period is `this_month`. Human output includes status, prize count, total and individual prizes. JSON output includes the requested period, prizes, totals in pounds and integer pence, and retrieval timestamp. CLI output omits the holder number and top-level raw response. Prize bond numbers are still personal financial information; protect stored output. Failures exit with code 1 and sanitized error messages.

When developing in this checkout, use `npm run check -- --period this_month`. `.env.example` describes the holder-number variable; `.env` is not automatically loaded. To load a private file explicitly:

```sh
node --env-file=.env --import tsx src/cli.ts --period this_month
```

## Response interpretation and limitations

The observed `no_win` envelope has string `header`, `tagline`, `holder_number` and an array `history`. An empty history or the exact placeholder `{prize: "0", bond_number: "0", date: ""}` produces no prizes and a zero total. Non-placeholder history with `no_win` is rejected to avoid hiding data. The response holder must exactly match the requested holder.

**Winning responses have not been observed.** Tests use a provisional `status: "win"` envelope with the same fields and string `prize`, `bond_number`, `date` records. This is an explicit hypothesis, not confirmation of NS&I's actual winning schema. Unknown statuses, missing fields, malformed amounts, blank dates/bonds and contradictory results produce validation errors. Supporting an actual winning envelope requires a redacted real example and corresponding schema/tests; never infer no winnings from an unsupported response.

Amounts accept pounds, optional leading `£`, correctly grouped thousands separators, and up to two decimal places. Integer pence arithmetic avoids floating point summation. Zero/negative winnings and unsafe numeric totals are rejected. Only valid ISO `YYYY-MM-DD` dates are normalized; uncertain date strings (including month labels and ambiguous numeric dates) remain in `raw.date` with `drawDate: null`, rather than being guessed. Additional JSON fields remain in library raw data.

Duplicate normalized records use the tuple `[drawDate ?? raw.date, bondNumber, amountPence]`. Repeated copies collapse; different bonds or amounts in the same draw remain separate. Original history remains available in `raw`. Identical legitimate prizes with identical bond/date/amount cannot be distinguished without an upstream prize identifier. Date/bond alone is not always a sufficient uniqueness constraint. A future Sheets integration should upsert on the stable key, keep raw dates when unresolved, and reconcile keys if date normalization changes. No persistence is implemented here.

## Development and package checks

From the repository checkout:

```sh
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
npm pack --dry-run
```

The lockfile pins dependencies. Unit tests use synthetic responses and a local mock HTTP server, never NS&I. `npm run format` applies oxfmt formatting; `npm run lint:fix` applies safe oxlint fixes. Lint warnings fail the check. Build output, package tarballs and private environment files are ignored by Git.

`npm pack` builds the package through its `prepack` script. Before a release, inspect the dry-run file list, then install the tarball in a separate application and verify the SDK import and CLI. The package publishes compiled files from `dist/`, along with npm's standard package metadata and documentation. It does not package tests or private environment files.

Publishing is a separate release action: after checks pass and the release metadata is reviewed, a maintainer with npm publishing access can run `npm publish`. Building, packing, pushing to GitHub and publishing a cloud environment do not publish an npm package.

## Live smoke test

```sh
npm run smoke
```

Run only with `NSANDI_HOLDER_NUMBER` configured and NS&I network access permitted. This makes **one** current-draw request, validates the response, and prints only status and prize count. It is not part of `npm test`. Network failures, HTTP denial/rate limiting and non-JSON challenges are reported without retries or workarounds. Default endpoint access requires the `www.nsandi.com` domain where outbound networking is restricted.

A successful no-win smoke test validates the observed no-win format. It does not validate the provisional winning-response schema.

## Future integrations

The standalone client can be imported into a read-only MCP server, a monthly scheduler or a Sheets adapter. An MCP wrapper would need the MCP SDK, three read-only tool definitions, secure holder-number configuration, sanitized result/error mapping and an appropriate stdio or HTTP transport. Reuse one client for rate limiting. Scheduled checks need job execution and secure environment configuration; Sheets needs authenticated API access and durable upsert keys. These integrations, hosting, databases and queues are intentionally not implemented.

## License

The package is currently `UNLICENSED`: no open-source reuse license has been granted. Choose a license before publication if you intend to permit reuse. See `LICENSE`.
