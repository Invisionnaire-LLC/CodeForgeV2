# Idea: agents start child tasks (the orchestrator tools)

Status: idea, P0 in `TODO.md`. Nothing here is built yet.

This describes what the earlier CodeForge (`../codeforge`) let an agent do, as behaviour: what the
agent could call, what happened, and what the user saw. It is written from reading that app, not
copied from it. This app builds its own version on its own pieces (`Specs For building/README.md`
rule 2 still applies to the code). The last part maps it onto this app.

## What it is

An agent working in a thread can hand a piece of work to a **child agent**. The child runs in a
thread of its own, linked to the parent, on any account and model the user has. The parent keeps
working, or ends its turn, and **is woken when the child finishes** with a short note telling it
to read the result. The user can open every child, watch it, answer it and stop it.

It is different from the providers' own subagents (Claude's Task tool), which run inside one
agent session and which CodeForge only displays. Here CodeForge owns the child: it is a real
thread, on any provider, and it survives restarts.

## The tools in the earlier app

The earlier app gave agents a toolkit of about seventeen tools. They fall into four groups.

### 1. Delegation (the core)

- **`orchestrator_capabilities`**: what the agent can ask for. It returns the accounts it may start
  a child on, each with its models and their options (effort and so on), the runtime modes, and
  whether that account can run a child at all or a child on another provider. It also returns what
  the child inherits by default: the parent's account, model, options and modes. A `search`
  argument finds models past the short list.
- **`delegate_task`**: start one child.
  - `task`: the prompt, up to 120,000 characters. **The child gets only this, not the parent's
    history**, so the agent has to write a self-contained brief. The tool description says to put
    no secrets in it.
  - `target`: optional account, model and options. Omitted values are inherited from the parent.
  - `title`, and `role` (implementation, research, review, design, test, general), which only
    labels the child.
  - `isolation`: `shared` (default) works in the parent's checkout. `worktree` makes a new
    checkout from the parent's current commit, for a separate branch or pull request per child.
    Uncommitted edits in the parent do not come along.
  - `mode`: `async` (default) returns at once. `wait` blocks the call until the child finishes, at
    most 45 s (`timeoutMs`). A timeout does not stop the child. A question or an approval from the
    child ends the wait early.
  - `runtimeMode` / `interactionMode`: default to the parent's. **A child can never get a broader
    mode than its parent**: asking for one is refused. A narrower one is allowed, and then the
    child pauses for the user's approval like any supervised thread.
  - `clientRequestId`: makes a retry of the same call safe. The same key returns the same task and
    starts nothing new.
  - The result: `taskId`, the child's thread id and a **link** the agent should quote in its
    reply, `status` (queued, starting, running, waiting, completed, failed, cancelled,
    interrupted), `workState` (working, waiting for its own children, result available), the
    final `summary` once done, the model the provider actually ran, whether it has a pending
    question or approval, and a `next` line for running tasks: _completion wakes this thread; do
    not wait on it or poll it; carry on, and end your turn when nothing is left._
- **`task_status`**: read one task the agent started. The same shape as above. Reading a finished
  result marks it **delivered**, so the wake for it is not sent again.
- **`task_cancel`**: stop one task. This stops its running and queued turns, **every task under
  it**, and its pull request watches. A task that already finished keeps its result. Before
  stopping anything it checks the caller may stop every thread in the tree, since the user may
  have raised a child's mode above the parent's since.

### 2. Threads as a whole

- **`create_threads`**: make up to 20 new top-level threads at once in this project and checkout,
  each with an optional prompt, title, account and modes. Not delegation: nothing wakes the
  caller and the threads are not children.
- **`t3_thread_list`**: list threads newest first, in this project or all, paged.
- **`t3_thread_read`**: read any thread, as messages or as all activity, paged from either end. A
  long text is cut and continued with an offset. Reading a child's final result marks it
  delivered.
- **`t3_thread_send`**: send a message to any thread. `auto` starts an idle thread, steers a
  running turn or queues. `queue`, `steer` and `restart` force one of those. `freshContext`
  starts a new session without the old context, like `/clear`. `outputSchema` asks the turn for a
  JSON result read back by `t3_thread_wait`. **The target may not run with broader modes than the
  sender.** A send to a finished child starts a fresh task there and returns its `taskId`.
- **`t3_thread_wait`**: wait for a thread's run to finish, with a timeout. It can also wait until
  the thread's own delegated work has settled, or until the asked-for JSON output arrives.
- **`t3_thread_interrupt`**: interrupt a top-level thread's running turn, or `stop` it as its Stop
  button does: hold its queue, end its watches and stop every task it delegated.
- **`t3_thread_update`**: rename a thread or regenerate its title.

### 3. Background and scheduled work

- **`t3_background_wait`**: keep this thread shown as Working while named background tasks run.
- **`schedule_task`**, **`list_scheduled_tasks`**, **`delete_scheduled_task`**: scheduled prompts
  (interval, time of day, once, or webhook). Their runs may not exceed the caller's modes.
- **`t3_workflow_stop`**: stop a Claude workflow running in a thread.

### 4. Secrets

- **`request_secret`**: opens a private card asking the user for one value per field. It returns
  a one-use reference, or a file path to read inside one command, so the secret never lands in the
  transcript. It was always loaded for Claude (not deferred behind tool search).

## How a delegation runs

1. The agent calls `delegate_task`. CodeForge resolves the target (inherit, then overrides),
   checks the modes against the parent's, and with `worktree` resolves the parent's commit and
   checks the project's repository holds it. A Git folder nested in another one can fail here,
   and the error then suggests `shared`.
2. One command records the task on the parent's current run and creates the child thread and its
   first run, in one step. The parent's run node is the child's anchor. A worktree is prepared
   before the child's turn starts.
3. The child runs like any thread. It shows in the parent's timeline as a "Delegated a child task"
   row with the child's link, and in the parent's list of related threads.
4. **Questions and approvals.** When the child asks the user something or needs an approval:
   - with `async`, the parent is woken so its agent knows. The agent may answer a question for
     the child, or leave it to the user. **An approval is never granted by the parent's agent**:
     the result says so, and the user approves it, from the child or from a card in the parent
     ("Approval from {child title}").
   - with `wait`, the blocking call returns early with the question or approval in its result.
   - If the child finishes first, any wake queued for its old questions is dropped.
5. **Completion wakes the parent.** With `async`, each child reaching an end (completed, failed,
   cancelled, interrupted) queues a short user message on the parent: *Delegated task X reached a
   terminal state. Use task_status with taskId X to read the result* (one message names several
   tasks when they finish together). If the parent is mid-turn it joins that run, so a group of
   children that finish together wakes the parent once. With `wait` the result arrives through
   the call itself. If the call times out or is cancelled, the task falls back to waking the
   parent.
6. **The result** is the child's final reply. Reading it (`task_status` or `t3_thread_read`)
   marks it delivered, and a wake that has not run yet for it is dropped.
7. **After a restart**, blocking waits are gone with their turns. Their children fall back to
   waking the parent as async tasks, so no result is lost.
8. **Children can delegate too.** The parent's `workState` is `waiting_for_children` until its
   whole tree is settled. A finished turn with live children is not finished.
9. Stopping the parent (its Stop button, or `t3_thread_interrupt` with `stop`) stops every task it
   delegated.

## What the user saw

- In the parent's timeline: rows for each delegate/status/cancel call ("Delegated 2 tasks",
  "Got delegated task status"), each with the child's link.
- A **related threads** control (lineage) on the thread: the parent, the forks and the children,
  with a count of those running, and Open parent, Open subagent and Stop subagent.
- A bar of running subagents with model and status, and a hover card per child.
- **Approval cards** from children shown in the parent.
- Banners on the parent when children need the user: "Subagent needs approval", "3 subagents need
  input".
- A setting for where a click opens a child: the side panel or the main view, the other with
  Cmd/Ctrl-click or a middle click.
- The child itself is a normal thread with a link back to its parent and a "Runs on its own" note.

## Mapping onto this app

What already exists here:

- **Agent tools** (`server/src/agentTools.ts`, decisions 158–163): a loopback MCP server with a
  bearer token per thread. The token already decides which thread a call acts on, which is
  exactly the "parent" a delegation needs. Claude, Codex and ACP agents with HTTP MCP get it.
- **Threads, runs, queues and steering** (`thread.create`, `run.send`, `run.steer`, `run.queued`,
  `run.interrupt`), **worktrees** per thread (`thread.worktreeUpdated`), **runtime modes**
  (`thread.setRuntimeMode`), and the **handoff** between accounts (S42) for the summary idea.
- **Scheduled tasks** (decisions 128–134) already start runs with no user present, which is the
  same "start work and report back" shape.

What it needs:

- **A parent link on threads.** A new migration with `parentThreadId` and the task's id, and an
  event (`thread.delegated`, or a field on `thread.created`). A reducer, and client handling in
  `client-runtime/src/state.ts`.
- **A task record** with its own state (requested, running, waiting, done, failed, cancelled), the
  delivered flag, and the result text. It is either a small table or derived from the child's
  runs.
- **A wake**: when a child run ends, a decider queues a short message on the parent
  (`run.send`/`run.queued` with a marker so the timeline shows it as a notification, not the
  user's words). Several children finishing together give one message.
- **Mode rule in core**: a child's runtime mode is at most the parent's. Cancel and send check it
  over the whole tree. This belongs in the deciders, so it is tested without I/O.
- **Approvals**: the child's approval requests show as a card in the parent as well. The agent
  never answers approvals.
- **UI**: child rows under their parent in the sidebar (or a "Children" module on the board), a
  link both ways, a Stop on each child, the parent's "needs you" when a child does, and a timeline
  row per delegation.
- **Tool budget**: the injected tool text is budgeted (1.5 KB, `agentTools.test.ts`,
  `notes/budgets.md`). `delegate_task`, `task_status` and `task_cancel` alone need a reviewed
  bump. Keep the descriptions as short as the earlier app's. They were written for that.

## Suggested first slice

1. `delegate_task` (async only, `shared` or `worktree`, inherit or pick an account and model),
   `task_status` and `task_cancel`.
2. The completion wake, delivered-once, and dropping wakes for results already read.
3. A child thread linked to its parent: sidebar nesting, a link back, Stop, approvals surfacing in
   the parent.
4. Later: `wait` mode, `orchestrator_capabilities`, the thread tools (`list`, `read`, `send`,
   `wait`, `interrupt`), `create_threads`, `request_secret`, and the scheduling tools.

## Open questions

- A limit on depth (children of children) and on how many children run at once. The earlier app
  set neither beyond the mode rule.
- Whether children count in the sidebar like threads, or only under their parent.
- Whether a child on another account gets the parent's context. The earlier app sent none, only
  `task`, and that keeps it simple.
- Usage and cost: children spend from the user's accounts on their own. The Usage window should
  show them, and maybe the parent's total including its children.
