import type { TerminalId, TerminalList, TerminalView } from "@codeforge/contracts";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { cn } from "~/lib/utils.ts";
import "@xterm/xterm/css/xterm.css";
import { Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { askText } from "../askText.ts";
import type { WorkspaceUi } from "./context.tsx";
import { findLinks } from "./terminalLinks.ts";

/** xterm's names for the sixteen ANSI colours, beside the theme's `--term-*` tokens (decision 368). */
const ANSI = [
  ["black", "black"],
  ["red", "red"],
  ["green", "green"],
  ["yellow", "yellow"],
  ["blue", "blue"],
  ["magenta", "magenta"],
  ["cyan", "cyan"],
  ["white", "white"],
  ["brightBlack", "bright-black"],
  ["brightRed", "bright-red"],
  ["brightGreen", "bright-green"],
  ["brightYellow", "bright-yellow"],
  ["brightBlue", "bright-blue"],
  ["brightMagenta", "bright-magenta"],
  ["brightCyan", "bright-cyan"],
  ["brightWhite", "bright-white"],
] as const;

function themeFromCss() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const theme: Record<string, string> = {
    background: v("--card"),
    foreground: v("--text"),
    cursor: v("--accent"),
    selectionBackground: v("--active"),
  };
  // A colour the theme leaves out keeps xterm's own.
  for (const [key, token] of ANSI) {
    const value = v(`--term-${token}`);
    if (value) theme[key] = value;
  }
  return theme;
}

/** One terminal: an xterm view on the server's PTY, restored from scrollback on (re)subscribe. */
export function TerminalPane(props: {
  terminalId: TerminalId;
  visible: boolean;
  /** Takes the keyboard each time this changes to another number; 0 leaves focus alone. */
  focus: number;
  /** Opens a `file:line` printed in the output; without it, only URLs are links. */
  onFileLink?: (path: string, line: number | undefined) => void;
}) {
  const client = useClient();
  const host = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fileLink = useRef(props.onFileLink);
  fileLink.current = props.onFileLink;
  const { terminalId } = props;

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const term = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-code"),
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: themeFromCss(),
      convertEol: false,
    });
    const fit = new FitAddon();
    fitRef.current = fit;
    termRef.current = term;
    term.loadAddon(fit);
    term.open(element);
    // URLs and file:line paths in the output open on click (07).
    const links = term.registerLinkProvider({
      provideLinks(y, callback) {
        const text = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
        const found = findLinks(text).filter((l) => l.kind === "url" || fileLink.current);
        callback(
          found.length === 0
            ? undefined
            : found.map((l) => ({
                text: text.slice(l.start, l.start + l.length),
                range: { start: { x: l.start + 1, y }, end: { x: l.start + l.length, y } },
                activate: () => {
                  if (l.kind === "url") window.open(l.target, "_blank", "noopener,noreferrer");
                  else fileLink.current?.(l.target, l.line);
                },
              })),
        );
      },
    });
    const off = client.subscribeTerminal(terminalId, {
      output(data, reset) {
        if (reset) term.reset();
        term.write(data);
      },
      exit(code) {
        term.write(`\r\n\x1b[2m${t("terminal.exited", { code: code ?? "?" })}\x1b[0m\r\n`);
      },
    });
    const input = term.onData((data) => {
      void client.call("terminal.input", { terminalId, data }).catch(() => {});
    });
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === 0 || element.clientHeight === 0) return;
      fit.fit();
      if (resizeTimer) clearTimeout(resizeTimer);
      // The PTY follows the panel size (S36), at most a few times a second.
      resizeTimer = setTimeout(() => {
        void client
          .call("terminal.resize", { terminalId, cols: term.cols, rows: term.rows })
          .catch(() => {});
      }, 120);
    });
    observer.observe(element);
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const retheme = () => {
      term.options.theme = themeFromCss();
    };
    scheme.addEventListener("change", retheme);
    // A theme change (10): the terminal follows the app's colors.
    window.addEventListener("codeforge:theme", retheme);
    return () => {
      scheme.removeEventListener("change", retheme);
      window.removeEventListener("codeforge:theme", retheme);
      observer.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      input.dispose();
      links.dispose();
      off();
      term.dispose();
      fitRef.current = null;
      termRef.current = null;
    };
  }, [client, terminalId]);

  useEffect(() => {
    if (props.visible) fitRef.current?.fit();
  }, [props.visible]);

  useEffect(() => {
    if (props.focus > 0) termRef.current?.focus();
  }, [props.focus]);

  return (
    <div
      className="terminal-host absolute inset-x-2 inset-y-1"
      ref={host}
      hidden={!props.visible}
    />
  );
}

/** The terminal module: tabs per terminal, each a real shell on the server (07). */
export function TerminalDrawer(props: { ui: WorkspaceUi }) {
  const client = useClient();
  const { threadId } = props.ui;
  const [terminals, setTerminals] = useState<TerminalView[]>([]);
  const [active, setActive] = useState<TerminalId | null>(null);
  const [loaded, setLoaded] = useState(false);
  // The terminal that should have the keyboard, and a counter that changes each time (decision 340).
  const [keyboard, setKeyboard] = useState<{ id: TerminalId | null; version: number }>({
    id: null,
    version: 0,
  });
  const starter = useRef<HTMLButtonElement>(null);
  const bringUp = useCallback((id: TerminalId) => {
    setActive(id);
    setKeyboard((current) => ({ id, version: current.version + 1 }));
  }, []);

  const refresh = useCallback(async () => {
    const list = (await client.call("terminal.list", { threadId })) as TerminalList;
    setTerminals(list.terminals);
    setActive((current) =>
      current && list.terminals.some((x) => x.id === current)
        ? current
        : (list.terminals.at(-1)?.id ?? null),
    );
    setLoaded(true);
    return list.terminals;
  }, [client, threadId]);

  const open = useCallback(async () => {
    const view = (await client.call("terminal.open", {
      threadId,
      cols: 100,
      rows: 20,
    })) as TerminalView;
    setTerminals((list) => [...list, view]);
    bringUp(view.id);
  }, [client, threadId, bringUp]);

  // A project action ran: show its terminal, which may be new (07). Without an id the module
  // itself was asked for: its current terminal, or the button that starts one.
  const activeRef = useRef(active);
  activeRef.current = active;
  const focus = props.ui.terminalFocus;
  useEffect(() => {
    if (!focus) return;
    void refresh()
      .then((list) => {
        const current = list.find((x) => x.id === activeRef.current) ?? list.at(-1);
        const id = focus.id ?? current?.id;
        if (id) bringUp(id);
        else starter.current?.focus();
      })
      .catch(() => {});
  }, [focus, refresh, bringUp]);

  // A shell starts only when asked for: the board shows this module on every thread (decision 182).
  useEffect(() => {
    void refresh().catch(() => setLoaded(true));
  }, [refresh]);

  const rename = async (term: TerminalView) => {
    const title = await askText({
      title: t("terminal.renamePrompt"),
      value: term.title,
    });
    if (!title || title === term.title) return;
    await client.call("terminal.rename", { terminalId: term.id, title }).catch(() => {});
    await refresh().catch(() => {});
  };

  // A printed file:line opens in the editor, relative to the thread's folder.
  const openFile = (path: string, line: number | undefined) => {
    void client
      .call("files.openLink", { threadId, path, ...(line ? { line } : {}) })
      .catch(() => {});
  };

  const kill = async (id: TerminalId) => {
    await client.call("terminal.kill", { terminalId: id }).catch(() => {});
    await refresh().catch(() => {});
  };

  return (
    <section
      // In a tile it fills the tile; in the side panel it keeps a height of its own.
      className="flex h-70 min-h-30 resize-y flex-col overflow-hidden border-t border-border in-[.board-tile]:h-auto in-[.board-tile]:resize-none in-[.board-tile]:border-t-0"
      aria-label={t("panel.terminal")}
    >
      {/* With none open, the line below is the one way to start one. */}
      {terminals.length > 0 && (
        <div
          className="flex min-w-0 items-center gap-0.5 py-1 px-2 border-b border-border"
          role="tablist"
        >
          {terminals.map((term) => (
            <span
              key={term.id}
              className={cn(
                // A long name (the command it ran) is cut on one line; the tooltip has it whole.
                "inline-flex min-w-0 max-w-48 items-center rounded-sm",
                term.id === active && "bg-secondary",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={term.id === active}
                className="min-w-0 truncate bg-transparent border-0 py-1 px-2.5 rounded-sm cursor-pointer"
                onClick={() => bringUp(term.id)}
                onDoubleClick={() => void rename(term)}
                title={t("terminal.renameHint", { title: term.title })}
              >
                {term.title}
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="flex-none"
                aria-label={t("terminal.kill", { title: term.title })}
                title={t("terminal.kill", { title: term.title })}
                onClick={() => void kill(term.id)}
              >
                <X size={13} aria-hidden="true" />
              </Button>
            </span>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="flex-none"
            aria-label={t("terminal.new")}
            title={t("terminal.new")}
            onClick={() => void open()}
          >
            <Plus size={14} aria-hidden="true" />
          </Button>
        </div>
      )}
      <div className="flex-1 min-h-0 relative">
        {loaded && terminals.length === 0 && (
          <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">
            {t("terminal.none")}{" "}
            <Button
              ref={starter}
              type="button"
              variant="link"
              size="sm"
              onClick={() => void open()}
            >
              {t("terminal.new")}
            </Button>
          </p>
        )}
        {terminals.map((term) => (
          <TerminalPane
            key={term.id}
            terminalId={term.id}
            visible={term.id === active}
            focus={term.id === keyboard.id ? keyboard.version : 0}
            onFileLink={openFile}
          />
        ))}
      </div>
    </section>
  );
}
