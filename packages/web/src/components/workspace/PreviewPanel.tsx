import { useEffect, useState } from "react";
import { Button, buttonVariants } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { useClient } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/i;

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
  const problem = props.url ? problemWith(props.url) : null;

  return (
    <div className="flex flex-col h-full">
      <form
        className="flex flex-wrap gap-1.5 border-b border-border p-2 [&_:is([data-slot=input],[data-slot=native-select],[data-slot=textarea])]:min-w-0 [&_:is([data-slot=input],[data-slot=native-select],[data-slot=textarea])]:flex-[1_1_160px]"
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
          <>
            <Button type="button" size="sm" onClick={() => setReloads((n) => n + 1)}>
              {t("preview.reload")}
            </Button>
            <a
              className={buttonVariants({ size: "sm" })}
              href={props.url}
              target="_blank"
              rel="noreferrer"
            >
              {t("preview.openBrowser")}
            </a>
          </>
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
