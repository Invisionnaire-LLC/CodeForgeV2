import type { Board, BoardKind } from "@codeforge/contracts";
import { useEffect, useRef } from "react";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
} from "~/components/ui/dropdown-menu.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { t } from "../i18n/t.ts";
import { useAddable } from "./ArrangeBar.tsx";
import { ModuleIcon, moduleTitle } from "./modules.tsx";

/**
 * The menu a double-click on empty board space opens (decision 189): the modules this device may
 * still add, placed where the user pointed. Escape, a press outside or a pick closes it.
 */
export function AddMenu(props: {
  board: Board;
  at: { x: number; y: number };
  problem: string | null;
  onPick(kind: BoardKind): void;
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
    <DropdownMenuContent
      ref={element}
      className="fixed z-30 min-w-50 m-0"
      aria-label={t("action.addModule")}
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
    >
      <DropdownMenuLabel>{t("action.addModule")}</DropdownMenuLabel>
      {addable.length === 0 && (
        <p className="text-[12px] text-muted-foreground py-2 px-3 m-0">{t("board.addNothing")}</p>
      )}
      {addable.map((kind) => (
        <DropdownMenuItem
          key={kind}
          className="inline-flex items-center gap-1.5"
          onClick={() => props.onPick(kind)}
        >
          <ModuleIcon kind={kind} />
          {moduleTitle(kind)}
        </DropdownMenuItem>
      ))}
      {props.problem && (
        <FieldError className="m-0 py-2 px-3" role="alert">
          {props.problem}
        </FieldError>
      )}
    </DropdownMenuContent>
  );
}
