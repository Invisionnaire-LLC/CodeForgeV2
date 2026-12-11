import { Check, Copy } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { t } from "../i18n/t.ts";
import { ContextMenu } from "./ContextMenu.tsx";
import { copyRich, copyText } from "./copyText.ts";
import {
  type TableNode,
  tableCsv,
  tableHtml,
  tableMarkdown,
  tableText,
  tableTsv,
} from "./tableCopy.ts";

type Form = "markdown" | "csv" | "rich";

/**
 * A table in a reply: it scrolls sideways in its own box when wider than the reply, and a button
 * under it copies it as Markdown, as CSV, or as a table documents and spreadsheets paste
 * (decision 303).
 */
export function ReplyTable(props: { node: TableNode | undefined; children: ReactNode }) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const close = useCallback(() => setMenuAt(null), []);
  const copy = async (form: Form) => {
    if (!props.node) return;
    const text = tableText(props.node);
    const done =
      form === "markdown"
        ? await copyText(tableMarkdown(text))
        : form === "csv"
          ? await copyText(tableCsv(text))
          : await copyRich(tableHtml(text), tableTsv(text));
    setState(done ? "copied" : "failed");
    window.setTimeout(() => setState("idle"), 2000);
  };
  const label =
    state === "copied"
      ? t("run.copied")
      : state === "failed"
        ? t("run.copyFailed")
        : t("table.copy");
  return (
    <div className="md-table">
      <div className="md-table-scroll">
        <table>{props.children}</table>
      </div>
      {props.node && (
        <div className="md-table-actions">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setMenuAt({ x: box.left, y: box.bottom + 4 });
            }}
          >
            {state === "copied" ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
          </Button>
        </div>
      )}
      {menuAt && (
        <ContextMenu
          at={menuAt}
          label={t("table.copy")}
          onClose={close}
          items={[
            { id: "markdown", label: t("table.copyMarkdown"), run: () => void copy("markdown") },
            { id: "csv", label: t("table.copyCsv"), run: () => void copy("csv") },
            { id: "rich", label: t("table.copyRich"), run: () => void copy("rich") },
          ]}
        />
      )}
    </div>
  );
}
