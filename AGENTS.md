# Premium Bonds client

This is a TypeScript ESM library for the endpoint used by the NS&I Premium Bonds prize checker. The package supports Node.js 22 and later. CI uses Node.js 24. Use npm and the committed lockfile.

## Repository layout

| Location                         | Responsibility                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/index.ts`                   | Public entry point. Export the supported client, errors, constants, and types explicitly.         |
| `src/client.ts`                  | Public methods, request scheduling, timeouts, and HTTP transport.                                 |
| `src/response.ts`                | Zod validation of upstream JSON, holder matching, and prize normalization.                        |
| `src/results.ts`                 | Standalone formatters for public responses, including the combined lookup.                        |
| `src/types.ts`, `src/errors.ts`  | Client options, result types, and structured errors.                                              |
| `tests/`                         | Vitest coverage for response parsing, result formatting, scheduling, and HTTP transport.          |
| `demo/`                          | GitHub Pages demo and local live relay. The demo uses the library through its public entry point. |
| `scripts/`, `.github/workflows/` | Build and live smoke scripts, CI, Pages deployment, and Release Please publishing.                |

## Coding conventions

- Use names that describe the domain or the role of a value. Prefer `is`, `has`, `can`, or `should` for booleans where they read naturally.
- Group imports by module. Keep public client methods together before private helpers, and leave blank lines between declarations. Follow the existing TypeScript ESM convention of `.js` extensions in relative source imports.
- Keep request coordination in the client and response shaping in standalone formatter functions. Make the association between a lookup and its result explicit when combining results.
- Use the repository’s Oxfmt and Oxlint scripts. Release Please generates `CHANGELOG.md`, which Oxfmt excludes.
- Write the main README for someone installing the published npm package. Keep quickstarts focused on the API call and show representative output. Update response examples and the demo when the public contract changes. Use fictional holder and bond numbers in examples and fixtures.

## Lookup and response contracts

NS&I uses one form-encoded POST endpoint, `https://www.nsandi.com/premium-bonds-have-i-won-ajax`. The request fields are `field_premium_bond_number` and `field_premium_bond_period`.

| Method                 | Period                            | Result                                                                       |
| ---------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| `getThisMonthsDraw()`  | `this_month`                      | `WIN` or `NO_WIN`, with one top-level `drawMonth` and compact prize entries. |
| `getLastSixMonths()`   | `last_six_month`                  | `WIN` or `NO_WIN`, with a month on each prize.                               |
| `getUnclaimedPrizes()` | `unclaimed_prize`                 | The unclaimed list NS&I reports after its 18-month threshold.                |
| `getPrizes()`          | `this_month` and `last_six_month` | Deduplicated recent prizes, their total, and two check outcomes.             |

- Keep the unclaimed lookup separate from recent prize totals. The unclaimed listing describes what NS&I lists under its 18-month threshold. An absent prize has no confirmed claim or payment status.
- Use integer pence and string bond numbers. Format a known draw month as `YYYY-MM` and use `null` for unknown months. Keep precise dates internal for matching records where available. Match overlapping records by bond, amount, and draw when the match is unambiguous.
- Validate the upstream payload with Zod before normalization. Verify the holder number and reject contradictory win or prize data. NS&I’s valid zero-prize placeholder becomes an empty list. Expose the upstream payload only when callers request `includeRaw`.
- In `getPrizes().checks`, use `OK` for a valid response, including an empty one, and `ERROR` for a failed lookup. Return available prizes when one lookup fails and reject with `AggregateError` when both fail. `isThisMonthsDraw` is `null` when membership cannot be established.
- Each client serializes its requests and spaces request starts by at least 250 ms by default. The timeout covers the request and body read. Queue time is separate, and a timed-out transport must settle before the next request starts.

## Verification

```sh
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

Use `npm run format` to apply Oxfmt. Keep routine tests offline with synthetic responses and local mock endpoints. The optional `npm run smoke` makes a live request using `NSANDI_HOLDER_NUMBER`. Keep real holder numbers and raw responses out of logs, fixtures, and commits.

For demo changes, run `npm run demo:build` to verify the Pages artifact. Pages defaults to sample data. Live requests use the loopback relay from `npm run demo` or a configured HTTPS relay because NS&I does not allow direct cross-origin requests from Pages. See [demo setup](demo/README.md).
