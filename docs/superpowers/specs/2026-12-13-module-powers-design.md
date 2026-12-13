# Module powers (decision 323)

Asked by the user on 2026-12-13: custom modules (decision 319) could only read, so most of the
modules people build as Claude mods could not be made in CodeForge. The user wants the platform to
allow them, not the modules themselves: "make it possible for the custom module to work so that I
can build these and more". Their own modules, made through their own agents; they accept that a
module with these powers can do what the agent can.

## Goals

- A module can follow the agent live, act in the thread, write and run in the thread's folder,
  reach the network and read images, through `window.codeforge`.
- The agent asks for what a module needs when it saves it; the user can switch any of it off per
  module in Your modules. No prompt when a module uses what it has.
- The agent's guide says plainly what each power does, so it stops answering "can't".

Non-goals: building any of the modules; a board-wide backdrop layer; holding a tool call when the
agent runs without asking (needs a hook in each provider); embedded third-party players that need
a frame origin of their own (module pages keep an opaque origin).

## Powers and reads

Reads stay as they are, plus two:

- `image`: an image file of the thread's folder, as a `data:` URL (the frame fetches it through
  `files.image`; at most 8 MB).
- `limits`: the thread's account's usage windows (`InstanceView.limits`), watchable.

Powers, new, listed on the module beside its reads:

| Power     | `window.codeforge`                                                                 | Built on                                                                                  |
| --------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `feed`    | `read`/`on("items" \| "runs" \| "asks")`                                           | The thread page's store (items, runs, asks)                                               |
| `act`     | `send(text)`, `compose(text)`, `answer(askId, optionId)`, `stop()`, `preview(url)` | `run.send`, the composer's `appendToDraft`, `ask.respond`, `run.interrupt`, `showPreview` |
| `write`   | `write(path, text, { base64 })`                                                    | New service `files.write` (scope files-write)                                             |
| `run`     | `run(command, { timeoutMs })` → `{ exitCode, stdout, stderr, timedOut }`           | New service `terminal.exec` (scope terminal)                                              |
| `network` | plain `fetch`, `WebSocket`, `<iframe>`                                             | The page served with a wider content policy                                               |

- `CustomModuleView` gains `powers` (what the agent asked for) and `off` (what the user switched
  off), both defaulting to empty, so saved modules and old events still read. A module may use
  `powers − off`.
- The agent's tool takes one list, `uses`, of reads and powers (`reads` is still accepted); the
  record splits it. Re-saving keeps the user's `off`.
- `act`, `write` and `run` start off: the agent asking for one does not turn it on, the user does,
  in Your modules (a security review's finding, the user's choice). A power the module already
  had keeps its switch when the agent saves the same page again; a new page, or a power asked
  for anew, starts off again. `feed`
  and `network` start on. `save_module` says which powers wait for the user.
- A device without the files-write scope cannot write, and one without terminal scope cannot run.
- Switching is the admin command `module.setPower { moduleId, power, on }`, which emits
  `module.saved` with the new record.
- Device scopes still apply: each call is this device's own.

### Feed shape

Items go to the page as `{ id, runId, kind, status, startedAt, endedAt, parentItemId, payload }`,
with every string in the payload cut to 8 KB. `on("items")` first gets every loaded item, then only
the items that changed. Runs and asks go whole: `{ id, status, startedAt, endedAt, failure }` and
`{ id, runId, kind, prompt, detail, options, status }`.

### Write and run

- `files.write { threadId, path, text | base64 }` (scope files-write): inside the folder by the same check as reading
  (`resolveInside`), folders made as needed, at most 8 MB, never `.git`.
- `terminal.exec { threadId, command, timeoutMs ≤ 120 000 }`: the user's login shell with
  `-c command` in the thread's folder and the thread account's environment, stdout and stderr each
  capped at 1 MB, killed at the timeout.

### Network

`page.url` takes an optional `moduleId`. When that module may use `network`, the address is signed
with `net=1` and the page is served with `connect-src`, `frame-src`, `img-src`, `media-src`,
`script-src` and `style-src` open to `http: https: ws: wss:`. Pages shown in threads are unchanged.
The frame stays `sandbox="allow-scripts"`: an opaque origin with no cookies or storage of the app.

## Limits that stay

- Sites that refuse to be framed (YouTube, TikTok and Instagram feeds) stay refused.
- Players that need a real origin may not run in the opaque frame.
- `answer` works on approvals the agent asks for; with Ask first off, nothing waits.

## Tasks

1. Contracts: reads `image`, `limits`; `MODULE_POWERS`; `powers`/`off`; `usableBy`; command
   `module.setPower`; services `files.write`, `terminal.exec`; `page.url` `moduleId`. Core decider
   and save keeping `off`.
2. Server: `files.write`, `terminal.exec`, network pages, `uses` in `save_module`, the guide.
3. Web bridge: new ops and their checks (`moduleBridge.ts`), the frame answering them
   (`ModuleFrame.tsx`), page-side API (`pages.ts`).
4. Your modules: each module's powers with a switch.
5. Docs: decision 323, rules and security checklists, budgets, CLAUDE.md.
