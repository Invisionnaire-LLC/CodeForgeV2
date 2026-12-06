# Performance budgets

First numbers from M2 (spec 12). `packages/server/src/budgets.test.ts` measures them and fails CI
above the ceilings. Measured on Windows 11 x64, Node 26.14, in-memory SQLite, 2026-12-05.

| Metric                                                    | Measured                   | CI ceiling | Notes                                    |
| --------------------------------------------------------- | -------------------------- | ---------- | ---------------------------------------- |
| Shell snapshot, 50 projects / 500 threads                 | 192.6 KB                   | 400 KB     | About 385 B per thread summary           |
| Live delta overhead per message                           | 157 B                      | 200 B      | Large next to two-word chunks; see below |
| Thread snapshot, 5,000-item thread                        | 1.05 MB                    | 2.5 MB     | Bounded to 2,000 items; `hasOlder` set   |
| Commit latency, heavy stream (1,000 growing text updates) | p50 0.09 ms, p95 0.20 ms   | p95 20 ms  | In-memory; file-backed WAL is slower     |
| Real Claude turn (write a file)                           | 61.3k in / 223 out, 14.3 s | —          | Mostly the CLI's system prompt and cache |

Web client (M7, `scripts/check-web-budget.ts`, gzipped): entry script 225.4 KB (ceiling 280 KB),
all scripts 308.1 KB (400 KB), all CSS 6.5 KB (12 KB). Desktop payloads per platform are in
`packages/desktop/scripts/budget.ts`; the macOS and Linux ceilings are estimates until CI measures
them.

Not measured yet: time to first paint for a long thread, re-render counts per delta, server memory
after an hour, cold start, installer size in CI (M6).

## Follow-ups

- **Live delta overhead:** subscription ids and item ids repeat on every chunk. Coalescing deltas
  per item for a frame on the server, or a shorter per-connection item handle, would cut it to
  well under 50 B.
- **Coalesced text updates** send the item's full text each batch window. Fine for M2 replies;
  switch to appends if long outputs show up in the wire numbers.
