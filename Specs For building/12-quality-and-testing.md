# 12 — Quality and Testing

## Tooling baseline

TypeScript strict with no implicit any and no unchecked indexed access; a fast linter and
formatter (oxlint/oxfmt or Biome or ESLint+Prettier — pick one, record it); a test runner with
browser mode for component tests (Vitest); Playwright for end-to-end; a package-boundary checker
(dependency-cruiser or lint rules); an unused-code checker (knip); a CI script that runs
"checks for changed packages" quickly, plus a full pipeline in CI.

## Custom lint rules worth writing early

1. No `any`; no non-null assertions in core.
2. Core packages cannot import I/O modules (fs, child_process, net) — I/O only through injected
   interfaces.
3. Domain tables are written only from the commit module.
4. No user-facing string literals outside the i18n catalog in UI code.
5. Comments only for constraints or non-obvious reasons, never narration.
6. React effects only to sync external systems; derive in render, act in handlers.

## Test layers

| Layer | What | Notes |
|---|---|---|
| Unit (pure) | deciders, reducers, path utils, diff parsing, theme import, version comparison | No database, no clock |
| Commit/DB | idempotent receipts, atomic rollback on failure, guarded commit drops, migrations from fixtures | In-memory or temp-file SQLite |
| Race | interrupt during start, steer during completion, double-submit same command id, answer after run ended | Deterministic fake clock and controlled adapter |
| Crash recovery | stop the process between commit and job, restart, assert resume or retire; crash-loop cap; no orphan processes after server death (process tree reaping) | The most valuable suite |
| Liveness | provider exits before first frame, request never answered, silence after Stop, force stop | Fake clock; no real waiting |
| Adapter replay | recorded real-provider traffic through adapter + core | Fixtures versioned; record tool provided |
| Wire | schema round-trip, skew simulation (old client/new server and reverse), size budgets | |
| Client runtime | reconnect, gap resync, history merge, optimistic rollback | Fake transport/clock |
| Component | key UI pieces in a real browser engine | `await using`-style cleanup helpers |
| End to end | desktop and web against the replay provider: scenario scripts | Scenarios named after user stories |
| Packaging | installer smoke and size budget | CI per platform |

## Rules for tests

- No sleeps or polling; drain async work deterministically (await the queue idle, advance fake
  time).
- A bug fix lands with a test that fails before the fix.
- Tests use synthetic model names so adding a real model never edits tests.
- Provider behavior is proven with recorded fixtures; hand-written frames only for failures a real
  provider cannot trigger.
- Every MUST in this spec maps to at least one named test. Keep a checklist file in the repo
  linking rule → test.

## Performance budgets (set numbers in milestone 2, enforce in CI)

Define and measure, then fail CI on regression beyond a tolerance:

- Shell snapshot size for 50 projects and 500 threads.
- Thread open snapshot size and time-to-first-paint for a 5,000-item thread.
- Bytes per streamed delta on the wire; deltas per second a single viewer can sustain.
- Commit latency p95 under a simulated heavy stream.
- Re-render counts per streamed delta (sidebar must not re-render).
- Server memory after 1 hour of simulated activity (no unbounded growth).
- App cold start to interactive; server start to ready.
- Installer size, unpacked size and file count per platform.
- From M8, the byte size of any text CodeForge injects into agents (instructions, tool list and
  descriptions). Growth needs an explicit, reviewed bump, because it is paid on every turn.

## Observability

Structured logs with correlation ids (command id, thread id, run id); counters and histograms for
commit time, job latency, queue depth, subscriber buffer overflows, adapter errors by
classification; a local diagnostics page showing them. No conversation content or secrets in
logs; an opt-in diagnostics bundle redacts paths.

## Documentation inside the new repo

Short internal docs only for decisions and traps (why projections are authoritative, why jobs are
lane-ordered, provider traps list, packaging budget reasoning). User docs describe tasks, not
buttons. Do not commit plans or scratch notes; do not document what the code and types already
say.

## Security review checklist (before v1)

Path escape tests, token handling and redaction, pairing abuse tests, WebSocket origin checks,
dependency audit, Electron hardening checklist, secrets never logged, update signature
verification.
