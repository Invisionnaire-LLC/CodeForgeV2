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
| Text injected into agents (tool list, instructions, M8)   | 3,406 B                    | 3.5 KB     | Paid on every turn; bumps are reviewed   |

The text injected into agents was 1,417 B against 1.5 KB until `save_module` and `get_module`
(decision 319, 2026-12-12) raised the ceiling to 2 KB. How to write a module is not in it: `get_module`
returns that guide only when an agent asks. With
`save_artifact` and `get_artifact` (decision 360, 2026-12-16) it was 2,794 B and the ceiling 3 KB.
Asking agents to write only at major steps (decision 362, 2026-12-16) makes it 2,924 B.
`set_theme` taking a whole theme as JSON, with its format sent only for `help` (decision 368,
2026-12-17), makes it 2,995 B. `start_thread` (decision 381, 2026-12-18) makes it 3,406 B and
raises the ceiling to 3.5 KB; its description carries the one rule that matters, to ask the user
before starting threads.

Web client (M7, `scripts/check-web-budget.ts`, gzipped): entry script 251.6 KB (ceiling 280 KB),
all scripts 346.8 KB (400 KB), all CSS 7.9 KB (12 KB), measured 2026-12-06 with the module board and icons (decision 183). Measured 2026-12-08 with
code highlighting and diagrams (decisions 235, 236): entry script 271.9 KB, app scripts 375.8 KB
(400 KB), all CSS 11.6 KB. What a reply may need to be drawn is budgeted on its own, 303.6 KB
against 320 KB: the code highlighter with 25 grammars (36.6 KB) and the diagram renderer with
every diagram type (267.0 KB), each one file a client fetches the first time a reply needs it. With
reply images and the page frame (decisions 237, 238): entry script 273.1 KB, app scripts 377.0 KB,
reply scripts 303.7 KB, all CSS 11.6 KB. With Settings and Schedules loading on demand
(decision 270, 2026-12-09): entry script 263.4 KB, app scripts 398.7 KB, reply scripts 303.7 KB,
all CSS 12.0 KB. A language catalog other than English is budgeted on its own and is not part of
the app scripts (decision 271): the Spanish one is 16.5 KB against 24 KB, and the app scripts are
382.2 KB. With the shared schemas on zod/mini (decision 273): entry script 245.6 KB, app scripts
365.2 KB. With Tailwind and the first shadcn component, the button (decision 283): entry
script 255.3 KB, app scripts 374.9 KB, all CSS 14.7 KB against a ceiling raised to 16 KB.
With a reply's table copy menu and file chips (decision 303, 2026-12-10): entry script
273.1 KB, app scripts 401.3 KB against a ceiling raised to 420 KB, all CSS 15.1 KB. The app
scripts were already at 399.8 KB before them, after the gateway-accounts Settings (decision 300).
With
artifacts (decision 360, 2026-12-16): entry script 281.9 KB, app scripts 443.4 KB, all CSS 16.3 KB,
against ceilings raised to 285, 450 and 17 KB; before them they stood at 280.0, 435.3 and 16.0 KB.
With the theme editor, the extra theme tokens and the built-in Cyber theme (decision 368,
2026-12-17): entry script 285.1 KB, app scripts 450.0 KB, all CSS 16.7 KB, against ceilings
raised to 290 and 460 KB; before them they stood at 283.3, 445.5 and 16.3 KB.
With the events themes animate (decision 376, 2026-12-18): entry script 290.6 KB, app scripts
458.5 KB, against an entry ceiling raised to 295 KB; before them they stood at 289.4 and 457.2 KB.
With themes' particles (decision 379, 2026-12-18): entry script 292.1 KB, app scripts 461.6 KB
(the particle engine 1.5 KB of it, a file loaded only when a theme has emitters), against an app
ceiling raised to 465 KB; editing a sent message (decision 378) had taken them to about 460 KB.
Desktop payloads per platform are in
`packages/desktop/scripts/budget.ts`. Measured 2026-12-05 (unsigned, Electron 45.6.1):

| Platform             | Installer | Unpacked | Files | Ceilings (installer / unpacked / files) |
| -------------------- | --------- | -------- | ----- | --------------------------------------- |
| macOS arm64 (dmg)    | 104.5 MB  | 252.9 MB | 71    | 125 MB / 300 MB / 110                   |
| Linux x64 (AppImage) | 95.3 MB   | 269.8 MB | 33    | 120 MB / 320 MB / 45                    |

The signed macOS build of 2026-12-10 is 106.1 MB, 254.4 MB and 94 files: the web client now
loads Settings, Schedules, the language catalogs and other pieces as chunks of their own, so the
file ceiling went to 110 (decision 301). Windows and Linux were not measured then.

The Linux tar.gz is 113.5 MB; the budget checks the AppImage. macOS counts the framework's
symbolic links as files but does not follow them.

Not measured yet: time to first paint for a long thread, re-render counts per delta, server memory
after an hour, cold start, installer size in CI (M6).

## Follow-ups

- **Live delta overhead:** subscription ids and item ids repeat on every chunk. Coalescing deltas
  per item for a frame on the server, or a shorter per-connection item handle, would cut it to
  well under 50 B.
- **Coalesced text updates** send the item's full text each batch window. Fine for M2 replies;
  switch to appends if long outputs show up in the wire numbers.
