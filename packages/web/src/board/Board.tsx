import type { Board as BoardData, BoardTile } from "@codeforge/contracts";
import { BOARD_COLUMNS, BOARD_ROWS, type BoardKind } from "@codeforge/contracts";
import { GripVertical, X } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  lazy,
  type PointerEvent,
  type MouseEvent as ReactMouseEvent,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "~/components/ui/button.tsx";
import { tabTriggerVariants } from "~/components/ui/tabs.tsx";
import { cn } from "~/lib/utils.ts";
import { useAction } from "../commands/registry.ts";
import { t } from "../i18n/t.ts";
import { themeEvent } from "../theme/events.ts";
import { columnDrop } from "./column.ts";
import { specOf } from "./customModules.ts";
import { asDrawn, foldable, foldBoard, useFolds } from "./folds.ts";
import {
  combine,
  dropModule,
  fits,
  gapHandles,
  insertTile,
  type ModuleDrop,
  moveTile,
  newId,
  type ResizeHandle,
  readingOrder,
  removeModule,
  type SnapZone,
  savedSeam,
  setActive,
  slideTarget,
  slideTile,
  snapTile,
  swapTarget,
  swapTiles,
  withRoom,
} from "./grid.ts";
import { ModuleBody, type ModuleContext, ModuleHead, ModuleIcon, moduleTitle } from "./modules.tsx";
import { tileNode, useGlide } from "./motion.ts";
import {
  BOARD_GAP_PX,
  cellAt,
  DRAG_SLOP_PX,
  gridLines,
  type StartAdding,
  seamAt,
  sideAt,
  zoneAt,
} from "./pointer.ts";
import { resizer } from "./resize.ts";
import { type Side, showBoard } from "./sides.ts";
import { TILE_HEAD, TILE_TITLE } from "./tile.ts";

// Shown on a double-click, from the Usage chunk so it adds no file (decision 354).
const AddMenu = lazy(() =>
  import("../components/UsageDialog.tsx").then((m) => ({ default: m.AddMenu })),
);

/** Below this board width the tiles stack in one column and the board scrolls (decisions 182, 186). */
const STACK_BELOW = 640;
/** A stacked tile's height per grid row. */
const STACKED_ROW_PX = 64;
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
  | { mode: "resize"; tileId: string; handle: ResizeHandle }
  /** A module dragged in from the Add bar (decision 228), and the ids it would have. */
  | { mode: "add"; kind: BoardKind; ids: { tile: string; module: string } };

/** Where the preview is drawn: in columns across, and in px down, since folded rows are lower. */
interface Ghost {
  x: number;
  w: number;
  top: number;
  height: number;
}

interface DragState {
  drag: Drag;
  start: { x: number; y: number };
  moved: boolean;
  ghost: Ghost | null;
  /** The tile whose header the pointer is over: dropping there makes tabs. */
  into: string | null;
  /** The zone the press began in: it does not snap until the pointer has left it once. */
  home: SnapZone | null;
  /** The board if let go here; null when the rules refuse it. */
  next: BoardData | null;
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

/** The tile over a cell. */
const tileAt = (board: BoardData, { x, y }: { x: number; y: number }) =>
  board.tiles.find((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h);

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
 * tile cannot be moved, but the gaps around it resize it (decision 218). Folded tiles stay folded
 * in both (decision 351): drags go by what is drawn, and every edit is made to the saved board.
 */
export function Board(props: {
  board: BoardData;
  change(next: BoardData | null): void;
  ctx: ModuleContext;
  /** A tile to highlight briefly, after something brought it forward. */
  flash: string | null;
  arranging: boolean;
  /** The sides this device hides (decision 194); arrange mode shows every side. */
  hidden: Readonly<Record<Side, boolean>>;
  /** This device may change the board: a double-click on empty space adds a module there. */
  editable: boolean;
  /** Holds the function that starts dragging a module in from the Add bar, while arranging. */
  adder: { current: StartAdding | null };
  onNarrow(narrow: boolean): void;
}) {
  const { board: saved, change } = props;
  const element = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(element, props.onNarrow);
  const arranging = props.arranging && !narrow;
  const [drag, setDrag] = useState<DragState | null>(null);
  const [said, setSaid] = useState("");
  // A double-click on the board itself, not on a tile, is on empty space (decision 189). The
  // palette's "Add a module" covers keyboard use.
  const canAdd = props.editable && !narrow;
  /** The rows drawn at a title bar's height. */
  const bars = useRef<readonly boolean[]>([]);
  useEffect(() => {
    const board = element.current;
    if (!board || !canAdd) return;
    const onDoubleClick = (e: MouseEvent) => {
      if (e.target !== board) return;
      const box = board.getBoundingClientRect();
      const cell = cellAt({ x: e.clientX, y: e.clientY }, box, bars.current);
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
  // A folded tile is its title bar, and its neighbours have its rows (decision 244). Stacked,
  // the tiles below simply move up.
  const folded = useFolds((s) => s.folded);
  const toggleFold = useFolds((s) => s.toggle);
  const isFolded = (tile: BoardTile) => foldable(tile) && folded.includes(tile.id);
  // A tile saved as low as a bar gets the rows it needs where it is open (decision 354). Edits
  // start from that board, at the sizes drawn; nothing is saved until there is one.
  const board = useMemo(
    () => (narrow ? saved : asDrawn(withRoom(saved, folded), folded)),
    [narrow, saved, folded],
  );
  const { left, bottom, right } = props.hidden;
  const draw = useMemo(() => {
    const sided = (b: BoardData) => (arranging ? b : showBoard(b, { left, bottom, right }));
    return (b: BoardData) => (narrow ? { board: sided(b), rows: [] } : foldBoard(sided(b), folded));
  }, [arranging, narrow, left, bottom, right, folded]);
  // A resize shows as it goes (decision 354).
  const sized = drag?.drag.mode === "resize" ? drag.next : null;
  const drawn = useMemo(() => draw(sized ?? board), [draw, sized, board]);
  const shown = drawn.board;
  bars.current = drawn.rows;
  const rowSizes = drawn.rows.some(Boolean)
    ? drawn.rows.map((bar) => (bar ? "var(--board-bar)" : "minmax(0, 1fr)")).join(" ")
    : null;
  const tiles = narrow ? readingOrder(shown) : shown.tiles;
  // Outside Edit layout the gaps around a tile resize it (decision 218), also with a side hidden
  // or a tile folded (decision 351).
  const sizing = props.editable && !narrow && !arranging;
  const sizer = useMemo(() => resizer(board, draw, folded), [board, draw, folded]);
  const gaps = useMemo(
    () => (sizing ? gapHandles(shown.tiles, sizer.moves) : []),
    [sizing, shown, sizer],
  );
  // Tiles glide when what is drawn changes, and when a drag ends (decision 196).
  const places = tiles.map((tile) => `${tile.id}:${tile.x},${tile.y},${tile.w},${tile.h}`);
  /** How far the dragged tile is drawn from its place. */
  const lift = useRef({ dx: 0, dy: 0 });
  const dropped = useGlide(element, `${drag === null}|${rowSizes}|${places.join("|")}`, !narrow);

  /** Applies an edit, or says there is no room when the rules refuse it. */
  const apply = (next: BoardData | null, then?: (b: BoardData) => string) => {
    if (!next) {
      setSaid(t("board.noRoom"));
      return;
    }
    change(asDrawn(next, folded));
    if (then) setSaid(then(next));
  };

  const cell = (e: PointerEvent) => {
    const rect = element.current?.getBoundingClientRect();
    return rect ? cellAt({ x: e.clientX, y: e.clientY }, rect, drawn.rows) : { x: 0, y: 0 };
  };
  const zone = (e: PointerEvent) => {
    const rect = element.current?.getBoundingClientRect();
    return rect ? zoneAt({ x: e.clientX, y: e.clientY }, rect) : null;
  };
  const seam = (e: PointerEvent) => {
    const rect = element.current?.getBoundingClientRect();
    const at = rect && seamAt({ x: e.clientX, y: e.clientY }, rect, drawn.rows);
    return at ? savedSeam(board, shown, at) : null;
  };
  /** The preview over these cells, with the rows as `rows` draws them. */
  const ghostAt = (cells: Rect, rows: readonly boolean[]): Ghost => {
    const lines = gridLines(element.current?.clientHeight ?? 0, BOARD_ROWS, rows);
    const top = lines[cells.y] ?? 0;
    const end = lines[cells.y + cells.h] ?? top;
    return {
      x: cells.x,
      w: cells.w,
      top: top + BOARD_GAP_PX / 2,
      height: end - top - BOARD_GAP_PX,
    };
  };
  /** The preview of a tile on the board an edit would make. */
  const landing = (next: BoardData, tileId: string): Ghost | null => {
    const result = draw(next);
    const tile = result.board.tiles.find((x) => x.id === tileId);
    return tile ? ghostAt(tile, result.rows) : null;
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
      home: next.mode === "move" ? zone(e) : null,
      next: null,
    });
  };

  /** Where the pointer is, for the label that follows it while a module is dragged in. */
  const pointer = useRef({ x: 0, y: 0 });
  const label = useRef<HTMLDivElement | null>(null);
  const placeLabel = () => {
    if (!label.current) return;
    label.current.style.left = `${pointer.current.x}px`;
    label.current.style.top = `${pointer.current.y}px`;
  };
  // The Add bar hands a module over once the press on it has become a drag: from then on the
  // board holds the pointer, as it does for a tile.
  const startAdding: StartAdding = (kind, from) => {
    element.current?.setPointerCapture(from.pointerId);
    pointer.current = { x: from.clientX, y: from.clientY };
    setDrag({
      drag: { mode: "add", kind, ids: { tile: newId("t"), module: newId("m") } },
      start: pointer.current,
      moved: true,
      ghost: null,
      into: null,
      home: null,
      next: null,
    });
  };
  const { adder } = props;
  useEffect(() => {
    adder.current = arranging ? startAdding : null;
    return () => {
      adder.current = null;
    };
  });

  /**
   * A module for a cell with nothing drawn over it. A folded tile may still have that cell on the
   * saved board: then the module takes half of it.
   */
  const emptyDrop = (at: { x: number; y: number }): ModuleDrop => {
    const under = tileAt(board, at);
    return under ? { how: "split", tileId: under.id, side: "bottom" } : { how: "place", cell: at };
  };

  /**
   * Where a module dragged in would be dropped: an edge of the board docks it, a border between
   * tiles puts it in between them when they can make room, a tile's header makes it a tab, a
   * tile's body splits the tile on the side the pointer is nearest, and free cells take it as it
   * is. Null off the board, where letting go adds nothing.
   */
  const dropAt = (e: PointerEvent, { kind, ids }: Drag & { mode: "add" }): ModuleDrop | null => {
    const root = element.current;
    if (!root) return null;
    const box = root.getBoundingClientRect();
    const point = { x: e.clientX, y: e.clientY };
    if (point.x < box.left || point.x > box.right) return null;
    if (point.y < box.top || point.y > box.bottom) return null;
    const edge = zoneAt(point, box);
    if (edge) return { how: "dock", zone: edge };
    const border = seam(e);
    const between: ModuleDrop | null = border && { how: "insert", seam: border };
    if (between && dropModule(board, kind, between, ids)) return between;
    const head = headUnder(e, null);
    if (head) return { how: "join", tileId: head };
    const at = cell(e);
    const under = tileAt(shown, at);
    if (!under) return emptyDrop(at);
    const node = tileNode(root, under.id);
    const side = node ? sideAt(point, node.getBoundingClientRect()) : "right";
    return { how: "split", tileId: under.id, side };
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
    let ghost: Ghost | null = null;
    let into: string | null = null;
    let home = drag.home;
    let next: BoardData | null = null;
    if (d.mode === "add") {
      pointer.current = { x: e.clientX, y: e.clientY };
      placeLabel();
      const drop = dropAt(e, d);
      if (drop) {
        next = dropModule(board, d.kind, drop, d.ids);
        // The ghost is the tile the drop would make, or the tile it joins.
        const landed = next?.tiles.find((x) => x.modules.some((m) => m.id === d.ids.module));
        const host = "tileId" in drop ? shown.tiles.find((x) => x.id === drop.tileId) : undefined;
        const min = specOf(d.kind)?.min ?? { w: 1, h: 1 };
        // Refused: the tile it was aimed at, or its smallest size at the pointer, drawn blocked.
        const refused = host ?? {
          x: Math.min(at.x, BOARD_COLUMNS - min.w),
          y: Math.min(at.y, BOARD_ROWS - min.h),
          ...min,
        };
        ghost = (next && landed && landing(next, landed.id)) ?? ghostAt(refused, drawn.rows);
        into = drop.how === "join" ? drop.tileId : null;
      }
    } else if (d.mode === "move") {
      const tile = shown.tiles.find((x) => x.id === d.tileId);
      const kept = board.tiles.find((x) => x.id === d.tileId);
      if (!tile || !kept) return;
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
      const over = {
        x: Math.max(0, Math.min(BOARD_COLUMNS - tile.w, at.x - d.offset.x)),
        y: Math.max(0, Math.min(BOARD_ROWS - tile.h, at.y - d.offset.y)),
        w: tile.w,
        h: tile.h,
      };
      // At an edge of the board the tile docks there: a side at full height, a corner at half,
      // the top or bottom at full width.
      const edge = zone(e);
      if (edge !== home) home = null;
      const border = seam(e);
      const joins = () =>
        tile.modules.some((m) => m.kind === "chat") ? null : headUnder(e, tile.id);
      // In its own column it goes over or under the tile the pointer is on (decision 354), and
      // joins one only from the middle of its header, off the borders.
      const column =
        root && border?.axis !== "columns"
          ? columnDrop(
              board,
              drawn,
              tile.id,
              { x: e.clientX, y: e.clientY },
              root.getBoundingClientRect(),
            )
          : null;
      if (column) {
        into = column.between ? null : joins();
        const joined = into ? combine(board, tile.id, into) : null;
        if (!joined) into = null;
        next = joined ?? column.board;
      } else if (edge && edge !== home) {
        next = snapTile(board, tile.id, edge);
      } else {
        // On a border between two tiles, it goes in between them and they make room.
        next = border && insertTile(board, tile.id, border);
        if (!next) into = joins();
        if (into) {
          next = combine(board, tile.id, into);
        } else if (!next) {
          // The same way over on the saved board, where a folded tile may be in another row.
          const along = { x: kept.x + over.x - tile.x, y: kept.y + over.y - tile.y };
          if (fits(shown, over, tile.id)) {
            next = moveTile(board, tile.id, over) ?? moveTile(board, tile.id, along);
          }
          // Dropped on one other tile, the two trade places; covering several, it crosses them
          // instead and they shift into the space it left.
          const swap = next ? null : swapTarget(board, tile.id, over, shown);
          if (swap) next = swapTiles(board, tile.id, swap);
          const slide = next ? null : slideTarget(board, tile.id, along);
          if (slide) next = slideTile(board, tile.id, slide);
        }
      }
      ghost = (next && !into && landing(next, tile.id)) || ghostAt(over, drawn.rows);
    } else {
      const box = element.current?.getBoundingClientRect();
      if (!box) return;
      // The side or corner held follows the pointer as far as the neighbours can make room.
      const to = { x: e.clientX - box.left, y: e.clientY - box.top };
      next = sizer.resize(d.tileId, d.handle, to, box);
    }
    const state = { ...drag, moved: true, ghost, into, home, next };
    if (JSON.stringify(state) !== JSON.stringify(drag)) setDrag(state);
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
    const { ghost, into, next } = drag;
    const d = drag.drag;
    // The tile goes back under the grid's control, and glides from where it was let go.
    if (d.mode === "move") {
      const node = tileNode(element.current, d.tileId);
      if (node?.style.transform) {
        node.style.transform = "";
        dropped.current = { id: d.tileId, ...lift.current };
      }
    }
    // Nothing to place: a press that never became a drag, or one let go off the board. A module
    // whose drag was taken away is not added either.
    if (!drag.moved || next === board || (!ghost && d.mode !== "resize")) return;
    if (d.mode === "add" && e.type === "pointercancel") return;
    const id = d.mode === "add" ? d.ids.tile : d.tileId;
    apply(next, (b) => (into ? t("board.joined") : placed(b, id)));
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
    if (e.shiftKey) {
      // The right or bottom edge, one line over.
      const box = element.current?.getBoundingClientRect();
      const seen = shown.tiles.find((x) => x.id === tile.id);
      if (!box || !seen) return;
      const pitch = (size: number, cells: number) => (size - BOARD_GAP_PX) / cells;
      const lines = gridLines(box.height, BOARD_ROWS, drawn.rows);
      const to = {
        x:
          (gridLines(box.width, BOARD_COLUMNS)[seen.x + seen.w] ?? 0) +
          dx * pitch(box.width, BOARD_COLUMNS),
        y: (lines[seen.y + seen.h] ?? 0) + dy * pitch(box.height, BOARD_ROWS),
      };
      const next = sizer.resize(tile.id, dx === 0 ? "s" : "e", to, box);
      apply(next === board ? null : next, (b) => placed(b, tile.id));
      return;
    }
    const to = { x: tile.x + dx, y: tile.y + dy };
    // With no free cell that way, the tile crosses its neighbours to the nearest spot it can take.
    const across = () => {
      const target = slideTarget(board, tile.id, to);
      return target && slideTile(board, tile.id, target);
    };
    apply(moveTile(board, tile.id, to) ?? across(), (b) => placed(b, tile.id));
  };

  const ghost = drag?.moved ? drag.ghost : null;
  const ghostOk = drag?.next !== null;
  // The board holds the pointer while dragging, so it shows the cursor: the handle's while
  // resizing, a closed hand while moving.
  let dragging = "";
  if (drag?.moved) {
    dragging = drag.drag.mode === "resize" ? `board-sizing-${drag.drag.handle}` : "board-dragging";
  }
  const style = {
    "--board-columns": BOARD_COLUMNS,
    "--board-rows": BOARD_ROWS,
    ...(rowSizes ? { gridTemplateRows: rowSizes } : {}),
  } as CSSProperties;
  const addHere = (kind: BoardKind) => {
    if (!adding) return;
    const tile = newId("t");
    const next = dropModule(board, kind, emptyDrop(adding.cell), { tile, module: newId("m") });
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
      data-slot="board"
      className={cn(
        "board relative grid min-h-0 min-w-0 flex-1 grid-cols-[repeat(var(--board-columns),minmax(0,1fr))] grid-rows-[repeat(var(--board-rows),minmax(0,1fr))] gap-1.5 p-1.5",
        narrow && "flex flex-col overflow-y-auto",
        arranging && "board-arranging",
        dragging,
      )}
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
          folded={isFolded(tile)}
          onFold={arranging || !foldable(tile) ? null : () => toggleFold(tile.id)}
          onTab={(index) => change(setActive(saved, tile.id, index))}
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
          onKey={(e) => onKey(e, board.tiles.find((x) => x.id === tile.id) ?? tile)}
        />
      ))}
      {sizing &&
        gaps.map(({ tileId, handle }) => {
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
          // Not placed by the grid, so it can glide from spot to spot.
          style={
            {
              "--ghost-x": ghost.x,
              "--ghost-w": ghost.w,
              top: ghost.top,
              height: ghost.height,
            } as CSSProperties
          }
          aria-hidden="true"
        />
      )}
      {drag?.drag.mode === "add" && (
        // The module being dragged in, beside the pointer wherever it goes.
        <div
          ref={(node) => {
            label.current = node;
            placeLabel();
          }}
          className="fixed z-30 mt-3 mr-0 mb-0 ml-3 py-1 px-[9px] border border-primary rounded-[6px] bg-card text-foreground text-[12.5px] font-medium whitespace-nowrap pointer-events-none [box-shadow:0_8px_22px_rgb(0_0_0_/_30%)] inline-flex items-center gap-1.5"
          aria-hidden="true"
        >
          <ModuleIcon kind={drag.drag.kind} size={13} />
          {moduleTitle(drag.drag.kind)}
        </div>
      )}
      {adding && (
        <Suspense fallback={null}>
          <AddMenu
            board={board}
            at={adding.at}
            problem={adding.problem}
            onPick={addHere}
            onClose={() => setAdding(null)}
          />
        </Suspense>
      )}
      <div className="sr-only" aria-live="polite">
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
  /** Drawn as its title bar alone (decision 244). */
  folded: boolean;
  /** Folds the tile or opens it again; null where it cannot fold. */
  onFold: (() => void) | null;
  onTab(index: number): void;
  onRemove(moduleId: string): void;
  onMoveStart(e: PointerEvent): void;
  onResizeStart(e: PointerEvent, handle: ResizeHandle): void;
  onKey(e: KeyboardEvent): void;
}) {
  const { tile, arranging } = props;
  const chat = tile.modules.some((m) => m.kind === "chat");
  let place: CSSProperties = {
    gridColumn: `${tile.x + 1} / span ${tile.w}`,
    gridRow: `${tile.y + 1} / span ${tile.h}`,
  };
  // Stacked, a folded tile is as tall as its title bar.
  if (props.narrow) place = props.folded ? {} : { height: Math.max(160, tile.h * STACKED_ROW_PX) };
  const active = tile.modules[tile.active] ?? tile.modules[0];
  const only = tile.modules.length === 1 ? tile.modules[0] : undefined;
  const name = nameOf(tile);
  const section = useRef<HTMLElement>(null);
  const { folded } = props;
  const fold = props.onFold;
  const onFold =
    fold &&
    (() => {
      fold();
      // Themes may animate it (decision 376).
      themeEvent(folded ? "unfold" : "fold", section.current);
    });
  // The palette folds a tile too: a double-click has no keyboard.
  useAction(`board.fold.${tile.id}`, () => onFold?.(), {
    enabled: onFold !== null,
    label: props.folded ? t("action.expandModule", { name }) : t("action.collapseModule", { name }),
  });
  return (
    <section
      ref={section}
      data-cf="tile"
      data-folded={props.folded ? "" : undefined}
      className={cn(
        // Each tile is a card of its own, with a hairline around it; a glide to a new place and
        // size is drawn from its corner (decision 196).
        "board-tile relative flex min-h-0 min-w-0 origin-top-left flex-col overflow-hidden rounded-sm bg-card [box-shadow:0_0_0_1px_var(--card-border)] [transition:box-shadow_0.2s]",
        props.narrow && "flex-none",
        (props.flash || props.target) && "[box-shadow:0_0_0_2px_var(--accent)]",
        // The tile being dragged follows the pointer above the rest.
        props.lifted &&
          "pointer-events-none z-5 opacity-90 [box-shadow:0_14px_34px_rgb(0_0_0/35%)]",
      )}
      style={place}
      data-tile={tile.id}
      // The kind of module it shows, for themes (decision 375): chat, todo, custom:<id>...
      data-module={active?.kind}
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
      <div
        data-cf="tile-head"
        className={cn(
          TILE_HEAD,
          // Folded to its title bar (decision 244), which fills the tile.
          props.folded && "flex-1 border-b-0",
        )}
        data-tile-head={tile.id}
        // A double-click on the title bar folds the tile or opens it (decision 244): on the
        // title or a tab, not on the bar's other buttons.
        {...(onFold
          ? {
              onDoubleClick: (e: ReactMouseEvent) => {
                if (e.target instanceof Element && e.target.closest("button:not(.board-tab)")) {
                  return;
                }
                onFold();
              },
            }
          : {})}
      >
        {arranging && (
          <button
            type="button"
            className="inline-flex items-center bg-transparent border-0 cursor-grab text-muted-foreground text-[14px] py-0 px-1 [touch-action:none]"
            aria-label={t("board.handle", { name })}
            title={t("board.handle", { name })}
            onPointerDown={props.onMoveStart}
          >
            <GripVertical size={14} aria-hidden="true" />
          </button>
        )}
        {only ? (
          <span data-cf="tile-title" className={TILE_TITLE}>
            <ModuleIcon kind={only.kind} />
            {moduleTitle(only.kind)}
          </span>
        ) : (
          <div className="flex gap-0.5 overflow-x-auto [scrollbar-width:none]" role="tablist">
            {tile.modules.map((module, index) => (
              <span key={module.id} className="inline-flex items-center">
                <button
                  type="button"
                  role="tab"
                  data-cf="tab"
                  aria-selected={module === active}
                  className={cn("board-tab", tabTriggerVariants({ active: module === active }))}
                  // While arranging a tab is part of the tile being moved, not a button.
                  {...(arranging ? { tabIndex: -1 } : { onClick: () => props.onTab(index) })}
                >
                  <ModuleIcon kind={module.kind} size={13} />
                  {moduleTitle(module.kind)}
                </button>
                {arranging && (
                  <RemoveButton
                    kind={module.kind}
                    className="ml-0"
                    onClick={() => props.onRemove(module.id)}
                  />
                )}
              </span>
            ))}
          </div>
        )}
        {!arranging && !props.folded && active && <ModuleHead kind={active.kind} ctx={props.ctx} />}
        {chat && props.ctx.chatHead}
        {arranging && !chat && only && (
          <RemoveButton kind={only.kind} onClick={() => props.onRemove(only.id)} />
        )}
      </div>
      {active && !props.folded && (
        // Only the tab showing is mounted: a hidden preview or diff would load for nobody.
        <div
          key={active.id}
          className="flex min-h-0 flex-1 flex-col overflow-auto *:min-h-0 *:flex-1 [&>[data-pad]]:flex-none [&>p]:flex-none"
        >
          <ModuleBody module={active} ctx={props.ctx} />
        </div>
      )}
      {arranging && (
        <div
          className="absolute inset-[34px_0_0_0] z-1 bg-[color-mix(in_srgb,var(--card)_35%,transparent)]"
          aria-hidden="true"
        />
      )}
      {arranging &&
        // Every side and corner resizes (decision 198). The bottom-right corner is the one a
        // screen reader finds; Shift and the arrow keys resize from the keyboard.
        GRIPS.map((handle) =>
          handle === "se" ? (
            <button
              key={handle}
              type="button"
              className="board-grip [background:linear-gradient(135deg,transparent_50%,var(--accent)_50%)] w-3 h-3 bottom-0 right-0 cursor-nwse-resize [border-bottom-right-radius:var(--radius-small)]"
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

function RemoveButton(props: { kind: string; className?: string; onClick(): void }) {
  const label = t("board.remove", { name: moduleTitle(props.kind) });
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={cn("board-remove ml-auto", props.className)}
      aria-label={label}
      title={label}
      onClick={props.onClick}
    >
      <X size={14} aria-hidden="true" />
    </Button>
  );
}
