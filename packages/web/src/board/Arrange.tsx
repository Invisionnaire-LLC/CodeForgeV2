import { type Board, MODULE_KINDS, MODULE_SPECS, type ModuleKind } from "@codeforge/contracts";
import { LayoutGrid, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useWhoAmI } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { addModule, newId } from "./grid.ts";
import { DEFAULT_BOARD, PRESETS } from "./layouts.ts";
import { MODULES, ModuleIcon } from "./modules.tsx";

export type Layout = keyof typeof PRESETS | "reset";

/** Replaces the board with a starting layout, after asking: it throws away the current one. */
export function applyLayout(layout: Layout, change: (next: Board) => void) {
  if (!window.confirm(t("board.replaceConfirm"))) return;
  change(layout === "reset" ? DEFAULT_BOARD : PRESETS[layout]);
}

/**
 * The bar under the thread header while arranging (decision 182): add a module, start from a
 * layout, finish. Escape finishes too.
 */
/** The modules this device may still add to the board: each once, unless it repeats. */
export function useAddable(board: Board): ModuleKind[] {
  const me = useWhoAmI();
  const present = new Set(board.tiles.flatMap((tile) => tile.modules.map((m) => m.kind)));
  const allowed = (kind: ModuleKind) => {
    const scope = MODULES[kind].scope;
    return !scope || me === null || me.scopes.includes(scope);
  };
  return MODULE_KINDS.filter(
    (kind) =>
      kind !== "chat" && allowed(kind) && (MODULE_SPECS[kind].repeatable || !present.has(kind)),
  );
}

export function ArrangeBar(props: { board: Board; change(next: Board): void; onDone(): void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const { onDone } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDone();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  const addable = useAddable(props.board);
  const add = (kind: ModuleKind) => {
    const next = addModule(props.board, kind, { tile: newId("t"), module: newId("m") });
    setProblem(next ? null : t("board.noRoom"));
    if (next) props.change(next);
  };

  return (
    <div className="arrange-bar" role="toolbar" aria-label={t("board.arrange")}>
      <span className="small muted icon-label">
        <Plus size={13} aria-hidden="true" />
        {t("board.add")}
      </span>
      {addable.length === 0 && <span className="small muted">{t("board.addNothing")}</span>}
      {addable.map((kind) => (
        <button
          key={kind}
          type="button"
          className="button button-small icon-label"
          onClick={() => add(kind)}
        >
          <ModuleIcon kind={kind} size={13} />
          {t(MODULES[kind].titleKey)}
        </button>
      ))}
      <span className="arrange-bar-gap" />
      <span className="small muted icon-label">
        <LayoutGrid size={13} aria-hidden="true" />
        {t("board.layouts")}
      </span>
      {(["tiles", "panes", "columns", "reset"] as const).map((layout) => (
        <button
          key={layout}
          type="button"
          className="button button-small"
          onClick={() => applyLayout(layout, props.change)}
        >
          {t(`board.layout.${layout}`)}
        </button>
      ))}
      {problem && (
        <span className="field-error small" role="alert">
          {problem}
        </span>
      )}
      <span className="thread-header-spacer" />
      <button type="button" className="button button-small button-primary" onClick={onDone}>
        {t("board.done")}
      </button>
    </div>
  );
}
