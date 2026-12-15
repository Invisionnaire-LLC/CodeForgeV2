import { ExternalLink, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { raise } from "../topLayer.ts";
import type { WorkspaceUi } from "./context.tsx";

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/i;

/** Everything under the app's top bar, in place of a popover's own centred box. */
const MAXIMIZED = {
  position: "fixed",
  inset: "44px 0 0",
  width: "auto",
  height: "auto",
  margin: 0,
  border: 0,
  padding: 0,
  background: "var(--card)",
  color: "inherit",
} as const;

/** Why a page will not show here, if it will not. */
function problemWith(url: string): "self" | "elsewhere" | null {
  try {
    const target = new URL(url);
    // CodeForge's own pages would run with its permissions in the frame.
    if (target.origin === window.location.origin) return "self";
    // localhost means the machine the browser runs on, not the server, when they differ.
    if (LOOPBACK.test(target.hostname) && !LOOPBACK.test(window.location.hostname)) {
      return "elsewhere";
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The built-in preview (M8): the thread's preview page in a sandboxed frame, with its address,
 * reload and a way out to the system browser. The thread stores the address, so a project action
 * or an agent's tool can set it and every client shows the same page.
 *
 * Maximized, the panel itself goes on the top layer, under the app's top bar (decision 338): its
 * frame stays where it is in the document, as a frame that is moved loads its page again.
 */
export function PreviewPanel(props: { ui: WorkspaceUi; url: string | null }) {
  const client = useClient();
  const [address, setAddress] = useState(props.url ?? "");
  const [reloads, setReloads] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setAddress(props.url ?? ""), [props.url]);

  const go = async (next: string | null) => {
    const result = await client.command("thread.setPreview", {
      threadId: props.ui.threadId,
      url: next,
    });
    setError(result.status === "rejected" ? errorText(result.error.code) : null);
    if (result.status === "accepted" && next === props.url) setReloads((n) => n + 1);
  };
  const open = props.url !== null;
  const panel = useRef<HTMLDivElement>(null);
  const [wanted, setWanted] = useState(false);
  const maximized = wanted && open;
  // A closed page leaves nothing to maximize, and the next one opens in the panel.
  useEffect(() => {
    if (!open) setWanted(false);
  }, [open]);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!maximized || !node) return;
    raise(node);
    const onKey = (e: KeyboardEvent) => {
      // A window opened over the preview takes its own Escape.
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      // Not the message box's Escape behind the preview, which stops the run.
      e.preventDefault();
      e.stopPropagation();
      setWanted(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      node.removeAttribute("popover");
    };
  }, [maximized]);
  const toggle = () => setWanted(!maximized);
  const close = () => void go(null);
  useAction("preview.maximize", toggle, { enabled: open });
  useAction("preview.close", close, { enabled: open });
  const sizeLabel = maximized ? t("preview.restore") : t("preview.maximize");
  const problem = props.url ? problemWith(props.url) : null;

  return (
    <div ref={panel} className="flex flex-col h-full" style={maximized ? MAXIMIZED : undefined}>
      <form
        className="flex flex-wrap items-center gap-1.5 border-b border-border p-2 [&_:is([data-slot=input],[data-slot=native-select],[data-slot=textarea])]:min-w-0 [&_:is([data-slot=input],[data-slot=native-select],[data-slot=textarea])]:flex-[1_1_160px]"
        onSubmit={(e) => {
          e.preventDefault();
          const next = address.trim();
          void go(next ? (/^[a-z][a-z0-9+.-]*:\/\//i.test(next) ? next : `http://${next}`) : null);
        }}
      >
        <Input
          size="sm"
          aria-label={t("preview.address")}
          placeholder={t("preview.placeholder")}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <Button type="submit" size="sm">
          {t("preview.go")}
        </Button>
        {props.url && (
          <span className="flex flex-none">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("preview.reload")}
              title={t("preview.reload")}
              onClick={() => setReloads((n) => n + 1)}
            >
              <RefreshCw size={14} aria-hidden="true" />
            </Button>
            <a
              className={buttonVariants({ variant: "ghost", size: "icon" })}
              href={props.url}
              target="_blank"
              rel="noreferrer"
              aria-label={t("preview.openBrowser")}
              title={t("preview.openBrowser")}
            >
              <ExternalLink size={14} aria-hidden="true" />
            </a>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={sizeLabel}
              title={sizeLabel}
              onClick={toggle}
            >
              {maximized ? (
                <Minimize2 size={14} aria-hidden="true" />
              ) : (
                <Maximize2 size={14} aria-hidden="true" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("preview.close")}
              title={t("preview.close")}
              onClick={close}
            >
              <X size={15} aria-hidden="true" />
            </Button>
          </span>
        )}
      </form>
      {error && (
        <FieldError as="div" role="alert">
          {error}
        </FieldError>
      )}
      {!props.url ? (
        <div className="m-auto max-w-110 p-6 text-center text-[12px] text-muted-foreground">
          {t("preview.empty")}
        </div>
      ) : problem === "self" ? (
        <div className="m-auto max-w-110 p-6 text-center text-[12px] text-muted-foreground">
          {t("preview.self")}
        </div>
      ) : (
        <>
          {problem === "elsewhere" && (
            <div className="text-[12px] py-1.5 px-2.5 border-b border-border">
              {t("preview.elsewhere")}
            </div>
          )}
          <iframe
            key={`${props.url}#${reloads}`}
            className="flex-1 w-full border-0 bg-[#fff]"
            title={t("preview.frameTitle")}
            src={props.url}
            // The page keeps its own origin: it cannot read CodeForge or navigate its window.
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
            referrerPolicy="no-referrer"
          />
        </>
      )}
    </div>
  );
}
