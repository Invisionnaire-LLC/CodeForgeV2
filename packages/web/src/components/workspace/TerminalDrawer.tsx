import type { TerminalId, TerminalList, TerminalView } from "@codeforge/contracts";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";
import { findLinks } from "./terminalLinks.ts";

function themeFromCss() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: v("--card"),
    foreground: v("--text"),
    cursor: v("--accent"),
    selectionBackground: v("--active"),
  };
}

/** One terminal: an xterm view on the server's PTY, restored from scrollback on (re)subscribe. */
export function TerminalPane(props: {
  terminalId: TerminalId;
  visible: boolean;
  /** Opens a `file:line` printed in the output; without it, only URLs are links. */
  onFileLink?: (path: string, line: number | undefined) => void;
}) {
  const client = useClient();
  const host = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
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
    };
  }, [client, terminalId]);

  useEffect(() => {
    if (props.visible) fitRef.current?.fit();
  }, [props.visible]);

  return <div className="terminal-host" ref={host} hidden={!props.visible} />;
}

/** The terminal drawer under the chat: tabs per terminal, each a real shell on the server (07). */
export function TerminalDrawer(props: { ui: WorkspaceUi }) {
  const client = useClient();
  const { threadId } = props.ui;
  const [terminals, setTerminals] = useState<TerminalView[]>([]);
  const [active, setActive] = useState<TerminalId | null>(null);
  const [loaded, setLoaded] = useState(false);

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
    setActive(view.id);
  }, [client, threadId]);

  // A project action ran: show its terminal, which may be new (07).
  const focus = props.ui.terminalFocus;
  useEffect(() => {
    if (!focus) return;
    void refresh()
      .then(() => setActive(focus.id))
      .catch(() => {});
  }, [focus, refresh]);

  useEffect(() => {
    let cancelled = false;
    void refresh()
      .then(async (list) => {
        if (!cancelled && list.length === 0) await open();
      })
      .catch(() => setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [refresh, open]);

  const rename = async (term: TerminalView) => {
    const title = window.prompt(t("terminal.renamePrompt"), term.title)?.trim();
    if (!title || title === term.title) return;
    await client.call("terminal.rename", { terminalId: term.id, title }).catch(() => {});
    await refresh().catch(() => {});
  };

  // A printed file:line opens in the editor, relative to the thread's folder.
  const openFile = (path: string, line: number | undefined) => {
    void client
      .call("files.openInEditor", { threadId, path, ...(line ? { line } : {}) })
      .catch(() => {});
  };

  const kill = async (id: TerminalId) => {
    await client.call("terminal.kill", { terminalId: id }).catch(() => {});
    await refresh().catch(() => {});
  };

  return (
    <section className="terminal-drawer" aria-label={t("panel.terminal")}>
      <div className="terminal-tabs" role="tablist">
        {terminals.map((term) => (
          <span
            key={term.id}
            className={`terminal-tab${term.id === active ? " terminal-tab-active" : ""}`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={term.id === active}
              className="terminal-tab-label"
              onClick={() => setActive(term.id)}
              onDoubleClick={() => void rename(term)}
              title={t("terminal.renameHint")}
            >
              {term.title}
            </button>
            <button
              type="button"
              className="icon-button icon-button-small"
              aria-label={t("terminal.kill", { title: term.title })}
              title={t("terminal.kill", { title: term.title })}
              onClick={() => void kill(term.id)}
            >
              ×
            </button>
          </span>
        ))}
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t("terminal.new")}
          title={t("terminal.new")}
          onClick={() => void open()}
        >
          +
        </button>
        <span className="terminal-tabs-spacer" />
        <button
          type="button"
          className="icon-button icon-button-small"
          aria-label={t("panel.close")}
          onClick={props.ui.toggleTerminal}
        >
          ▾
        </button>
      </div>
      <div className="terminal-body">
        {loaded && terminals.length === 0 && (
          <p className="muted small panel-pad">{t("terminal.none")}</p>
        )}
        {terminals.map((term) => (
          <TerminalPane
            key={term.id}
            terminalId={term.id}
            visible={term.id === active}
            onFileLink={openFile}
          />
        ))}
      </div>
    </section>
  );
}
