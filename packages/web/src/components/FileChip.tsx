import { ServiceCallError } from "@codeforge/client-runtime";
import { FileText } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { errorText, t } from "../i18n/t.ts";
import type { FileTarget } from "./fileLinks.ts";

/**
 * Opens a file a reply points at. The thread page provides it; markdown drawn
 * anywhere else shows the path as plain text.
 */
export const FileLinks = createContext<((target: FileTarget) => Promise<unknown>) | null>(null);

/**
 * A file a reply points at, drawn as a chip that opens it: in the editor at its line, in its
 * usual app, or shown in the file manager, as the server decides (decisions 303, 359). A file that cannot be opened says why beside the chip for a few seconds.
 */
export function FileChip(props: { target: FileTarget; code?: boolean; children: ReactNode }) {
  const open = useContext(FileLinks);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (failed === null) return;
    const timer = window.setTimeout(() => setFailed(null), 5000);
    return () => window.clearTimeout(timer);
  }, [failed]);
  const { path, line } = props.target;
  if (!open) {
    return props.code ? <code>{props.children}</code> : <span>{props.children}</span>;
  }
  const label = line ? t("file.openAt", { path, line }) : t("file.open", { path });
  const go = () => {
    setFailed(null);
    open(props.target).catch((e: unknown) =>
      setFailed(e instanceof ServiceCallError ? errorText(e.code) : String(e)),
    );
  };
  return (
    <>
      <button
        type="button"
        className="file-chip"
        data-code={props.code ? "" : undefined}
        title={label}
        onClick={go}
      >
        <FileText size={12} aria-hidden="true" />
        {props.children}
      </button>
      {failed !== null && (
        <span role="status" className="file-chip-failed">
          {t("file.openFailed", { reason: failed })}
        </span>
      )}
    </>
  );
}
