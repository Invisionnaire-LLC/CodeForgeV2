# To do

Work set aside for later. Decisions and what was done live in `notes/decisions.md`.

## Later

- **Install themes from GitHub.** Built-in themes and editor-theme import work today. Installing
  a theme from a GitHub repository needs a sandboxed JavaScript engine to run its code safely
  (decision 119 in `notes/decisions.md`).

## Parked (no decision yet)

- **Background work and wake runs.** Scheduled tasks run while the CodeForge server is running.
  Waking the computer (or a stopped app) to run them, and the server's `pendingBackgroundWork`
  report, are not built.
- **Hand walks of scenarios S31, S35, S40 and S50** (`Specs For building/15-scenarios.md`): checks
  that need a person and a real provider, not automated tests.
- **Auto-update.** Signed and notarized macOS builds exist (`pnpm --filter @codeforge/desktop
  dist:mac:signed`); updates are still installed by hand.
