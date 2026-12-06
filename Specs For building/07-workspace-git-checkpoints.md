# 07 — Workspace, Git, Terminals, Checkpoints

All of this runs in the server, against the environment's filesystem.

## Workspace access

- Services: list directory (lazy, ignoring heavy folders by default), read file (size-capped,
  binary detection), search by filename and by content (use ripgrep if present, fall back to a
  built-in walker), watch for changes (debounced, bounded).
- **Writes** from clients (restore, file edits) are resolved against a project root and
  **rejected if they escape it** (including via symlinks and `..`).
- **Reads** from clients are confined to project roots and the data directory's attachments,
  except for clients holding the admin scope (the local desktop), which may read any file the
  server's OS user can read. Agents often cite files in temp directories; the local user can open
  those, while a paired phone cannot. Signed blob URLs are bound to one file's identity (device and
  inode, or the Windows file id) and grant nothing else.
- Path handling: Windows drive letters, UNC paths and WSL paths are handled in
  one path utility with tests.
- Opening a file in the user's editor is a desktop/server capability that launches a detected
  editor with a file and line; the list of supported editors is data.

## Terminals

- Real PTYs via a maintained PTY library. **Verify its Electron and Node compatibility and the
  packaging story** (native module) early, in milestone 1, because it affects installers.
- A terminal belongs to a thread (or project), has an id, shell, cwd, size, and scrollback kept in
  a bounded ring buffer on the server so reconnecting clients restore the view.
- Streams: output chunks (coalesced), exit status, title changes. Input, resize and kill are
  commands under their own permission scope (terminal access is powerful).
- Provider setup/sign-in terminals are normal terminals pre-filled with a command.
- On server shutdown, terminals are terminated; only handles the server spawned are ever killed.
- Link detection (URLs, file:line paths) is client-side.

## Project actions

- **Where it runs:** the thread's worktree if it has one, else the project root.
- **Terminal:** reuse an idle terminal in the thread's drawer, unless the action stops on settle
  (then it gets its own). Otherwise open a new one. The command is typed into the terminal and
  run, so the user sees and can interrupt it like any other command.
- **Environment:** always set a variable naming the project root; add one naming the worktree
  path when there is one.
- **Stop:** sends an interrupt (Ctrl+C) to the terminal that this action last ran in. The server
  records which terminal that is, so any client can stop it.
- **Automatic runs:** a runOnWorktreeCreate action runs once after a thread's worktree is created
  (setup, such as installing dependencies). runOnSettle runs when a thread's run settles;
  stopOnSettle stops the action when the run settles. Automatic runs are visible as terminal tabs
  and never block the agent.
- **Preview URL:** in v1, "open preview" opens the URL in the system browser. A built-in preview
  panel is later.
- **Reorder:** dragging updates the order at once and reverts visibly if the command is rejected.
  Global and project actions are ordered separately; global ones always come first.

## Git

- Use the system `git` binary through a small wrapper with timeouts, output caps and no
  interactive prompts (set non-interactive env). Never run git with shell string interpolation;
  pass argument arrays.
- Needed operations: status (branch, ahead/behind, dirty counts), diff (staged/unstaged/between
  refs), branch list/create/switch, worktree add/remove/list, commit (message from user or
  generated), push, fetch, stash is out of scope.
- Status for the sidebar and thread header is polled cheaply and invalidated by file-watch events;
  never poll in a tight loop for hidden threads.
- Git status refreshes and PR-host calls run **outside thread lanes**, so they never delay a turn
  start or a checkpoint. Identical calls from many subscribers (a reconnect burst) are coalesced.
  Every external CLI call has a timeout.
- **Repository hooks.** An agent can write a Git hook that later runs as the user outside the
  agent's permission mode. When CodeForge itself runs commit or push for a thread whose mode is
  below full-access, it runs with hooks disabled unless the user approved the exact hook contents
  (stored as a digest, rechecked just before running). The UI says hooks were skipped and offers
  to review them.
- **Commands from repository files** (`codeforge.json` actions) never run automatically until the
  user approves their exact text; any change to the text needs approval again.
- Worktrees: a thread may be bound to a new worktree created next to the project (never inside it)
  on a new branch. Removing a thread offers worktree cleanup; cleanup refuses if there are
  uncommitted changes unless forced, and checks every thread that references the worktree
  (archived ones included) before removing it. Handle bare repositories, a stray worktree setting
  in the repo config, and a stale index lock.
- **GitHub (v1):** detect remote, authenticate through the user's existing `gh` CLI or a stored
  token (never ask for passwords), create pull request, show PR status and checks summary. Put
  hosting-specific code behind a small interface so other hosts can be added later.
- Commit/PR text generation uses the thread's provider in a separate, cheap, non-agentic call
  where possible, as a maintenance job; failure is non-fatal.

## Checkpoints

**Purpose:** per-run diffs and the ability to restore the workspace to the state before a run.

**Capture (a job after the provider turn ends):**
- Snapshot the working tree **without touching the user's branch, index or stash.** Technique:
  build the tree from the working directory using a temporary index file, create a commit object
  from that tree whose parent is the previous checkpoint, and store it under a hidden ref
  namespace owned by CodeForge, keyed by thread and run. Include untracked files, respect
  ignore rules, and cap per-file size (record skipped files).
- Capture a baseline checkpoint when a thread's first run starts (state before any agent edit).
- Multi-root: if a thread's workspace has more than one repository, one checkpoint per root,
  grouped by run.
- Until capture commits, the run's checkpoint state is `pending`; readers show "pending", and
  commands that need the workspace treat the run as `waiting` (see 03).
- Capture has a deadline. On timeout it is recorded as failed and the queue continues; a slow
  capture (including the baseline) never holds later prompts indefinitely. A conversation-only
  rewind does not wait for capture. New turns wait for a file restore already in progress.
- Capture failures are recorded, visible, and do not fail the run.
- **Git traps** to cover in capture and restore: use literal pathspecs (a name starting with ":"
  otherwise triggers pathspec magic); keep trailing spaces and odd whitespace in paths; honor
  clean/smudge filters, LFS and line-ending settings without rewriting content; respect
  skip-worktree and assume-unchanged entries; seed the temporary index from the real index's
  stat data so unchanged files are not rehashed; exclude nested repositories without running
  status inside each; skip unreadable files with a record instead of failing; handle an ignore
  file the turn itself added; never leave files staged after an interrupted restore; clean up
  temporary objects; treat a Git error as an error, not as "no checkpoint"; support Windows paths
  over 260 characters.

**Diff:** computed between two checkpoint trees on demand, returned file-by-file with size caps
and a "too large" fallback; large diffs paginate by file. Binary files show metadata only.

**Rollback (to the state at the end of run N, or before run N):**
1. Reject if a run is active or waiting. Reject file restore (`workspace_busy`) if another thread
   or live session uses the same directory, because restoring would wipe its work.
2. If the thread's provider cannot roll back its conversation (capability), **reject before
   touching any files.** Offer instead: "start a new thread from this checkpoint's files".
3. Ask the provider to roll back its conversation, addressing the target by its absolute native
   turn identity (never "N turns back"), so a retried rollback cannot rewind extra turns. Stop
   any running subagents first. If that fails, stop; nothing changed.
4. Restore files from the checkpoint tree: delete files that the later runs added, restore others.
   Refuse if the working tree has changes newer than the latest checkpoint unless the user
   confirms discard (the confirmation is explicit in the command).
5. Record rollback events; set `rolledBackAt` on later runs and hide them (not deleted), so the
   history is explainable (see 03).

**Submodules:** capture records each submodule's commit and dirty state. If a rollback would need
to change files inside a submodule, block the file restore with `submodule_changes` and list them;
silently keeping those edits is worse than refusing.

**Garbage collection:** checkpoint refs for deleted threads are removed by a maintenance job;
unreferenced objects are left to git's own gc. Never run destructive gc flags.

**Safety tests:** symlinked roots, files with unusual names, huge repos (timeouts and caps),
repositories with no commits, detached HEAD, sparse checkouts,
Windows path length and line-ending settings (never normalize content).
