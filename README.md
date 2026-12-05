# Premium Bonds client

A TypeScript client that calls the same endpoint as the [NS&I Premium Bonds prize checker](https://www.nsandi.com/prize-checker). Requires Node.js 22+ and uses ES modules.

## Choose a lookup

| What do you want to check?     | Call                                        | NS&I period sent                    |
| ------------------------------ | ------------------------------------------- | ----------------------------------- |
| This month’s draw              | [`getThisMonthsDraw()`](#this-months-draw)  | `this_month`                        |
| Wins in the last six months    | [`getLastSixMonths()`](#last-six-months)    | `last_six_month`                    |
| Prizes NS&I lists as unclaimed | [`getUnclaimedPrizes()`](#unclaimed-prizes) | `unclaimed_prize`                   |
| All three together             | [`getPrizes()`](#combined-prizes)           | All three periods, one request each |

All four methods use the same NS&I endpoint: `POST https://www.nsandi.com/premium-bonds-have-i-won-ajax`. The client sends the holder number in `field_premium_bond_number` and selects the lookup with `field_premium_bond_period` in the form-encoded body.

## Installation

To try the client from a checkout before its first npm release, run these commands in the repository:

```sh
npm ci
npm pack
```

`npm pack` builds the library and prints the tarball filename. From your consuming project, install that file with `npm install /absolute/path/to/the-tarball.tgz`.

Once the package is published, install it by name:

```sh
npm install premium-bonds-client
```

## Usage

Supply the holder number as a string in the constructor. Reuse the same client for subsequent checks.

```ts
import { PremiumBondsClient } from "premium-bonds-client";

const holderNumber = process.env.NSANDI_HOLDER_NUMBER;
if (!holderNumber?.trim()) {
  throw new Error("Set NSANDI_HOLDER_NUMBER before running this example");
}

const client = new PremiumBondsClient({ holderNumber });
const result = await client.getThisMonthsDraw();

console.log(result.status, result.totalPence);
```

Each client is bound to one holder. Missing or blank holder numbers are rejected at construction.

## Lookup responses

The examples use fictional prizes for one holder. All methods return promises. `amountPence` and `totalPence` are integer pence (£25 = 2500). `drawMonth` is the prize month (`YYYY-MM`, or `null` if unknown). `retrievedAt` is the UTC time the client read the response.

### This month's draw

`await client.getThisMonthsDraw()` → `ThisMonthsDrawResult`

Read the top-level `drawMonth` once for the whole list. Compare `status` with the exported `WIN` or `NO_WIN` constant.

```json
{
  "status": "WIN",
  "drawMonth": "2026-10",
  "prizes": [
    {
      "bondNumber": "EXAMPLE-A",
      "amountPence": 2500
    }
  ],
  "totalPence": 2500,
  "retrievedAt": "2026-10-05T10:00:00.000Z"
}
```

With no wins, the response has `status: "NO_WIN"`, `drawMonth: null`, `prizes: []`, and `totalPence: 0`.

### Last six months

`await client.getLastSixMonths()` → `LastSixMonthsResult`

Use each prize’s own `drawMonth` to group history by month. A successful empty history has `status: "NO_WIN"`, an empty array, and a zero total.

```json
{
  "status": "WIN",
  "prizes": [
    {
      "bondNumber": "EXAMPLE-B",
      "amountPence": 5000,
      "drawMonth": "2026-09"
    }
  ],
  "totalPence": 5000,
  "retrievedAt": "2026-10-05T10:00:05.000Z"
}
```

### Unclaimed prizes

`await client.getUnclaimedPrizes()` → `UnclaimedPrizesResult`

NS&I lists prizes here after 18 months without a claim. Check `prizes.length`: an empty list with a zero total means NS&I listed no unclaimed prizes for this holder. It does not establish whether a recent prize has been paid.

```json
{
  "prizes": [
    {
      "bondNumber": "EXAMPLE-C",
      "amountPence": 2500,
      "drawMonth": "2024-01",
      "isListedAsUnclaimed": true
    }
  ],
  "totalPence": 2500,
  "retrievedAt": "2026-10-05T10:00:10.000Z"
}
```

### Combined prizes

`await client.getPrizes()` → `PrizesResult`

Use this for one list across all three lookups, including older unclaimed prizes. Matching records count once toward `totalPence`. The list is sorted by newest month, highest amount, then bond number, with unknown months last.

```json
{
  "prizes": [
    {
      "bondNumber": "EXAMPLE-A",
      "amountPence": 2500,
      "drawMonth": "2026-10",
      "isThisMonthsDraw": true,
      "isListedAsUnclaimed": false
    },
    {
      "bondNumber": "EXAMPLE-B",
      "amountPence": 5000,
      "drawMonth": "2026-09",
      "isThisMonthsDraw": false,
      "isListedAsUnclaimed": false
    },
    {
      "bondNumber": "EXAMPLE-C",
      "amountPence": 2500,
      "drawMonth": "2024-01",
      "isListedAsUnclaimed": true,
      "isThisMonthsDraw": false
    }
  ],
  "totalPence": 10000,
  "checks": {
    "thisMonth": {
      "status": "WIN",
      "retrievedAt": "2026-10-05T10:00:00.000Z"
    },
    "lastSixMonths": {
      "status": "WIN",
      "retrievedAt": "2026-10-05T10:00:05.000Z"
    },
    "unclaimed": {
      "status": "WIN",
      "retrievedAt": "2026-10-05T10:00:10.000Z"
    }
  }
}
```

| Prize flag            | Meaning when true                         |
| --------------------- | ----------------------------------------- |
| `isThisMonthsDraw`    | This month’s lookup included this prize.  |
| `isListedAsUnclaimed` | The unclaimed lookup included this prize. |

A flag is `false` for confirmed absence from that lookup and `null` when the lookup failed or the match is ambiguous. Matching uses bond number, amount, and draw date or month. Records with unknown months stay separate across sources.

### Partial results and errors

Read `checks` before treating the combined total as complete. If the unclaimed request times out, for example, `checks.unclaimed` becomes:

```json
{
  "status": "ERROR",
  "error": {
    "code": "timeout"
  }
}
```

The combined result still includes prizes from successful checks, with `isListedAsUnclaimed: null`. If all three lookups fail, the promise rejects with an `AggregateError`; its `errors` array follows request order (this month, last six months, unclaimed).

Each single-lookup method rejects with a `PremiumBondsError` on failure. Its `code` is `invalid_holder`, `validation`, `http`, `network`, or `timeout`. HTTP failures include `httpStatus`. Zod validates incoming JSON, and the client checks that the records agree with the holder and win status.

### Inspect the upstream response

Pass `{ includeRaw: true }` to any method. For example, `(await client.getThisMonthsDraw({ includeRaw: true })).raw` contains the parsed NS&I response. For combined results, look under each successful check, such as `checks.thisMonth.raw`. Raw payloads can contain holder and bond numbers.

## Client options

| Option          | Default                     | Purpose                                                    |
| --------------- | --------------------------- | ---------------------------------------------------------- |
| `holderNumber`  | Required                    | Holder to check                                            |
| `endpoint`      | NS&I prize-checker AJAX URL | HTTP(S) endpoint override                                  |
| `timeoutMs`     | `15000`                     | Request and response-body timeout, excluding queue waiting |
| `minIntervalMs` | `5000`                      | Minimum request spacing per client                         |
| `fetch`         | Native `fetch`              | Injectable transport                                       |

Requests run sequentially per client. At the default spacing, the third combined lookup starts at least ten seconds after the first. Queue time is excluded from `timeoutMs`. A timed-out transport must settle before the next request starts, so an injected fetch implementation should honor cancellation. Each client manages its own queue. Requests use no automatic retries, cookies, or redirects.

NS&I may change its endpoint. Verify important results with the [official prize checker](https://www.nsandi.com/prize-checker).

## License

MIT; see `LICENSE`.
