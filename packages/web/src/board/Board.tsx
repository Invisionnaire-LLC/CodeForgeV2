import type { Board as BoardData, BoardTile } from "@codeforge/contracts";
import { BOARD_COLUMNS, BOARD_ROWS, MODULE_SPECS, type ModuleKind } from "@codeforge/contracts";
import { GripVertical, X } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { t } from "../i18n/t.ts";
import {
  combine,
  fits,
  moveTile,
  newId,
  readingOrder,
  removeModule,
  resizeTile,
  setActive,
  splitOut,
} from "./grid.ts";
import { ModuleBody, type ModuleContext, ModuleIcon, moduleTitle } from "./modules.tsx";
import { cellAt } from "./pointer.ts";

/** Below this width the tiles stack in one column and the board scrolls (decision 182). */
const STACK_BELOW = 900;
/** A stacked tile's height per grid row. */
const STACKED_ROW_PX = 64;
/** How far a pointer moves before a press on a tab or handle becomes a drag. */
const DRAG_SLOP_PX = 4;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Drag =
  | { mode: "move"; tileId: string; offset: { x: number; y: number } }
  | { mode: "resize"; tileId: string }
  | { mode: "split"; moduleId: string; kind: string };

interface DragState {
  drag: Drag;
  start: { x: number; y: number };
  moved: boolean;
  ghost: Rect | null;
  /** The tile whose header the pointer is over: dropping there makes tabs. */
  into: string | null;
}

function useNarrow(element: React.RefObject<HTMLElement | null>, onChange: (n: boolean) => void) {
  const [narrow, setNarrow] = useState(false);
  const report = useRef(onChange);
  report.current = onChange;
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.contentRect.width < STACK_BELOW;
      setNarrow(next);
      report.current(next);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [element]);
  return narrow;
}

const nameOf = (tile: BoardTile) => tile.modules.map((m) => moduleTitle(m.kind)).join(", ");

/** The arrange-mode announcement for a tile's place and size. */
function placeText(tile: BoardTile): string {
  return t("board.moved", {
    name: nameOf(tile),
    x: tile.x + 1,
    y: tile.y + 1,
    w: tile.w,
    h: tile.h,
  });
}

/**
 * The project's module board (decision 182): tiles placed on a 12 × 12 grid that fills the thread
 * page, each showing one module or several as tabs. In arrange mode tiles move, resize, join as
 * tabs and split apart, by pointer or keyboard; outside it nothing on the board can be dragged.
 */
export function Board(props: {
  board: BoardData;
  change(next: BoardData | null): void;
  ctx: ModuleContext;
  /** A tile to highlight briefly, after something brought it forward. */
  flash: string | null;
  arranging: boolean;
  onNarrow(narrow: boolean): void;
}) {
  const { board, change } = props;
  const element = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(element, props.onNarrow);
  const arranging = props.arranging && !narrow;
  const [drag, setDrag] = useState<DragState | null>(null);
  const [said, setSaid] = useState("");
  const tiles = narrow ? readingOrder(board) : board.tiles;

  /** Applies an edit, or says there is no room when the rules refuse it. */
  const apply = (next: BoardData | null, then?: (b: BoardData) => string) => {
    if (!next) {
      setSaid(t("board.noRoom"));
      return;
    }
    change(next);
    if (then) setSaid(then(next));
  };

  const cell = (e: PointerEvent) => {
    const rect = element.current?.getBoundingClientRect();
    return rect ? cellAt({ x: e.clientX, y: e.clientY }, rect) : { x: 0, y: 0 };
  };

  const begin = (e: PointerEvent, next: Drag) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    element.current?.setPointerCapture(e.pointerId);
    setDrag({
      drag: next,
      start: { x: e.clientX, y: e.clientY },
      moved: false,
      ghost: null,
      into: null,
    });
  };

  const headUnder = (e: PointerEvent, self: string | null): string | null => {
    const head = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((node) => node instanceof HTMLElement && node.dataset.tileHead);
    const id = head instanceof HTMLElement ? (head.dataset.tileHead ?? null) : null;
    const target = board.tiles.find((tile) => tile.id === id);
    if (!target || target.id === self || target.modules.some((m) => m.kind === "chat")) return null;
    return target.id;
  };

  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const far =
      Math.abs(e.clientX - drag.start.x) + Math.abs(e.clientY - drag.start.y) > DRAG_SLOP_PX;
    if (!drag.moved && !far) return;
    const at = cell(e);
    const d = drag.drag;
    let ghost: Rect | null = null;
    let into: string | null = null;
    if (d.mode === "move") {
      const tile = board.tiles.find((x) => x.id === d.tileId);
      if (!tile) return;
      into = tile.modules.some((m) => m.kind === "chat") ? null : headUnder(e, tile.id);
      ghost = {
        x: Math.max(0, Math.min(BOARD_COLUMNS - tile.w, at.x - d.offset.x)),
        y: Math.max(0, Math.min(BOARD_ROWS - tile.h, at.y - d.offset.y)),
        w: tile.w,
        h: tile.h,
      };
    } else if (d.mode === "resize") {
      const tile = board.tiles.find((x) => x.id === d.tileId);
      if (!tile) return;
      ghost = {
        x: tile.x,
        y: tile.y,
        w: Math.max(1, at.x - tile.x + 1),
        h: Math.max(1, at.y - tile.y + 1),
      };
    } else {
      const spec = MODULE_SPECS[d.kind as ModuleKind];
      if (!spec) return;
      ghost = {
        ...at,
        w: Math.min(spec.size.w, BOARD_COLUMNS - at.x),
        h: Math.min(spec.size.h, BOARD_ROWS - at.y),
      };
    }
    setDrag({ ...drag, moved: true, ghost, into });
  };

  const placed = (b: BoardData, tileId: string) => {
    const tile = b.tiles.find((x) => x.id === tileId);
    return tile ? placeText(tile) : "";
  };

  const onUp = (e: PointerEvent) => {
    if (!drag) return;
    if (element.current?.hasPointerCapture(e.pointerId)) {
      element.current.releasePointerCapture(e.pointerId);
    }
    setDrag(null);
    const { ghost, into } = drag;
    const d = drag.drag;
    // A press on a tab that never became a drag is a click: show that tab.
    if (!drag.moved && d.mode === "split") {
      const tile = board.tiles.find((x) => x.modules.some((m) => m.id === d.moduleId));
      const index = tile?.modules.findIndex((m) => m.id === d.moduleId) ?? -1;
      if (tile && index >= 0) change(setActive(board, tile.id, index));
      return;
    }
    if (!drag.moved || !ghost) return;
    if (d.mode === "move") {
      if (into) apply(combine(board, d.tileId, into), () => t("board.joined"));
      else apply(moveTile(board, d.tileId, ghost), (b) => placed(b, d.tileId));
    } else if (d.mode === "resize") {
      apply(resizeTile(board, d.tileId, ghost), (b) => placed(b, d.tileId));
    } else {
      const tile = newId("t");
      apply(splitOut(board, d.moduleId, ghost, { tile }), (b) => placed(b, tile));
    }
  };

  const onKey = (e: KeyboardEvent, tile: BoardTile) => {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const step = steps[e.key];
    if (!step || e.target !== e.currentTarget) return;
    e.preventDefault();
    const [dx, dy] = step;
    const next = e.shiftKey
      ? resizeTile(board, tile.id, { w: tile.w + dx, h: tile.h + dy })
      : moveTile(board, tile.id, { x: tile.x + dx, y: tile.y + dy });
    apply(next, (b) => placed(b, tile.id));
  };

  const ghost = drag?.moved ? drag.ghost : null;
  let ghostOk = false;
  if (ghost && drag) {
    const d = drag.drag;
    ghostOk =
      drag.into !== null ||
      (d.mode === "split" ? fits(board, ghost) : fits(board, ghost, d.tileId));
  }
  const style = { "--board-columns": BOARD_COLUMNS, "--board-rows": BOARD_ROWS } as CSSProperties;
  return (
    <div
      ref={element}
      className={`board${narrow ? " board-stacked" : ""}${arranging ? " board-arranging" : ""}`}
      style={style}
      {...(arranging ? { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp } : {})}
    >
      {tiles.map((tile) => (
        <Tile
          key={tile.id}
          tile={tile}
          narrow={narrow}
          flash={props.flash === tile.id}
          target={drag?.into === tile.id}
          ctx={props.ctx}
          arranging={arranging}
          onTab={(index) => change(setActive(board, tile.id, index))}
          onRemove={(moduleId) => apply(removeModule(board, moduleId))}
          onMoveStart={(e) => {
            const at = cell(e);
            begin(e, {
              mode: "move",
              tileId: tile.id,
              offset: { x: at.x - tile.x, y: at.y - tile.y },
            });
          }}
          onResizeStart={(e) => begin(e, { mode: "resize", tileId: tile.id })}
          onSplitStart={(e, moduleId, kind) => begin(e, { mode: "split", moduleId, kind })}
          onKey={(e) => onKey(e, tile)}
        />
      ))}
      {ghost && (
        <div
          className={`board-ghost${ghostOk ? "" : " board-ghost-blocked"}`}
          style={{
            gridColumn: `${ghost.x + 1} / span ${ghost.w}`,
            gridRow: `${ghost.y + 1} / span ${ghost.h}`,
          }}
          aria-hidden="true"
        />
      )}
      <div className="visually-hidden" aria-live="polite">
        {said}
      </div>
    </div>
  );
}

function Tile(props: {
  tile: BoardTile;
  narrow: boolean;
  flash: boolean;
  target: boolean;
  ctx: ModuleContext;
  arranging: boolean;
  onTab(index: number): void;
  onRemove(moduleId: string): void;
  onMoveStart(e: PointerEvent): void;
  onResizeStart(e: PointerEvent): void;
  onSplitStart(e: PointerEvent, moduleId: string, kind: string): void;
  onKey(e: KeyboardEvent): void;
}) {
  const { tile, arranging } = props;
  const chat = tile.modules.some((m) => m.kind === "chat");
  const place: CSSProperties = props.narrow
    ? { height: Math.max(160, tile.h * STACKED_ROW_PX) }
    : { gridColumn: `${tile.x + 1} / span ${tile.w}`, gridRow: `${tile.y + 1} / span ${tile.h}` };
  const active = tile.modules[tile.active] ?? tile.modules[0];
  const only = tile.modules.length === 1 ? tile.modules[0] : undefined;
  const name = nameOf(tile);
  const classes = ["board-tile"];
  if (chat) classes.push("board-tile-chat");
  if (props.flash) classes.push("board-tile-flash");
  if (props.target) classes.push("board-tile-target");
  return (
    <section
      className={classes.join(" ")}
      style={place}
      aria-label={name}
      {...(arranging ? { tabIndex: 0, onKeyDown: props.onKey, title: t("board.keysHint") } : {})}
    >
      {(!chat || arranging) && (
        <div className="board-tile-head" data-tile-head={tile.id}>
          {arranging && (
            <button
              type="button"
              className="board-handle"
              aria-label={t("board.handle", { name })}
              title={t("board.handle", { name })}
              onPointerDown={props.onMoveStart}
            >
              <GripVertical size={14} aria-hidden="true" />
            </button>
          )}
          {only ? (
            <span className="board-tile-title">
              <ModuleIcon kind={only.kind} />
              {moduleTitle(only.kind)}
            </span>
          ) : (
            <div className="board-tabs" role="tablist">
              {tile.modules.map((module, index) => (
                <span key={module.id} className="board-tab-wrap">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={module === active}
                    className={`board-tab${module === active ? " board-tab-active" : ""}`}
                    onClick={() => props.onTab(index)}
                    {...(arranging
                      ? { onPointerDown: (e) => props.onSplitStart(e, module.id, module.kind) }
                      : {})}
                  >
                    <ModuleIcon kind={module.kind} size={13} />
                    {moduleTitle(module.kind)}
                  </button>
                  {arranging && (
                    <RemoveButton kind={module.kind} onClick={() => props.onRemove(module.id)} />
                  )}
                </span>
              ))}
            </div>
          )}
          {arranging && !chat && only && (
            <RemoveButton kind={only.kind} onClick={() => props.onRemove(only.id)} />
          )}
        </div>
      )}
      {active && (
        // Only the tab showing is mounted: a hidden preview or diff would load for nobody.
        <div key={active.id} className="board-tile-body">
          <ModuleBody module={active} ctx={props.ctx} />
        </div>
      )}
      {arranging && <div className="board-tile-shield" aria-hidden="true" />}
      {arranging && (
        <button
          type="button"
          className="board-resize"
          aria-label={t("board.resize", { name })}
          title={t("board.resize", { name })}
          onPointerDown={props.onResizeStart}
        />
      )}
    </section>
  );
}

function RemoveButton(props: { kind: string; onClick(): void }) {
  const label = t("board.remove", { name: moduleTitle(props.kind) });
  return (
    <button
      type="button"
      className="icon-button icon-button-small board-remove"
      aria-label={label}
      title={label}
      onClick={props.onClick}
    >
      <X size={14} aria-hidden="true" />
    </button>
  );
}
