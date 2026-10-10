# Premium Bonds client

A small TypeScript library for the **unofficial, unsupported** NS&I Premium Bonds prize-checker endpoint. Requires Node.js 22+ and uses ES modules. The package has not yet been published to npm.

## Installation

Once available on npm:

```sh
npm install premium-bonds-client
```

## Usage

Supply the holder number as a string in the constructor. The library does not read environment variables. Reuse the same client for subsequent checks.

```ts
import { PremiumBondsClient } from "premium-bonds-client";

// Obtain holderNumber securely in your application.
const client = new PremiumBondsClient({ holderNumber });
const result = await client.getCurrentDraw();

console.log(result.status, result.totalPrizeValuePence);
```

Each client is bound to one holder. Missing or blank holder numbers are rejected at construction.

| Method                 | Check mode                   |
| ---------------------- | ---------------------------- |
| `getCurrentDraw()`     | `this_month`                 |
| `getRecentHistory()`   | `last_six_month`             |
| `getUnclaimedPrizes()` | `unclaimed_prize`            |
| `check(mode)`          | Any of the three modes above |

### Options

| Option          | Default                     | Purpose                                                    |
| --------------- | --------------------------- | ---------------------------------------------------------- |
| `holderNumber`  | Required                    | Holder to check                                            |
| `endpoint`      | NS&I prize-checker AJAX URL | HTTP(S) endpoint override                                  |
| `timeoutMs`     | `15000`                     | Request and response-body timeout, excluding queue waiting |
| `minIntervalMs` | `5000`                      | Minimum request spacing per client                         |
| `fetch`         | Native `fetch`              | Injectable transport                                       |

Requests are serialized per client. A timeout rejects the caller immediately, but subsequent requests wait until the underlying transport and response-body read settle. An injected transport that ignores cancellation and never settles will keep later requests queued; queue waiting is excluded from `timeoutMs`. Separate clients and processes do not share a rate limiter. There are no automatic retries, cookie persistence, or redirects.

### Results and errors

Results contain `mode`, `holderNumber`, `status`, `prizes`, `totalPrizeValue`, `totalPrizeValuePence`, `retrievedAt`, and `raw`. A valid `no_win` response has no prizes and a zero total.

Each prize contains `bondNumber`, `amount`, `amountPence`, `drawDate`, `drawMonth`, `deduplicationKey`, and `raw`. Monetary calculations use integer pence; pound values are conveniences. Valid ISO dates populate `drawDate`. Recognized English month labels and ISO year-month values populate `drawMonth` without inventing a day. Unrecognized dates retain their raw value.

Duplicate normalized records collapse by date (or month/raw date), bond number, and amount. Distinct bonds or amounts remain separate. Identical legitimate prizes cannot be distinguished without an upstream identifier; original records remain in `raw`.

`PremiumBondsError.code` is one of `validation`, `invalid_holder`, `http`, `network`, or `timeout`. HTTP errors also expose `httpStatus`. Unexpected or contradictory responses raise errors rather than returning a false no-win result.

Results and raw responses contain personal financial information. Select the fields your application needs and avoid logging holder numbers, bond numbers, or raw responses.

## Limitations

NS&I may change or restrict this endpoint without notice. Verify important results with the official prize checker.

**The winning-response schema remains provisional.** Only a live no-win response has been verified; winning tests use synthetic fixtures. Unsupported response shapes fail validation.

## Development

```sh
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
```

Tests use mocked responses and a local HTTP server; they never call NS&I. `npm run format` formats the repository.

For an explicitly invoked single live check, configure `NSANDI_HOLDER_NUMBER` privately and run `npm run smoke`. This developer-only script is excluded from the package and default tests. In proxy-backed Node environments, enable supported environment-proxy handling as required. No live request is retried.

## License

MIT; see `LICENSE`.
