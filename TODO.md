# To do

Work set aside for later. Decisions and what was done live in `notes/decisions.md`.

Every open item has a priority, set with the user on 10 December 2026: P0 now, P1 next, P2
after that, P3 some day. Inside a priority the items keep the Settings page they belong to.
What each page of CodeForge's Settings has today, and the items done, are under "Settings
pages today" at the end.

## P0

- [ ] **Agents start child tasks.** As the earlier CodeForge's orchestrator tools did: an agent
      calls `delegate_task` with a self-contained brief, and a child agent runs in a thread of its
      own, linked to the parent, on any account and model, in the parent's checkout or a new
      worktree. The parent carries on and is woken when the child finishes, then reads the result
      with `task_status`. `task_cancel` stops a child and everything under it. A child never runs
      with broader modes than its parent, and its approvals reach the user, never the parent's
      agent. The spec, with a first slice and open questions: `ideas/agent-child-tasks.md`.

- [ ] **Fork a thread from a response.** As the earlier CodeForge's "Fork from this response": a
      button on each finished reply makes a new thread holding the conversation up to that
      reply, to try another direction without touching the original. The fork is linked to its
      source, and once it has a finished run its result can be merged back into the source
      thread. A fork is only made from a run that finished, failed or was stopped, not one still
      running. The spec lists this under "Later"
      (`Specs For building/01-product-and-scope.md`, "thread forking across providers"); it needs
      a provider's `fork` capability (05) or a summarized handoff (S42) where there is none.

- [x] **Every model through Claude Code.** Claude Code is the harness for every model, not only
      Anthropic's. An account points it at a gateway with `ANTHROPIC_BASE_URL`: LiteLLM, or a
      provider's own Anthropic-style endpoint (Kimi's, GLM's). Bedrock models (Kimi, GLM,
      DeepSeek, Qwen) and others then get the Claude adapter's rollback, usage and permission
      modes, which ACP agents lack. Done as gateway accounts: per-account variables with secrets
      kept on the server, and the account's own model list, read from the gateway by Refresh
      models or typed (decisions 292, 293). Some Claude Code features do not work on other
      models: web search runs on Anthropic's side, and prompt caching and effort depend on the
      model.

- [ ] **Price gateway models.** Claude Code prices a model it does not know at Anthropic's rates,
      so the cost a gateway account's runs show is wrong (decision 292). LiteLLM's price table
      (decision 229) has Bedrock's prices; the Usage window and the run's cost line could use it
      for an account's own models.

## P1

Next, once P0 is done.

### Not in Settings

- [ ] **Pick the harness for a model.** For now every model runs through Claude Code (P0, "Every
      model through Claude Code"). Later the user chooses which agent runs a model: Claude Code,
      OpenCode, Codex or another ACP agent. OpenCode works today through ACP, with its models in
      the picker (decision 269) but no usage, undo or permission modes; a dedicated adapter over
      `opencode serve` would add them.

- [ ] **Install themes from GitHub.** Built-in themes and editor-theme import work today. Installing
      a theme from a GitHub repository needs a sandboxed JavaScript engine to run its code safely
      (decision 119 in `notes/decisions.md`). A theme that is only a JSON file (VS Code's or
      CodeForge's own) needs no engine: fetching it from a URL and importing it could come first.

- [ ] **Onboarding that sets the app up from a few questions.** Today's first run (`Onboarding.tsx`,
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

- [ ] **Revisit the Usage window's look.** It follows the earlier CodeForge's Usage page closely
      (decisions 229 and 232), and that page was T3 Code's: the same header, figure beside the
      chart, totals, split bar and model table. It is fine for now; the user wants changes to it
      and a look of its own. What to change is still to be said. Also not carried over from the
      earlier app: the dialog for one model and the split of cost by speed.

- [ ] **Auto-update.** Signed and notarized macOS builds exist (`pnpm --filter @codeforge/desktop
      dist:mac:signed`); updates are still installed by hand.

### Appearance

- [ ] **HTML preview width.** Lets an HTML preview in a chat be wider than the messages.
- [ ] **Render math.** Typesets LaTeX in messages and Markdown previews.

### Chat

- [x] **Show skills in slash menu.** Lists skills under `/` (decision 361; there is no `$` menu).
- [ ] **Open subagents and side chats in.** The side panel or the main view. Cmd/Ctrl-click or
      middle-click does the other.

### Tools

- [ ] **MCP servers.** Add, edit, remove, sign in to and sign out of HTTP MCP servers once, and
      every agent gets them.
- [ ] **Found in your agents.** Lists the MCP servers in each agent's own config and copies one
      over.

## P2

After P1.

### Across pages

- [ ] **Scopes.** Many settings can be set for every machine, one machine, every project, one
      project or one checkout, with the narrower one winning and a "where this value comes from"
      note. CodeForge has one server and device-only settings, so most of this may not apply.

### General

- [ ] **Thread notifications.** System alerts when a thread finishes, fails, or needs input or
      approval: notifications only, notifications with sound, or sound only. Per device.
      (CodeForge has the alerts, not the choice of sound.)
- [ ] **In-app notifications.** A toast when another thread finishes, fails or needs you while
      the app has focus.
- [ ] **Navigation entries.** Which links the sidebar shows (pull requests, issues, usage).
      Settings always stays. Per device.
- [ ] **Working section.** Folds running threads into a "Working" group that gives a thread back
      to the top of the list when it needs you.

### Appearance

- [ ] **Composer context.** Keeps the branch and worktree controls under the composer after a
      thread has started.
- [ ] **Interface font and size.** Everything outside code and the terminal.
- [ ] **Monospace font and size.** Code blocks, diffs, file previews and the terminal.
- [ ] **Word wrap.** Wrap long lines in code blocks, diffs and file previews by default.

### Chat

- [ ] **Tool calls in chat.** Show all, hide successful ones, hide all, or "Zen" (final answers
      only). Approvals, questions and errors always show.
- [ ] **Screen reader announcements.** Status only, status and messages, or everything.
- [ ] **Screen reader window title.** Puts the thread's status and name first in the window
      title.

### Diffs & pull requests

- [ ] **Diff colors.** Red and green, or blue and orange for color-blind use. Applies to change
      counts too.
- [ ] **Hide whitespace changes.** Whether diffs ignore whitespace-only edits by default.
- [ ] **Default diff file state.** Files start expanded or collapsed.

### Providers

- [ ] **Update a provider's CLI from the page,** or copy the update command.
- [ ] **Models.** Favorite, ~~hide from the picker~~, reorder, and add custom models with their own
      names and options. (Hiding: a switch per model, decision 295.)
- [ ] **Auto-compact after.** Compact a Claude thread after 100,000 to 1,000,000 tokens.
- [ ] **ACP registry.** Search the official ACP registry for an agent instead of typing a
      command.
- [ ] **Native sessions.** List a CLI's own conversations and import one as a thread.
- [ ] **Text generators.** A plain model API (OpenAI, OpenRouter, Anthropic, Ollama, LM Studio,
      or a custom URL) for thread titles, commit messages and transcript cleanup, so none of
      them starts a coding agent.
- [ ] **Health check interval.** How often provider status, versions and models refresh in the
      background. 0 turns it off.

### Threads

- [ ] **Add project starts in.** The folder the "Add project" browser opens at.
- [ ] **Clone into host folders.** Clones go to `github.com/owner/repo` under that folder.
- [ ] **Resume after usage limits.** Continue a thread by itself when its limit resets.
- [ ] **Auto-settle merged threads.** A thread settles when its pull request merges.
- [ ] **Auto-settle inactive threads.** A thread settles after a number of days with no
      activity. **Keep threads with a PR** leaves those alone.
- [ ] **Thread title instructions.** Extra instructions for generated titles.

### Browser

- [ ] **Agent browser access.** Whether agents may use the shared browser. Per project too.
- [ ] **Auto-show floating preview.** Pops the preview up when an agent opens a browser or
      device.
- [ ] **Open links in.** Links in chat and the terminal open in the built-in browser or the
      system one.

### Scheduled tasks

- [ ] **A task.** Name, project, workspace (new worktree, project checkout or a given checkout),
      base branch, prompt, model, enabled.
- [ ] **Schedule type.** At a time on chosen days, once, every interval, or on a webhook.
- [ ] **Destination.** A new thread each run, one thread that continues, or one thread with a
      fresh session each run.

### Projects

- [ ] **Name and icon.** ~~Rename the project~~ and give it an icon, emoji or image. (Renaming:
      decision 349.)
- [ ] **Pin.** Pinned projects come first in pickers.
- [ ] **Archive.** Hides a project from pickers and keeps its threads and files.
- [ ] **Actions.** Commands that run in the checkout or its worktree, with shortcuts, and import
      from the project's `t3.json`.
- [ ] **A dev server that belongs to the project.** Today a project action runs in a terminal of
      the thread it was started from (decision 115), so `npm run dev` or `composer run dev` is
      lost when the user moves to another thread. Instead, an action marked as the project's
      server runs in a process the server owns, not a thread: Start, Stop and Restart and a
      running dot with its port beside the project in the sidebar, its logs from any thread,
      every thread's preview pointed at its address, and a tool for agents to read its logs.
      Starting it again restarts it rather than opening a second copy. One server per project,
      run in the project folder; a thread in its own worktree could run its own copy on a port
      of its own (a `PORT` variable), as Conductor does. Conductor (`conductor.json` run
      scripts, a Run button, a port per workspace) and the Codex app (actions in its top bar,
      kept in `.codex/environments/environment.toml`) do this already. Asked for on 18 December 2026.
- [ ] **Worktree layout.** Setup and removal commands from the project's file, each needing
      approval before it runs and again when its text changes.

### Source control & issues

- [ ] **Server environment.** What the server found: Git and each host's CLI, signed in or not,
      with a rescan button and "offer this host when adding or publishing a project".
- [ ] **Automatically pull.** Keeps the default branch current when the checkout has no local
      changes.
- [ ] **Default merge method.** Merge, squash, rebase, fast-forward, or the last one used.
- [ ] **Remove agent credits when merging.** Strips agent co-author lines from merge messages.
- [ ] **Commit and pull request writing.** Follow the repository's conventions, Conventional
      Commits, or custom instructions.
- [ ] **Follow pull request templates.**
- [ ] **Source control writer model.** A separate model for commit messages, pull request text
      and branch names.

### Worktrees

- [ ] **Start from remote.** New worktrees start from the latest commit on the remote branch.
- [ ] **Worktree branch naming.** A fixed prefix, a prefix the model picks (`feat/`, `fix/`), or
      custom instructions.
- [ ] **Worktree cleanup.** Delete worktrees whose threads are deleted, whose pull request is
      merged, that are inactive or settled for a number of days, or that have no commits. Per
      project: inherit, off or custom.

### Sharing & access

- [ ] **Network access.** Whether other devices on the network can reach this machine.

### Maintenance

- [ ] **Provider update checks.** Checks installed CLIs for new versions and fetches model
      catalog updates.
- [ ] **Continue threads after restarts.** Resumes interrupted threads after an update, crash or
      reboot.
- [ ] **Keep awake while agents work.** Stops the computer sleeping until agents finish.
- [ ] **Artifacts and logs.** Delete old browser captures and rotated logs after a number of
      days.

### About

- [ ] **Version.** The current version, with "Check for updates" and install.
- [ ] **Welcome page.** Reopens first-run setup.

### Archive

- [ ] **Archived threads.** A list of archived threads by project, each with unarchive and
      delete.

## P3

Some day: whole new areas, and preferences few people change.

### Not in Settings

- [ ] **Background work and wake runs.** Scheduled tasks run while the CodeForge server is running.
      Waking the computer (or a stopped app) to run them, and the server's `pendingBackgroundWork`
      report, are not built.

- [ ] **Hand walks of scenarios S31, S35, S40 and S50** (`Specs For building/15-scenarios.md`): checks
      that need a person and a real provider, not automated tests.

### Threads and terminals

- [x] **Focus what was just opened.** Opening a new thread or a new terminal leaves focus where it
      was, so the user has to click into it before typing. A new thread should put the cursor in
      its message box, and a new terminal should take the keyboard, from every way of opening them
      (button, shortcut, command palette). (Decision 340.)

### Start screen

- [ ] **Something to start from when no thread is open.** Starting the app with no thread shows an
      empty area. Put a message box there that starts a new thread, as Claude Desktop and T3 Code
      do: T3 Code centers "What should we build in <project>?" over the box, with "or start
      without a project", and the model, checkout, branch and access mode around it. Claude
      Desktop lists recent projects and an environment picker above its box, plus shortcuts such
      as importing Claude Code CLI sessions. The user shared screenshots of both.

### Todo module

- [ ] **Better design.** The module (`workspace/TodoPanel.tsx`) needs a cleaner look; what to
      change is still to be said.
- [ ] **Search behind a button.** Today the search box is always shown at the top. Make it a
      button that opens the box.
- [ ] **Add at the top.** The add box and its section picker are at the bottom of the list. Move
      adding to the top, possibly as a button that opens the box.

### Board modules

- [ ] **Settings for each module.** Each module could have its own settings. What that looks like
      is still to be decided: where they open (a gear in the tile's title bar, a page in
      Settings, or both), and whether a setting belongs to the board's tile or to the module
      everywhere. Settings that already live elsewhere stay there: an MCP server is turned off,
      and its connector signed in to, from the account in Settings › Accounts (decision 272).
- [ ] **A market of modules.** Once custom modules can be made with an agent's help, a place to
      share them and install other people's: browse, install, update and remove a module, with
      a look at what it can reach before it is installed. Who hosts it, how modules are checked
      and whether they can be paid for are still to be decided. Before anyone else's module can
      be installed, stop module pages from sending what they read elsewhere: today a page may
      load https resources and navigate its own frame (decision 319).

### Across pages

- [ ] **A reset button on each changed row,** and "Restore default settings" for a whole page.

### General

- [ ] **Project grouping.** Shows the same repository on several machines as one project.
- [ ] **Project order.** Projects sorted by last user message, by creation date, or by hand.
- [ ] **Unpin confirmation.** Ask before unpinning a thread.
- [ ] **Archive confirmation.** Archiving takes a second click.
- [ ] **Terminal close confirmation.** Ask before closing a terminal that has a process running.
- [ ] **Quit shortcut** (desktop). Quit at once, on a held key, or on a double press.
- [ ] **Time format.** System default, 12-hour or 24-hour.

### Appearance

- [x] **Theme editor.** Create, duplicate, edit (colors and raw CSS), export and remove themes.
      (Decision 368, with extra colors, theme fonts, corners, density and canvas, and Cyber.)
- [ ] **Per-project theme or accent.** So windows of different projects tell apart at a glance.
- [ ] **Theme backgrounds.** An image or gradient behind the board (decision 368 left it out).
      A theme's shader can draw one now (decision 373); an image is still left out.
- [x] **Theme fonts.** A theme carries its own font files (decision 371).
- [x] **Theme shaders.** A GLSL shader drawn behind the app, per-device off switch (decision 373).
- [ ] **Shader graph.** A node editor in the theme editor that writes a theme's shader (noise,
      grid, gradient, time and the theme's colors wired together); decision 373 took code first.
- [ ] **Your own type over the theme's.** Interface and code font and size per device, overriding
      what a theme sets (decision 368 lets themes set fonts, corners and density).
- [ ] **Contrast.** A slider for how strong colors and borders are.
- [ ] **Glass opacity.** How solid menus, dialogs and the composer are.
- [ ] **Chat width.** Comfortable, wide or full, for large screens.
- [ ] **Effort display.** Reasoning effort in the composer as a word or as bars.
- [ ] **Panel animations.** How fast panels open and close.
- [ ] **Environment identification.** How a dev or nightly build is marked: artwork, a version
      pill, or nothing.
- [ ] **Sidebar thread rows.** A drag-and-drop editor for what each thread row shows and on which
      line: title, project icon and name, environment, branch and worktree, running terminals,
      pull request, linked issues, running subagents, time. Also row height.
- [ ] **Thread details.** Which items the thread details card shows and in what order:
      environment and worktree, open in editor, project scripts, branch and pull request, git
      actions, changes, servers, automations, lineage, side chats, agent tasks, usage limits,
      context window, machine load. (CodeForge's board does this job with modules.)
- [ ] **Separate fonts.** Set the prompt, code and terminal fonts one by one.
- [ ] **Font smoothing** (macOS). Thinner grayscale text.

### Chat

- [ ] **Rich text composer.** Shows Markdown formatted while typing.
- [ ] **Send shortcut.** Enter sends; or Cmd/Ctrl+Enter sends for multi-line prompts only; or
      Cmd/Ctrl+Enter always.
- [ ] **Follow-up behavior.** A message sent during a run is queued, or steers the run. A
      modifier does the other one for a single message.

### Diffs & pull requests

- [ ] **Open pull requests and changes panels proactively.** Opens a linked pull request when
      there is one, otherwise the changes once an agent has edited 3 files or 50 lines.
- [ ] **Open pull requests in T3 Code.** A pull request link opens in the app instead of on the
      git host.

### Keybindings

- [ ] **Several shortcuts for one command** ("Add keybinding").
- [ ] **"When" conditions.** A shortcut that applies only in some state (terminal focused, and so
      on), with a small editor for the condition.
- [ ] **Open keybindings.json.** The file behind the page, for editing by hand.

### Voice

- [ ] **Microphone.** An ordered list; the first one connected is used. With a microphone test.
- [ ] **Dictation shortcut.** Tap to toggle and hold to talk, hold only, or tap only.
- [ ] **Transcribe with.** Off, on this Mac (Apple Speech), on an environment (a local model
      there), or a cloud provider through an environment (OpenAI, Grok, OpenRouter) with its own
      API key.
- [ ] **Transcription language,** and **Translate to English.**
- [ ] **Silence filtering.** Skips silence and background noise before transcribing.
- [ ] **Remove filler words.** Drops "um" and "uh".
- [ ] **Your dictionary.** Names and terms to spell your way, with aliases for misspellings. Per
      device.
- [ ] **Project dictionary.** The same, shared by everyone who dictates in a project.
- [ ] **Clean up transcripts.** Sends the transcript (never audio) to a model to fix punctuation,
      numbers and spoken corrections, with built-in or custom instructions.
- [ ] **Cleanup model.** A separate, cheaper model for that.
- [ ] **Correction cue.** The phrase that takes back a mistake, such as "scratch that".
- [ ] **Transcription models.** Download, select, delete or point at local models (Whisper,
      Parakeet and others), with accuracy and speed grades. With a model test.
- [ ] **Streaming transcription.** Transcribe while recording or after stopping.
- [ ] **Hardware and model unloading.** GPU or CPU, and free the model's memory after it sits
      idle.
- [ ] **Read aloud.** A play button on finished replies: system voices, a local model, or a
      cloud provider (Grok, OpenRouter, ElevenLabs). Model, voice, speed, skip code blocks,
      word-by-word highlighting, and a preview.

### SnapShots

- [ ] **SnapShots.** A global shortcut captures a window of any app into the draft.
- [ ] **Include app text.** Adds the window's text and controls from the accessibility tree.
- [ ] **Capture shortcut.** Record one, with clash checks. On Linux (Niri, Hyprland) it writes
      the desktop's own shortcut file, after showing the change.
- [ ] **Capture sound, flash and animations.** The sound at capture, a flash on the captured
      window, and the window flying into the draft.

### Providers

- [ ] **Compact idle threads.** Compact an idle Claude thread over 200,000 tokens when you
      return, just before its prompt cache expires, or never.
- [ ] **Usage providers.** Extra sources for usage and quota numbers (a CLI proxy hub or an HTTP
      source).

### Threads

- [ ] **Response streaming.** Show text when the turn ends, or paragraph by paragraph.
- [ ] **Snooze options.** The choices in every snooze menu (later today, tomorrow, a weekday).
- [ ] **Snooze until limits reset.** Put a limited thread away until then.

### Browser

- [ ] **Browser profiles.** Separate cookies and logins: add, rename, set a default, clear
      cookies and cache, remove, and import cookies from an installed browser.
- [ ] **Default viewport.** Fill the panel, responsive, or a device size, with rotate.
- [ ] **Default zoom.** Page zoom for new tabs.
- [ ] **Default appearance.** The color scheme pages are told to prefer.
- [ ] **Search engine.** What the address bar searches, or a custom URL with `%s`.
- [ ] **Recording frame rate.** 30 or 60 fps.
- [ ] **Show key presses / mouse presses in recordings.**

### Devices (simulators)

- [ ] **Use devices.** Open iOS simulators and Android emulators in a Device panel.
- [ ] **Agents can use devices.** New agent sessions may open and drive them.
- [ ] **Device sources.** Where devices come from: this machine's simulators, another machine
      over SSH, Expo's cloud simulators, or a Simlock pool. Each with a connection test.

### Scheduled tasks

- [ ] **Webhooks.** A URL that can be rotated; placeholders from the request in the prompt;
      filters on the body; skip old requests; a duplicate-request key; a coalesce key and
      window; a required HMAC signature; and a log of recent deliveries.

### Projects

- [ ] **Checkouts.** Each checkout of the project, with a grouping rule and "Remove checkout".
- [ ] **Repositories.** More folders or repositories tracked as part of one project.
- [ ] **Import projects and their threads.**

### Source control & issues

- [ ] **Accounts and token per host.** Which CLI login each host uses, a saved token used ahead
      of the CLI, or signing in as a GitHub app.
- [ ] **Review guides.** A Guide tab on pull requests where an agent explains the changes, with
      its own model and instructions.
- [ ] **Issue trackers.** Connect Linear or Jira and bind their teams or projects to projects.

### Worktrees

- [ ] **Submodules.** Skip, top level only, or recursive.
- [ ] **Keep worktrees with local changes.** What counts: any local file, uncommitted changes,
      or edited tracked files.

### Environments

- [ ] **Local environment.** Turn off the server on this computer and use remote ones only.
- [ ] **Environments.** Add another machine by pairing code, URL or SSH host; pin it, switch it
      off, rename it, give it an icon, remove it. A machine can have several routes.
- [ ] **A map** of the machines and the links between them.
- [ ] **Linked environments.** Lets agents on one machine start and drive threads on another,
      with a level of access.
- [ ] **Load balancing.** New threads in shared projects start on the machine with the most free
      CPU and memory, weighted per machine.
- [ ] **Pull request sharing.** Trusted machines read pull request data through each other's
      source control access.

### Sharing & access

- [ ] **WSL backend** (Windows). Run the server inside WSL beside or instead of Windows.
- [ ] **Preview tunnel.** Lets other devices open this machine's local servers.
- [ ] **MCP URL.** An address to give an outside agent so it can use the app's tools.
- [ ] **Environment icon.**
- [ ] **T3 Connect.** T3's cloud tunnel to reach this machine from anywhere, with approval for
      new devices, holding webhooks while offline, and agent activity pushed to phones. Tied to
      T3's service.

### Secrets

- [ ] **Secret providers.** Add a 1Password account and use it as the source of a provider's
      environment variables.

### Maintenance

- [ ] **Background activity.** A power profile (balanced, performance, battery saver, or
      advanced) that decides when background work may run, with pauses when the host is locked
      or on low power.
- [ ] **Git fetch interval.** How often remote branches refresh in the background.
- [ ] **Delete now.** Runs the cleanup at once and reports what was removed, kept or failed.
- [ ] **Diagnostics.** Live processes with CPU and memory (and a kill button), resource history,
      latest and most common failures, slowest spans and recent logs.
- [ ] **OpenTelemetry export.** Send traces, metrics and logs to an OTLP endpoint.

### Labs

- [ ] **Boring sidebar.** Groups sidebar threads into project folders, with optional two-line
      rows.
- [ ] **Guest links.** Share a thread with a guest who watches live and sends messages you
      approve. Needs T3 Connect.
- [ ] **Linked environments.** The switch for the feature under Environments.
- [ ] **Workflows.** Multi-step workflows from files in a folder, and how many skipped runs to
      keep.
- [ ] **Suggest next prompt.** A predicted next message in the empty composer; Tab accepts it.
- [ ] **MCP gateway.** Agents reach HTTP MCP servers through the app, which holds the sign-in.
- [ ] **Simlock device hosts.** Lease simulators from a Simlock pool.
- [ ] **Fast worktree checkout** (macOS). Clones new worktrees from a cached checkout.
- [ ] **Agent feedback.** Whether agents may send feedback to the T3 team: off, when asked, or
      automatic.

### About

- [ ] **Update track.** Stable or nightly.
- [ ] **`t3` command.** Installs the CLI on the PATH.
- [ ] **Mobile app.** A QR code to connect a phone.
- [ ] **Privacy policy** and **Open source licenses.**

## Settings pages today

What every page of T3 Code's Settings does was read from the checkout in `Not my Repo/t3code`
(commit `3e503945cc`, 8 December 2026; the pages are in `apps/web/src/components/settings/`, and
`settingsSearch.ts` there lists every setting). The open items are sorted into P1 to P3 above;
this part keeps what CodeForge has on each page and the items done. Pages CodeForge does not
have yet are in the Settings menu, locked (decision 299).

CodeForge's Settings today has six pages, all made of sections of rows (decisions 296–298):
General (two switches: name threads with the agent, suggest commit messages), Threads, Accounts
(a list, and a page per account), Devices, Appearance and Keyboard shortcuts.

### Across pages

- [x] **A search box over every setting** (`/` focuses it), which jumps to the row and flashes it.
      (Decision 296; it finds the settings listed in `settingsIndex.ts`.)

### General

CodeForge today: notifications can be turned on (needs approval, finished, failed), with no
settings for them. Language is on the Appearance page.

- [x] **Delete confirmation.** Ask before deleting a thread and its history. (CodeForge always
      asks.)
- [x] **Language.** System default or one of the supported languages. (On Appearance.)

### Appearance

CodeForge today: a theme each for light and dark, theme import from editor themes, language,
three timeline switches (keep tool calls expanded, show tokens/cost/time under each reply, debug
mode) and the timeline's row icons.

- [x] **Color scheme.** Follow the system, light, or dark.
- [x] **Themes.** Pick a theme for light and one for dark, and import themes.

### Chat

CodeForge today: "Keep tool calls expanded" on the Appearance page.

### Diffs & pull requests

CodeForge today: no settings for diffs.

- [x] **Diff layout.** Stacked or side by side. The diff toolbar's toggle changes the same
      setting. (The toggle is remembered on the device; no Settings row yet.)

### Keybindings

CodeForge today: change, remove and reset a shortcut, with a warning when two clash, and a
filter by action or keys.

- [x] **Change, remove and reset shortcuts,** with clash warnings.
- [x] **Search** the list by command or key. (Decision 298.)

### Voice

CodeForge today: nothing.

### SnapShots

CodeForge today: nothing. Desktop only.

### Providers

CodeForge today: the Accounts page, and a page per account: name, logo, mark, accent color, on or
off, home folder, binary path, arguments, environment allow-list and variables (secrets kept on the
server), remove, check sign-in, set up, refresh models, a switch per model and the default model,
usage limits, and ACP agents with a custom command.

- [x] **Provider instances.** Add, enable, disable and remove; display name; accent color;
      binary path; home or config folder; launch arguments; environment variables.
- [x] **Sign in from the page.** A built-in terminal or browser step for the provider's login.
      (Set up runs the CLI's sign-in in a terminal on the account's page.)
- [x] **Secret values.** API keys stored apart and never sent back to the app. (An account's
      secret variables, decision 292.)

### Tools

Hidden in T3 Code unless the Labs "MCP gateway" is on. CodeForge today: a Claude account's
claude.ai connectors (decision 272), and the MCP servers set up here for Claude Code and the
Claude desktop app (decision 280).

- [x] **Connectors.** A Claude account lists its claude.ai connectors with their state, and turns
      one or all of them off (decision 272).
- [x] **This computer's MCP servers.** A Claude account lists the servers set up for Claude Code
      and the Claude desktop app, off until turned on (decision 280).

### Threads

CodeForge today: the Threads page sets the defaults for new threads, and a project's Project
settings its own (decision 246); "Name threads with the agent" is a switch on General.

- [x] **Default model.** The model and effort new threads start with. A project can override it.
- [x] **Fallback model.** Used for new threads when the default's provider is out of usage.
- [x] **Permissions.** The default permission mode for new threads.
- [x] **New threads.** Start in the project checkout, a new worktree, or a specific checkout.
      (CodeForge: the project folder or a new worktree.)
- [x] **Text generation model.** Which model writes thread titles. (CodeForge: on or off.)

### Browser

CodeForge today: the built-in preview, with no settings.

### Devices (simulators)

T3 Code's "Devices" means phone simulators. CodeForge's Devices page is the one T3 Code calls
"Sharing & access". CodeForge today: nothing.

### Scheduled tasks

CodeForge today: scheduled tasks exist on their own page (decisions 128–134).

- [x] **Run now.**

### Projects

CodeForge today: project actions.

- [x] **Remove project.** Deletes the entry and its threads, not the files.

### Source control & issues

CodeForge today: "Suggest commit messages with the agent" on General; GitHub and GitLab through
their CLIs.

### Worktrees

CodeForge today: the worktree location is on the Threads page (decision 246).

- [x] **Worktree location.** The folder new worktrees go in.

### Environments

Machines running the server. CodeForge today: one server, so little of this applies yet.

### Sharing & access

CodeForge today: the Devices page. Pairing links with a QR code, access scopes, the highest
thread mode a device may act on, revoke, and LAN access. Tailscale and SSH helpers (decisions
164–166).

- [x] **Pairing links and authorized clients.** A one-time link or QR code, limited to chosen
      permissions; a list of clients with last-connected time; revoke one or all others.
- [x] **Tailscale HTTPS.** Serves the backend at a MagicDNS HTTPS address. (Pair a device,
      decisions 164–166.)

### Secrets

Hidden in T3 Code unless the server turns it on. CodeForge today: nothing.

### Maintenance

CodeForge today: retention and log level are server settings with no page.

### Labs

Features switched off by default. CodeForge today: no Labs page.

### About

CodeForge today: no About page; updates are installed by hand (Auto-update, P1).

### Archive

CodeForge today: no archive.

## Earlier orders

Replaced by the priorities on 10 December 2026; the steps not done are struck through.

### Order of 8 December 2026

The order agreed on 8 December 2026. Each step builds on the one before.

1. [x] **Defaults for new threads.** Done (decision 246): default and fallback model, permission
       mode, where new threads start and the worktree location, server-wide and per project.
2. ~~**Safety and small wins.** Confirmation before deleting a thread or closing a terminal with a
   process running; notification choices (alerts, sound, both) and in-app toasts; archiving
   threads, with a list of archived threads.~~
3. ~~**Daily comfort.** Send shortcut and queue-or-steer for messages sent during a run; diff
   settings (stacked or side by side, whitespace, files open or folded, color-blind colors);
   fonts, sizes, word wrap and time format; a search box over all settings (done, decision 296).~~
4. ~~**Onboarding.** The first-run questions, setting the board and the defaults from step 1.~~
5. ~~**Bigger pieces, when needed.** Auto-update and an About page (first, if anyone else installs
   the app); keep the computer awake and resume threads after a restart; the Usage window's new
   look; installing themes from GitHub, last.~~

Left out for now: voice, SnapShots, multiple machines, devices and simulators, T3 Connect and Labs.

### Settings plan of 10 December 2026

Agreed on 10 December 2026: do every item below, page by page, in this order. Each step is one
decision and one commit or a few; tick the items as they land. Cheap settings kept on the device
come first, then settings that need the server, then whole new features.

1. ~~**Settings basics.** A reset on each changed row and "Restore default settings" per page;
   several shortcuts for one action; export and import of the shortcuts as a file (CodeForge keeps
   them in the browser, so there is no keybindings.json to open). Scopes: write down which
   settings are server-wide, per project or per device, and show that on each row.~~
2. ~~**General.** Notification choice (alerts, sound, both) and in-app toasts; confirmations for
   unpin, archive and closing a terminal with a process running; time format; which links the
   sidebar shows; project order; a Working group; the quit shortcut (desktop).~~
3. ~~**Chat.** Send shortcut; queue or steer by default (both exist today, queue first); how tool
   calls show (all, hide successful, hide all, final answers only); where subagents open; skills
   in the slash menu; screen reader announcements and window title. The rich text composer last.~~
4. ~~**Appearance.** Chat width, interface and code fonts and sizes (one by one too), font
   smoothing, word wrap, contrast, menu and dialog opacity, panel animations, render math, effort
   as a word or bars, composer context after start, how a dev build is marked, HTML preview width.
   Then the theme editor and the sidebar row editor. Thread details: the board does this job;
   decide whether anything is missing.~~
5. ~~**Diffs and pull requests.** Diff colors (red/green or blue/orange), hide whitespace, files
   open or folded, the layout as a Settings row, open the changes or pull request by themselves,
   open pull requests in CodeForge.~~
6. ~~**Threads and archive.** Archiving threads and the Archive page; auto-settle merged or
   inactive threads; title instructions; resume or snooze after usage limits (snooze first needs
   snoozing); response streaming; where Add project starts; cloning into host folders.~~
7. ~~**Providers.** Price gateway models (P0); update a CLI from the page; favorite, reorder and
   name custom models; auto-compact and compact idle threads; the ACP registry; import a CLI's own
   sessions; text generators (a plain model API for titles and commit messages); health check
   interval; usage providers.~~
8. ~~**Source control and worktrees.** What the server found (git, gh, glab), accounts and tokens
   per host, auto pull, merge method, removing agent credits, commit and pull request writing and
   templates, a writer model; worktrees from the remote, submodules, branch naming, cleanup and
   what counts as local changes. Then review guides and issue trackers (Linear, Jira).~~
9. ~~**Projects and scheduled tasks.** Project name and icon, pin, archive, checkouts, more
   repositories per project, setup and removal commands with approval, importing projects; a
   task's workspace and base branch, a fresh session each run, and webhooks.~~
10. ~~**Tools and browser.** MCP servers for every agent and the ones found in the agents' own
    configs; the built-in browser's settings (agent access, auto-show, profiles, viewport, zoom,
    appearance, where links open, search engine, recordings).~~
11. ~~**Sharing, maintenance and About.** A switch for network access (a server flag today), a
    preview tunnel, an MCP URL for outside agents, the server's icon, WSL; update checks, continue
    after restarts, keep awake, background activity, git fetch interval, a page for retention with
    Delete now, diagnostics, OpenTelemetry; the About page (pairs with auto-update, Parked).~~
12. ~~**New areas, last.** Voice (dictation and read aloud), SnapShots, device simulators,
    environments (more machines), 1Password secrets, and the Labs items. Some were left out on 8
    December ("Order", above); T3 Connect, guest links and agent feedback are T3's own service and
    need a CodeForge answer of their own before they can be built.~~
