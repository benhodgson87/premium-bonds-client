# Premium Bonds client

A TypeScript client for the **unofficial, unsupported** NS&I Premium Bonds prize-checker endpoint. Requires Node.js 22+ and uses ES modules.

## Installation

```sh
npm install premium-bonds-client
```

## Usage

Supply the holder number as a string in the constructor. Reuse the same client for subsequent checks.

```ts
import { PremiumBondsClient } from "premium-bonds-client";

// Obtain holderNumber securely in your application.
const client = new PremiumBondsClient({ holderNumber });
const result = await client.getThisMonthsDraw();

console.log(result.status, result.totalPence);
```

Each client is bound to one holder. Missing or blank holder numbers are rejected at construction.

| Method                 | Checks            | Result                                                                    |
| ---------------------- | ----------------- | ------------------------------------------------------------------------- |
| `getPrizes()`          | All three         | Deduplicated prizes, `totalPence`, and `checks`                           |
| `getThisMonthsDraw()`  | `this_month`      | Status, draw month, and prizes containing only bond number and pence      |
| `getLastSixMonths()`   | `last_six_month`  | Status and prizes with their draw months                                  |
| `getUnclaimedPrizes()` | `unclaimed_prize` | Prizes listed by NS&I as unclaimed, each with `isListedAsUnclaimed: true` |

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

Each single lookup returns `prizes`, `totalPence`, and an ISO `retrievedAt` timestamp. The draw and history methods also return a `status` matching the exported `WIN` or `NO_WIN` constant. A no-win placeholder becomes an empty array. Amounts are integer pence and bond numbers are strings. Recognized dates produce a `YYYY-MM` draw month. An unknown month is `null`. The draw method places the month at the top level. Prizes are ordered by newest month, highest amount, then bond number, with unknown months last.

`getPrizes()` fetches all three periods through the same request queue. Its `checks.thisMonth`, `checks.lastSixMonths`, and `checks.unclaimed` each carry a status and retrieval time on success. A failed check carries `status: "ERROR"` and an error code, plus the HTTP status when available. Successful checks still contribute to the total. If all three checks fail, the client throws an `AggregateError` containing their errors in lookup order.

Merged prizes include `isThisMonthsDraw` and `isListedAsUnclaimed`. Each indicates membership in its lookup and becomes `null` when the lookup failed or a match is ambiguous. NS&I lists prizes that have gone unclaimed for 18 months. Absence from that list does not establish payment. The merge groups matching bonds and amounts by draw. A month-only record can match a full date when the day is unambiguous. Records without recognizable months stay separate across sources.

Pass `{ includeRaw: true }` to any method to include the original parsed response (including holder number and upstream status). Single lookups put it in `raw`; merged results place it in each successful check. Raw responses and bond numbers contain personal financial information.

`PremiumBondsError.code` is one of `validation`, `invalid_holder`, `http`, `network`, or `timeout`. HTTP errors also expose `httpStatus`. Unexpected or contradictory responses raise errors rather than returning a false no-win result.

## Limitations

NS&I may change or restrict this endpoint without notice. Verify important results with the official prize checker.

Unsupported response shapes fail validation.

## License

MIT; see `LICENSE`.
