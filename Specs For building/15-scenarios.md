# 15 — Scenarios

User stories written as steps and expected results. Each one becomes an end-to-end test against
the replay provider (named after the scenario id), and the ones marked **real** are also walked
by hand with a real provider before the milestone closes. When a scenario and another file
disagree, fix the spec; do not fix the test to match the code.

Format: **Given** starting state · **Do** steps · **Expect** observable results.

## First run and projects

**S01 — First launch (M6, real).** Given a fresh install with no data directory. Do: open the app.
Expect: the onboarding screen offers "add a project" and "set up a provider"; it detects
installed provider CLIs passively (no login prompts, no tool servers started); the data
directory is created under the installed-build root, never the dev root.

**S02 — Add a project (M1).** Do: add a folder. Expect: it appears in the sidebar with its folder
name; a non-Git folder works (Git features show "not a repository" instead of failing); adding
the same folder twice is rejected with `project_exists`; removing it archives its threads and
leaves every file on disk untouched.

**S03 — Missing workspace (M3).** Given a project whose folder was deleted. Do: send a message.
Expect: the run fails with `workspace_missing` and a "fix path" action; the server does not crash;
other projects keep working.

## Conversation

**S10 — Send and stream (M1, real at M2).** Do: create a thread, send "hello". Expect: the user
message shows immediately; the run status goes queued → starting → running → completed; text
streams without the view jumping; the sidebar dot changes with status; a title replaces the
placeholder shortly after, without blocking the run.

**S11 — Queue while busy (M3).** Given a running run. Do: send two more messages. Expect: both
appear as queued below the running turn, in order, each with a cancel control; cancelling one puts
its text back in the composer; the other starts only after the first run ends **and** its
checkpoint settles (or capture times out). If the user presses Stop instead, the queue pauses:
queued messages stay, and nothing starts until "resume queue" or a new send.

**S12 — Steer (M3, real).** Given a running run on a provider that can steer. Do: send with the steer
action. Expect: the message is marked pending, then delivered when the provider confirms; if the
turn ends before the agent reads it, it goes back into the queue at its original position and
runs next. Text produced before the steer was read stays above it. On a provider
that cannot steer, the steer action is not offered.

**S13 — Interrupt early (M3).** Do: send, then press Stop before any output. Expect: the interrupt
waits for the provider's turn-started signal (bounded), then cancels; the run ends as
interrupted, even if the provider then reports completion; open items show as stopped; no item
or ask stays "running"; the message returns to the composer if the provider had not started
it; the next message works in the same session.

**S13b — Unresponsive provider (M3).** Given a replay script that ignores Stop and then goes silent.
Expect: after the bound, a "no response" notice offers Force stop; Force stop kills the whole
process tree (no orphans left), the run ends interrupted, and the next send opens a fresh session.

**S14 — Approval (M2, real).** Given supervised mode. Do: ask the agent to run a command. Expect: an
ask shows the exact command and the provider's own options; the thread shows needs-input in the
sidebar; a desktop notification appears if the window is unfocused; approving continues the
run; declining is always possible, optionally with feedback text that the agent receives. On a phone
whose mode ceiling is below the thread's mode, the ask is visible but read-only.

**S15 — Question (M5, real).** Do: trigger an agent question with options. Expect: options render
with the provider's labels, a free-text answer is possible when the provider allows it, and
answering twice from two devices records one answer.

**S16 — Plan mode (M5, real).** Given a provider with plan items. Do: switch to plan mode, ask for a
plan. Expect: a plan card appears; "implement" leaves plan mode and starts a run carrying the
plan; sending another message instead refines it; the old card is marked superseded.

**S17 — Usage limit (M5).** Given a replay script that ends with a quota error. Expect: the run fails
as `usage_limit` with the reset time in local time; retry is disabled until then; nothing is
retried automatically.

**S17b — Wake run (M5, real).** Given an agent that starts a background task and ends its turn. Expect:
the thread keeps showing running while the task is pending; when it finishes, the provider's
follow-up turn appears as a run authored by the agent, with no user message; queued user messages
still run in order.

**S18 — Attachments (M2).** Do: paste an image and drop a file into the composer. Expect: previews,
remove buttons, size and type limits enforced before upload; the files are stored in the data
directory, never copied into the project.

## Durability

**S20 — Kill the server mid-turn (M3).** Given two threads streaming. Do: kill the server process,
start it again. Expect: both threads reconnect; each run either resumes (provider supports
resume) or ends as `process_lost` with retry offered; no thread stays "running" forever; no job
runs twice with a visible double effect.

**S20b — Crash loop (M3).** Given a replay script that crashes the server on every resume. Expect:
after the recovery cap the run fails with `process_lost`, the thread is usable, and the server
stays up. A run that was waiting on an approval when the server died is never continued
automatically and the approval is never auto-answered.

**S21 — Agent process dies (M3).** Do: kill only the agent process. Expect: a notice explains it,
the run resumes up to a capped number of times or fails as `process_lost`; open asks from the lost
process are dismissed.

**S22 — Laptop sleep / network loss (M3).** Do: disconnect the client for ten minutes while a run
finishes. Expect: on reconnect the client gets a snapshot (not thousands of events), the final
state is correct, unread markers are right, and nothing reorders.

**S23 — Duplicate submit (M1).** Do: resend a command with the same command id. Expect: the same
result and no second run.

**S24 — Slow viewer (M3).** Given a viewer on a throttled connection and a very chatty run. Expect:
server memory stays bounded, the viewer gets coalesced output and a resync marker, and the final
text is complete.

## Workspace

**S30 — Diff per run (M4).** Given a run that edited three files. Expect: the diff panel shows those
three files for that run, the thread diff shows all runs combined, and big or binary files show a
fallback.

**S31 — Rollback with conversation (M4, real).** Do: roll back to before run 3 of 5. Expect: the
files match the checkpoint, runs 3–5 are hidden (viewable under "show rolled back"), and the
agent no longer remembers them.

**S32 — Rollback refused (M4).** Given a provider without conversation rollback. Do: roll back.
Expect: rejected before any file changes, with an offer to restore files only (with a warning that
the agent's memory is unchanged).

**S33 — Dirty tree guard (M4).** Given local edits made outside CodeForge after the last checkpoint.
Do: roll back. Expect: refused unless the user confirms discarding them; the confirmation lists
the files.

**S34 — Worktree thread (M4).** Do: create a thread on a new worktree and branch. Expect: the worktree
is created next to the project, never inside it; the agent's cwd is the worktree; deleting the
thread offers to remove the worktree and refuses if it has uncommitted changes unless forced.

**S35 — Commit, push, PR (M4, real).** Do: commit with a generated message, push, open a PR on GitHub.
Expect: each step records a notice in the thread; auth problems show the `gh` sign-in hint;
the PR link and check status appear in the thread header.

**S36 — Terminal (M4).** Do: open two terminal tabs, run a long command, reload the client. Expect:
scrollback restores, input works, resize follows the panel, killing a tab ends only that process.

**S37 — Path escape (M4).** Do: request `../` paths, absolute paths and a symlink pointing outside the
project through every file and diff call. Expect: all rejected with `path_outside_project`.

**S38 — Project action (M7).** Do: create two actions ("dev server", "test"), drag to reorder, run one
from the thread header. Expect: the order persists for every client; the action runs in a
terminal tab in the thread's worktree; it can be stopped from that tab.

**S39 — Agent-written hook (M4).** Given a supervised thread whose agent added a pre-commit hook. Do:
commit from the thread header. Expect: the commit runs with hooks disabled, a notice says so and
offers to review the hook; after the user approves its exact contents, the next commit runs it;
if the hook changes, approval is needed again.

## Providers and accounts

**S40 — Two accounts (M5, real).** Given two Claude instances with different home directories. Do: run
a thread on each at the same time. Expect: each uses its own login, model catalog and session
state; neither sees the other's environment variables.

**S41 — Set up an account (M5, real).** Do: add an instance, press "set up". Expect: a terminal opens
running the provider's login command against that instance's home; on success the auth state
turns ok through a passive check, without restarting the app.

**S42 — Switch a thread's account (M5).** Do: move an idle thread to the other instance of the same
kind. Expect: allowed only if the adapter can carry context; the UI says what is lost first;
blocked while a run is active.

**S43 — Hidden capability (M5).** Given an instance whose adapter declares no steering and only one
permission mode. Expect: no steer action, no mode picker choices it cannot enforce, and a stored
mode it no longer offers shows as supervised.

## Remote

**S50 — Pair a phone (M6, real).** Do: create a pairing code on desktop, open the URL on a phone in the
same LAN, enter the code. Expect: the phone sees the thread list, can answer an ask, cannot open
a terminal (default scopes), and the code cannot be reused.

**S50b — Mode ceiling (M6).** Given a phone paired with the default ceiling (supervised). Expect: it
can send to supervised threads, sees full-access threads read-only, and cannot change any thread's
mode above supervised.

**S51 — Revoke (M6).** Do: revoke the phone. Expect: its socket closes within a second and its token
is rejected afterwards.

**S52 — Version skew (M6).** Given a client one protocol version older than the server. Expect: it
works with features it knows; a client below the server's minimum sees the update screen.

## Desktop

**S60 — Install and smoke (M6).** Expect: the Windows installer is under the size budget, installs per
user, launches, creates a replay thread, and quits with no orphan processes.

**S61 — Server crash in desktop (M6).** Do: kill the bundled server. Expect: the shell restarts it with
backoff, the UI shows reconnecting then recovers, and repeated crashes show the logs screen.

**S62 — Deep link and single instance (M6).** Do: open a `codeforge://thread/<id>` link while the app
runs. Expect: the existing window focuses that thread; no second app starts.

## Appearance

**S70 — Import a theme (M7).** Do: import a VS Code theme file and a Claude Code theme file. Expect: a
preview before applying; missing colors fall back to the base theme; low-contrast text pairs are
flagged; the theme survives restart and applies to the terminal and diff views.

**S71 — Palette parity (M7).** For every action exposed as a button in v1, expect the same action in
the command palette with the same availability, and a rebindable shortcut where listed in 14.
