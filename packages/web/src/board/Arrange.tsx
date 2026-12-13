import {
  type Board,
  type BoardKind,
  customKind,
  MODULE_KINDS,
  MODULE_SPECS,
  type ModuleKind,
} from "@codeforge/contracts";
import { LayoutGrid, Plus, Shapes } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { useWhoAmI } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { customModules } from "./customModules.ts";
import { addModule, newId } from "./grid.ts";
import { DEFAULT_BOARD, PRESETS } from "./layouts.ts";
import { MODULES, ModuleIcon, moduleTitle } from "./modules.tsx";
import { DRAG_SLOP_PX, type StartAdding } from "./pointer.ts";
import { useYourModules } from "./YourModules.tsx";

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
/**
 * The modules this device may still add to the board: each once, unless it repeats; then the
 * modules made in CodeForge, by name (decision 319).
 */
export function useAddable(board: Board): BoardKind[] {
  const me = useWhoAmI();
  const present = new Set(board.tiles.flatMap((tile) => tile.modules.map((m) => m.kind)));
  const allowed = (kind: ModuleKind) => {
    const scope = MODULES[kind].scope;
    return !scope || me === null || me.scopes.includes(scope);
  };
  const core: BoardKind[] = MODULE_KINDS.filter(
    (kind) =>
      kind !== "chat" && allowed(kind) && (MODULE_SPECS[kind].repeatable || !present.has(kind)),
  );
  const custom = customModules()
    .map((m) => customKind(m.id))
    .filter((kind) => !present.has(kind));
  return [...core, ...custom];
}

/**
 * A module in the Add bar (decision 228): dragged, it goes onto the board where it is let go;
 * clicked or pressed from the keyboard, it goes where the board has room.
 */
function AddChip(props: { kind: BoardKind; onAdd(): void; onDrag: StartAdding }) {
  const press = useRef<{ x: number; y: number } | null>(null);
  // The click that can follow a drag is not a request to add.
  const dragged = useRef(false);
  const onMove = (e: PointerEvent<HTMLButtonElement>) => {
    const from = press.current;
    if (!from) return;
    if (Math.abs(e.clientX - from.x) + Math.abs(e.clientY - from.y) <= DRAG_SLOP_PX) return;
    press.current = null;
    dragged.current = true;
    const settle = () => {
      window.removeEventListener("pointerup", settle, true);
      window.removeEventListener("pointercancel", settle, true);
      // After the click the release may send.
      window.setTimeout(() => {
        dragged.current = false;
      });
    };
    window.addEventListener("pointerup", settle, true);
    window.addEventListener("pointercancel", settle, true);
    e.currentTarget.releasePointerCapture(e.pointerId);
    props.onDrag(props.kind, e);
  };
  return (
    <Button
      type="button"
      size="sm"
      className="cursor-grab inline-flex items-center gap-1.5 [touch-action:none]"
      title={t("board.addHint")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        press.current = { x: e.clientX, y: e.clientY };
        // Held, so the press is still this button's when the pointer leaves it before the drag starts.
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={onMove}
      onPointerUp={() => {
        press.current = null;
      }}
      onPointerCancel={() => {
        press.current = null;
      }}
      onClick={() => {
        if (!dragged.current) props.onAdd();
      }}
    >
      <ModuleIcon kind={props.kind} size={13} />
      {moduleTitle(props.kind)}
    </Button>
  );
}

export function ArrangeBar(props: {
  board: Board;
  change(next: Board): void;
  /** Starts dragging a module onto the board. */
  onDrag: StartAdding;
  onDone(): void;
}) {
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
  const add = (kind: BoardKind) => {
    const next = addModule(props.board, kind, { tile: newId("t"), module: newId("m") });
    setProblem(next ? null : t("board.noRoom"));
    if (next) props.change(next);
  };

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 py-1.5 px-3.5 border-b border-border"
      role="toolbar"
      aria-label={t("board.arrange")}
    >
      <span className="text-[12px] text-muted-foreground inline-flex items-center gap-1.5">
        <Plus size={13} aria-hidden="true" />
        {t("board.add")}
      </span>
      {addable.length === 0 && (
        <span className="text-[12px] text-muted-foreground">{t("board.addNothing")}</span>
      )}
      {addable.map((kind) => (
        <AddChip key={kind} kind={kind} onAdd={() => add(kind)} onDrag={props.onDrag} />
      ))}
      <span className="w-3" />
      <span className="text-[12px] text-muted-foreground inline-flex items-center gap-1.5">
        <LayoutGrid size={13} aria-hidden="true" />
        {t("board.layouts")}
      </span>
      {(["tiles", "panes", "columns", "reset"] as const).map((layout) => (
        <Button
          key={layout}
          type="button"
          size="sm"
          onClick={() => applyLayout(layout, props.change)}
        >
          {t(`board.layout.${layout}`)}
        </Button>
      ))}
      {problem && (
        <FieldError as="span" role="alert">
          {problem}
        </FieldError>
      )}
      <span className="flex-1" />
      <Button
        type="button"
        size="sm"
        className="inline-flex items-center gap-1.5"
        onClick={() => useYourModules.getState().set(true)}
      >
        <Shapes size={13} aria-hidden="true" />
        {t("action.yourModules")}
      </Button>
      <Button type="button" variant="primary" size="sm" onClick={onDone}>
        {t("board.done")}
      </Button>
    </div>
  );
}
