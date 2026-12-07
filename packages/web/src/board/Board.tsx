import type { Board as BoardData, BoardTile } from "@codeforge/contracts";
import { BOARD_COLUMNS, BOARD_ROWS, type ModuleKind } from "@codeforge/contracts";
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
import { AddMenu } from "./AddMenu.tsx";
import {
  addModuleAt,
  combine,
  fits,
  gapHandles,
  moveTile,
  newId,
  type ResizeHandle,
  readingOrder,
  removeModule,
  reshapeTile,
  resizeTile,
  type SnapZone,
  setActive,
  slideTarget,
  slideTile,
  snapTile,
  stretched,
  swapTarget,
  swapTiles,
} from "./grid.ts";
import { ModuleBody, type ModuleContext, ModuleIcon, moduleTitle } from "./modules.tsx";
import { tileNode, useGlide } from "./motion.ts";
import { cellAt, zoneAt } from "./pointer.ts";
import { type Side, showBoard } from "./sides.ts";

/** Below this board width the tiles stack in one column and the board scrolls (decisions 182, 186). */
const STACK_BELOW = 640;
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

/** The sides first, then the corners, which sit over their ends. */
const GRIPS: readonly ResizeHandle[] = ["n", "e", "s", "w", "nw", "ne", "sw", "se"];

type Drag =
  | { mode: "move"; tileId: string; offset: { x: number; y: number } }
  | { mode: "resize"; tileId: string; handle: ResizeHandle };

interface DragState {
  drag: Drag;
  start: { x: number; y: number };
  moved: boolean;
  ghost: Rect | null;
  /** The tile whose header the pointer is over: dropping there makes tabs. */
  into: string | null;
  /** The tile the drop lands on, which trades places with the dragged one (decision 188). */
  swap: string | null;
  /** Where the tile lands after crossing its neighbours, which shift back (decision 193). */
  slide: { x: number; y: number } | null;
  /** The edge or corner the pointer is on, and whether the tile can dock there (decision 195). */
  snap: { zone: SnapZone; fits: boolean } | null;
  /** The zone the press began in: it does not snap until the pointer has left it once. */
  home: SnapZone | null;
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
 * page, each showing one module or several as tabs. In arrange mode a press anywhere on a tile
 * drags it (decision 187): it moves, or joins another tile as tabs; the corner resizes and ×
 * removes a module. Nothing inside a module responds while arranging. Outside arrange mode a
 * tile cannot be moved, but the gaps around it resize it (decision 218).
 */
export function Board(props: {
  board: BoardData;
  change(next: BoardData | null): void;
  ctx: ModuleContext;
  /** A tile to highlight briefly, after something brought it forward. */
  flash: string | null;
  arranging: boolean;
  /** The sides this device hides (decision 194); arrange mode shows the whole board. */
  hidden: Readonly<Record<Side, boolean>>;
  /** This device may change the board: a double-click on empty space adds a module there. */
  editable: boolean;
  onNarrow(narrow: boolean): void;
}) {
  const { board, change } = props;
  const element = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(element, props.onNarrow);
  const arranging = props.arranging && !narrow;
  const [drag, setDrag] = useState<DragState | null>(null);
  const [said, setSaid] = useState("");
  // A double-click on the board itself, not on a tile, is on empty space (decision 189). The
  // palette's "Add a module" covers keyboard use.
  const canAdd = props.editable && !narrow;
  useEffect(() => {
    const board = element.current;
    if (!board || !canAdd) return;
    const onDoubleClick = (e: MouseEvent) => {
      if (e.target !== board) return;
      const cell = cellAt({ x: e.clientX, y: e.clientY }, board.getBoundingClientRect());
      setAdding({ cell, at: { x: e.clientX, y: e.clientY }, problem: null });
    };
    board.addEventListener("dblclick", onDoubleClick);
    return () => board.removeEventListener("dblclick", onDoubleClick);
  }, [canAdd]);
  const [adding, setAdding] = useState<{
    cell: { x: number; y: number };
    at: { x: number; y: number };
    problem: string | null;
  } | null>(null);
  // What is drawn; every edit below still works on the saved board.
  const shown = arranging ? board : showBoard(board, props.hidden);
  const tiles = narrow ? readingOrder(shown) : shown.tiles;
  // Outside Edit layout the gaps around a tile resize it (decision 218). Not with a side hidden:
  // the tiles drawn then are not where the saved board has them.
  const sizing = props.editable && !narrow && !arranging && shown === board;
  // Tiles glide when what is drawn changes, and when a drag ends (decision 196).
  const places = tiles.map((tile) => `${tile.id}:${tile.x},${tile.y},${tile.w},${tile.h}`);
  /** How far the dragged tile is drawn from its place. */
  const lift = useRef({ dx: 0, dy: 0 });
  const dropped = useGlide(element, `${drag === null}|${places.join("|")}`, !narrow);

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
  const zone = (e: PointerEvent) => {
    const rect = element.current?.getBoundingClientRect();
    return rect ? zoneAt({ x: e.clientX, y: e.clientY }, rect) : null;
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
      swap: null,
      slide: null,
      snap: null,
      home: next.mode === "move" ? zone(e) : null,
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
    let swap: string | null = null;
    let slide: DragState["slide"] = null;
    let snap: DragState["snap"] = null;
    let home = drag.home;
    if (d.mode === "move") {
      const tile = board.tiles.find((x) => x.id === d.tileId);
      if (!tile) return;
      // The tile itself follows the pointer; the ghost shows where it will land. Moved here, not
      // through state, so a drag does not redraw the board on every pointer event.
      const root = element.current;
      const node = tileNode(root, tile.id);
      if (root && node) {
        // It stays on the board: past an edge the pointer goes on and the tile waits there.
        const within = (by: number, low: number, high: number) => Math.max(low, Math.min(high, by));
        const dx = within(
          e.clientX - drag.start.x,
          -node.offsetLeft,
          root.clientWidth - node.offsetLeft - node.offsetWidth,
        );
        const dy = within(
          e.clientY - drag.start.y,
          -node.offsetTop,
          root.clientHeight - node.offsetTop - node.offsetHeight,
        );
        node.style.transform = `translate(${dx}px, ${dy}px)`;
        lift.current = { dx, dy };
      }
      ghost = {
        x: Math.max(0, Math.min(BOARD_COLUMNS - tile.w, at.x - d.offset.x)),
        y: Math.max(0, Math.min(BOARD_ROWS - tile.h, at.y - d.offset.y)),
        w: tile.w,
        h: tile.h,
      };
      // At an edge of the board the tile docks there: a side at full height, a corner at half,
      // the top or bottom at full width.
      const edge = zone(e);
      if (edge !== home) home = null;
      if (edge && edge !== home) {
        const spot = snapTile(board, tile.id, edge)?.tiles.find((x) => x.id === tile.id);
        snap = { zone: edge, fits: spot !== undefined };
        if (spot) ghost = { x: spot.x, y: spot.y, w: spot.w, h: spot.h };
      } else {
        into = tile.modules.some((m) => m.kind === "chat") ? null : headUnder(e, tile.id);
        // Dropped on one other tile, the two trade places; the ghost shows where it would land.
        const blocked = !into && !fits(board, ghost, tile.id);
        swap = blocked ? swapTarget(board, tile.id, ghost) : null;
        const other = board.tiles.find((x) => x.id === swap);
        if (other) ghost = { x: other.x, y: other.y, w: other.w, h: other.h };
        // Covering several tiles, it crosses them instead and they shift into the space it left.
        slide = blocked && !swap ? slideTarget(board, tile.id, ghost) : null;
        if (slide) ghost = { ...ghost, ...slide };
      }
    } else {
      const tile = board.tiles.find((x) => x.id === d.tileId);
      if (!tile) return;
      // The side or corner held follows the pointer; the opposite ones stay put.
      ghost = stretched(tile, d.handle, at);
    }
    const next = { ...drag, moved: true, ghost, into, swap, slide, snap, home };
    if (JSON.stringify(next) !== JSON.stringify(drag)) setDrag(next);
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
    const { ghost, into, swap, slide, snap } = drag;
    const d = drag.drag;
    // The tile goes back under the grid's control, and glides from where it was let go.
    const node = d.mode === "move" ? tileNode(element.current, d.tileId) : null;
    if (node?.style.transform) {
      node.style.transform = "";
      dropped.current = { id: d.tileId, ...lift.current };
    }
    if (!drag.moved || !ghost) return;
    if (d.mode === "move") {
      if (snap) apply(snapTile(board, d.tileId, snap.zone), (b) => placed(b, d.tileId));
      else if (into) apply(combine(board, d.tileId, into), () => t("board.joined"));
      else if (swap) apply(swapTiles(board, d.tileId, swap), (b) => placed(b, d.tileId));
      else if (slide) apply(slideTile(board, d.tileId, slide), (b) => placed(b, d.tileId));
      else apply(moveTile(board, d.tileId, ghost), (b) => placed(b, d.tileId));
    } else {
      apply(reshapeTile(board, d.tileId, ghost), (b) => placed(b, d.tileId));
    }
  };

  const onKey = (e: KeyboardEvent, tile: BoardTile) => {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (e.target !== e.currentTarget) return;
    // Home, End, Page Up and Page Down dock the tile against an edge, as a drag there does.
    const edges: Record<string, SnapZone> = {
      Home: "left",
      End: "right",
      PageUp: "top",
      PageDown: "bottom",
    };
    const edge = edges[e.key];
    if (edge) {
      e.preventDefault();
      apply(snapTile(board, tile.id, edge), (b) => placed(b, tile.id));
      return;
    }
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    const [dx, dy] = step;
    const to = { x: tile.x + dx, y: tile.y + dy };
    // With no free cell that way, the tile crosses its neighbours to the nearest spot it can take.
    const across = () => {
      const target = slideTarget(board, tile.id, to);
      return target && slideTile(board, tile.id, target);
    };
    const next = e.shiftKey
      ? resizeTile(board, tile.id, { w: tile.w + dx, h: tile.h + dy })
      : (moveTile(board, tile.id, to) ?? across());
    apply(next, (b) => placed(b, tile.id));
  };

  const ghost = drag?.moved ? drag.ghost : null;
  let ghostOk = false;
  if (ghost && drag) {
    if (drag.drag.mode === "resize") {
      ghostOk = reshapeTile(board, drag.drag.tileId, ghost) !== null;
    } else {
      ghostOk = drag.snap
        ? drag.snap.fits
        : drag.into !== null ||
          drag.swap !== null ||
          drag.slide !== null ||
          fits(board, ghost, drag.drag.tileId);
    }
  }
  // The board holds the pointer while dragging, so it shows the cursor: the handle's while
  // resizing, a closed hand while moving.
  let dragging = "";
  if (drag?.moved) {
    dragging =
      drag.drag.mode === "resize" ? ` board-sizing-${drag.drag.handle}` : " board-dragging";
  }
  const style = { "--board-columns": BOARD_COLUMNS, "--board-rows": BOARD_ROWS } as CSSProperties;
  const addHere = (kind: ModuleKind) => {
    if (!adding) return;
    const tile = newId("t");
    const next = addModuleAt(board, kind, adding.cell, { tile, module: newId("m") });
    if (!next) {
      setAdding({ ...adding, problem: t("board.noRoom") });
      return;
    }
    setAdding(null);
    apply(next, (b) => placed(b, tile));
  };
  return (
    <div
      ref={element}
      className={`board${narrow ? " board-stacked" : ""}${arranging ? " board-arranging" : ""}${dragging}`}
      style={style}
      {...(arranging || sizing
        ? { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp }
        : {})}
    >
      {tiles.map((tile) => (
        <Tile
          key={tile.id}
          tile={tile}
          narrow={narrow}
          flash={props.flash === tile.id}
          target={drag?.into === tile.id}
          lifted={drag?.moved === true && drag.drag.mode === "move" && drag.drag.tileId === tile.id}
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
          onResizeStart={(e, handle) => begin(e, { mode: "resize", tileId: tile.id, handle })}
          onKey={(e) => onKey(e, tile)}
        />
      ))}
      {sizing &&
        gapHandles(tiles).map(({ tileId, handle }) => {
          const tile = tiles.find((x) => x.id === tileId);
          if (!tile) return null;
          return (
            <div
              key={`${tileId}-${handle}`}
              className={`board-edge board-edge-${handle}`}
              // Placed over the tile's cells, then pushed out into the gap by the stylesheet.
              style={{
                gridColumn: `${tile.x + 1} / span ${tile.w}`,
                gridRow: `${tile.y + 1} / span ${tile.h}`,
              }}
              aria-hidden="true"
              onPointerDown={(e) => {
                // No text is selected by a drag that starts in a gap.
                e.preventDefault();
                begin(e, { mode: "resize", tileId, handle });
              }}
            />
          );
        })}
      {ghost && (
        <div
          className={`board-ghost${ghostOk ? "" : " board-ghost-blocked"}`}
          // Placed by the stylesheet from these cells, so it can glide from spot to spot.
          style={
            {
              "--ghost-x": ghost.x,
              "--ghost-y": ghost.y,
              "--ghost-w": ghost.w,
              "--ghost-h": ghost.h,
            } as CSSProperties
          }
          aria-hidden="true"
        />
      )}
      {adding && (
        <AddMenu
          board={board}
          at={adding.at}
          problem={adding.problem}
          onPick={addHere}
          onClose={() => setAdding(null)}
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
  /** Being dragged: it follows the pointer above the other tiles. */
  lifted: boolean;
  ctx: ModuleContext;
  arranging: boolean;
  onTab(index: number): void;
  onRemove(moduleId: string): void;
  onMoveStart(e: PointerEvent): void;
  onResizeStart(e: PointerEvent, handle: ResizeHandle): void;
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
  if (props.lifted) classes.push("board-tile-lifted");
  return (
    <section
      className={classes.join(" ")}
      style={place}
      data-tile={tile.id}
      aria-label={name}
      {...(arranging
        ? {
            tabIndex: 0,
            onKeyDown: props.onKey,
            title: t("board.keysHint"),
            // A press anywhere on the tile moves it; only × and the resize handles keep their jobs.
            onPointerDown: (e: PointerEvent) => {
              if (e.target instanceof Element && e.target.closest(".board-remove, .board-grip")) {
                return;
              }
              props.onMoveStart(e);
            },
          }
        : {})}
    >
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
                  // While arranging a tab is part of the tile being moved, not a button.
                  {...(arranging ? { tabIndex: -1 } : { onClick: () => props.onTab(index) })}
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
        {chat && props.ctx.chatHead}
        {arranging && !chat && only && (
          <RemoveButton kind={only.kind} onClick={() => props.onRemove(only.id)} />
        )}
      </div>
      {active && (
        // Only the tab showing is mounted: a hidden preview or diff would load for nobody.
        <div key={active.id} className="board-tile-body">
          <ModuleBody module={active} ctx={props.ctx} />
        </div>
      )}
      {arranging && <div className="board-tile-shield" aria-hidden="true" />}
      {arranging &&
        // Every side and corner resizes (decision 198). The bottom-right corner is the one a
        // screen reader finds; Shift and the arrow keys resize from the keyboard.
        GRIPS.map((handle) =>
          handle === "se" ? (
            <button
              key={handle}
              type="button"
              className="board-grip board-grip-se"
              aria-label={t("board.resize", { name })}
              title={t("board.resize", { name })}
              onPointerDown={(e) => props.onResizeStart(e, handle)}
            />
          ) : (
            <div
              key={handle}
              className={`board-grip board-grip-${handle}`}
              aria-hidden="true"
              onPointerDown={(e) => props.onResizeStart(e, handle)}
            />
          ),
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
