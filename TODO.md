# To do

Work set aside for later. Decisions and what was done live in `notes/decisions.md`.

## Later

- **Install themes from GitHub.** Built-in themes and editor-theme import work today. Installing
  a theme from a GitHub repository needs a sandboxed JavaScript engine to run its code safely
  (decision 119 in `notes/decisions.md`).

- **Onboarding that sets the app up from a few questions.** Today's first run (`Onboarding.tsx`,
  S01) only walks through adding a project and an account. The new one asks a short series of
  questions and configures CodeForge from the answers: each answer picks a board layout and
  the modules on it, and later questions can set other defaults.
  - First question: **"Agentic coding style"**, how closely the user reads the code the agent
    writes. Three answers, with names still to settle. Candidates:
    - **Craftsman**: reads the code thoroughly. A board built around the diff and the files,
      with the chat beside them.
    - **Co-pilot**: looks at the code a little. Chat first, with the changes in a smaller
      module to glance at.
    - **Director**: mostly does not look at the code. Chat and the preview, with the diff and
      files left off the board.
  - Still open: the other questions, the exact layout and modules behind each answer, whether
    the answers can be changed later from Settings, and whether it replaces or follows the
    current first-run steps.

## Parked (no decision yet)

- **Background work and wake runs.** Scheduled tasks run while the CodeForge server is running.
  Waking the computer (or a stopped app) to run them, and the server's `pendingBackgroundWork`
  report, are not built.
- **Hand walks of scenarios S31, S35, S40 and S50** (`Specs For building/15-scenarios.md`): checks
  that need a person and a real provider, not automated tests.
- **Auto-update.** Signed and notarized macOS builds exist (`pnpm --filter @codeforge/desktop
  dist:mac:signed`); updates are still installed by hand.
