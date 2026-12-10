import type { Board, ModuleKind } from "@codeforge/contracts";
import { useEffect, useRef } from "react";
import { FieldError } from "~/components/ui/field.tsx";
import { t } from "../i18n/t.ts";
import { useAddable } from "./Arrange.tsx";
import { ModuleIcon, moduleTitle } from "./modules.tsx";

/**
 * The menu a double-click on empty board space opens (decision 189): the modules this device may
 * still add, placed where the user pointed. Escape, a press outside or a pick closes it.
 */
export function AddMenu(props: {
  board: Board;
  at: { x: number; y: number };
  problem: string | null;
  onPick(kind: ModuleKind): void;
  onClose(): void;
}) {
  const addable = useAddable(props.board);
  const element = useRef<HTMLDivElement>(null);
  const { onClose } = props;
  useEffect(() => {
    element.current?.querySelector("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !element.current?.contains(e.target)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);
  // Kept inside the window: a menu opened near the right or bottom edge opens toward the middle.
  const left = Math.min(props.at.x, window.innerWidth - 220);
  const top = Math.min(props.at.y, window.innerHeight - (addable.length * 32 + 60));
  return (
    <div
      ref={element}
      className="menu board-add-menu"
      role="menu"
      aria-label={t("action.addModule")}
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
    >
      <div className="board-add-menu-title small muted">{t("action.addModule")}</div>
      {addable.length === 0 && <p className="small muted panel-pad">{t("board.addNothing")}</p>}
      {addable.map((kind) => (
        <button
          key={kind}
          type="button"
          role="menuitem"
          className="menu-item icon-label"
          onClick={() => props.onPick(kind)}
        >
          <ModuleIcon kind={kind} />
          {moduleTitle(kind)}
        </button>
      ))}
      {props.problem && (
        <FieldError className="panel-pad m-0" role="alert">
          {props.problem}
        </FieldError>
      )}
    </div>
  );
}
