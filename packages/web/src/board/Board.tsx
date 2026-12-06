import type { Board as BoardData, BoardTile } from "@codeforge/contracts";
import { BOARD_COLUMNS, BOARD_ROWS } from "@codeforge/contracts";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { readingOrder, setActive } from "./grid.ts";
import { ModuleBody, type ModuleContext, moduleTitle } from "./modules.tsx";

/** Below this width the tiles stack in one column and the board scrolls (decision 182). */
const STACK_BELOW = 900;
/** A stacked tile's height per grid row. */
const STACKED_ROW_PX = 64;

function useNarrow(element: React.RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < STACK_BELOW);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [element]);
  return narrow;
}

/**
 * The project's module board (decision 182): tiles placed on a 12 × 12 grid that fills the thread
 * page, each showing one module or several as tabs.
 */
export function Board(props: {
  board: BoardData;
  change(next: BoardData | null): void;
  ctx: ModuleContext;
  /** A tile to highlight briefly, after something brought it forward. */
  flash: string | null;
}) {
  const element = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(element);
  const tiles = narrow ? readingOrder(props.board) : props.board.tiles;
  const style = {
    "--board-columns": BOARD_COLUMNS,
    "--board-rows": BOARD_ROWS,
  } as CSSProperties;
  return (
    <div ref={element} className={`board${narrow ? " board-stacked" : ""}`} style={style}>
      {tiles.map((tile) => (
        <Tile
          key={tile.id}
          tile={tile}
          narrow={narrow}
          flash={props.flash === tile.id}
          ctx={props.ctx}
          onTab={(index) => props.change(setActive(props.board, tile.id, index))}
        />
      ))}
    </div>
  );
}

function Tile(props: {
  tile: BoardTile;
  narrow: boolean;
  flash: boolean;
  ctx: ModuleContext;
  onTab(index: number): void;
}) {
  const { tile } = props;
  const chat = tile.modules.some((m) => m.kind === "chat");
  const place: CSSProperties = props.narrow
    ? { height: Math.max(160, tile.h * STACKED_ROW_PX) }
    : { gridColumn: `${tile.x + 1} / span ${tile.w}`, gridRow: `${tile.y + 1} / span ${tile.h}` };
  const active = tile.modules[tile.active] ?? tile.modules[0];
  return (
    <section
      className={`board-tile${chat ? " board-tile-chat" : ""}${props.flash ? " board-tile-flash" : ""}`}
      style={place}
      aria-label={tile.modules.map((m) => moduleTitle(m.kind)).join(", ")}
    >
      {!chat && (
        <div className="board-tile-head">
          {tile.modules.length > 1 ? (
            <div className="board-tabs" role="tablist">
              {tile.modules.map((module, index) => (
                <button
                  key={module.id}
                  type="button"
                  role="tab"
                  aria-selected={module === active}
                  className={`board-tab${module === active ? " board-tab-active" : ""}`}
                  onClick={() => props.onTab(index)}
                >
                  {moduleTitle(module.kind)}
                </button>
              ))}
            </div>
          ) : (
            <span className="board-tile-title">{moduleTitle(tile.modules[0]?.kind ?? "")}</span>
          )}
        </div>
      )}
      {tile.modules.map((module) => (
        <div key={module.id} className="board-tile-body" hidden={module !== active}>
          <ModuleBody module={module} ctx={props.ctx} />
        </div>
      ))}
    </section>
  );
}
