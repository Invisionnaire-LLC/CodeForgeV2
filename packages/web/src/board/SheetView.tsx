import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { tabTriggerVariants } from "~/components/ui/tabs.tsx";
import { cn } from "~/lib/utils.ts";
import { t } from "../i18n/t.ts";
import { columnName, parseSheets, workSheets } from "./sheet.ts";

const ROW_PX = 28;
const HEAD_PX = 48;
/** Rows drawn past each edge of the view, so a scroll does not show a gap. */
const SPARE = 12;
/** The empty cells around what the sheet holds. */
const LEAST = { rows: 40, columns: 10 } as const;

const widthOf = (letters: number) => Math.min(340, Math.max(88, letters * 7.4 + 20));

/** A spreadsheet artifact: its sheets with their formulas worked out, to read (decision 360). */
export function SheetView(props: { text: string; title: string }) {
  const sheets = useMemo(() => workSheets(parseSheets(props.text)), [props.text]);
  const [index, setIndex] = useState(0);
  const [cell, setCell] = useState({ row: 0, col: 0 });
  const [view, setView] = useState({ top: 0, height: 900 });
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = sheets[index] ?? sheets[0];
  // A new version may have fewer sheets.
  const shownIndex = sheet ? sheets.indexOf(sheet) : 0;

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setView({ top: element.scrollTop, height: element.clientHeight });
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      watch.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, []);

  const widths = useMemo(() => {
    const letters: number[] = Array(Math.max(LEAST.columns, sheet?.columns ?? 0)).fill(0);
    for (const row of sheet?.shown.slice(0, 500) ?? []) {
      row.forEach((text, col) => {
        letters[col] = Math.max(letters[col] ?? 0, text.length);
      });
    }
    return letters.map(widthOf);
  }, [sheet]);

  if (!sheet) return null;
  const rows = Math.max(LEAST.rows, sheet.rows.length + 5);
  const from = Math.max(0, Math.floor(view.top / ROW_PX) - SPARE);
  const to = Math.min(rows, Math.ceil((view.top + view.height) / ROW_PX) + SPARE);

  const go = (row: number, col: number) => {
    const next = {
      row: Math.min(rows - 1, Math.max(0, row)),
      col: Math.min(widths.length - 1, Math.max(0, col)),
    };
    setCell(next);
    const element = scroller.current;
    if (!element) return;
    // The cell stays in view, clear of the column letters and row numbers.
    const top = next.row * ROW_PX;
    const left = widths.slice(0, next.col).reduce((a, b) => a + b, 0);
    const right = left + (widths[next.col] ?? 0);
    if (top < element.scrollTop) element.scrollTop = top;
    const bottom = top + 2 * ROW_PX - element.clientHeight;
    if (bottom > element.scrollTop) element.scrollTop = bottom;
    if (left < element.scrollLeft) element.scrollLeft = left;
    const edge = right + HEAD_PX - element.clientWidth;
    if (edge > element.scrollLeft) element.scrollLeft = edge;
  };
  const onKey = (e: KeyboardEvent) => {
    const page = Math.max(1, Math.floor(view.height / ROW_PX) - 2);
    const moves: Record<string, [number, number]> = {
      ArrowUp: [cell.row - 1, cell.col],
      ArrowDown: [cell.row + 1, cell.col],
      ArrowLeft: [cell.row, cell.col - 1],
      ArrowRight: [cell.row, cell.col + 1],
      PageUp: [cell.row - page, cell.col],
      PageDown: [cell.row + page, cell.col],
      Home: [cell.row, 0],
      End: [cell.row, sheet.columns - 1],
    };
    const move = moves[e.key];
    if (!move || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    go(...move);
  };
  const head = "border-r border-b border-border bg-secondary font-normal text-muted-foreground";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-9 flex-none items-center gap-3 border-b border-border px-3 text-[13px]">
        <span className="w-12 flex-none text-muted-foreground">
          {columnName(cell.col)}
          {cell.row + 1}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" aria-live="polite">
          {sheet.rows[cell.row]?.[cell.col] ?? ""}
        </span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: the scrolling box around the table is the one that takes focus */}
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-auto outline-none"
        role="grid"
        aria-label={props.title}
        aria-readonly="true"
        aria-rowcount={rows}
        aria-colcount={widths.length}
        tabIndex={0}
        onKeyDown={onKey}
      >
        <table
          className="table-fixed border-separate border-spacing-0 text-[13px]"
          style={{ width: HEAD_PX + widths.reduce((a, b) => a + b, 0) }}
        >
          <colgroup>
            <col style={{ width: HEAD_PX }} />
            {widths.map((width, col) => (
              <col key={columnName(col)} style={{ width }} />
            ))}
          </colgroup>
          <thead>
            <tr style={{ height: ROW_PX }}>
              <th className={cn(head, "sticky top-0 left-0 z-3")} />
              {widths.map((_, col) => (
                <th
                  key={columnName(col)}
                  scope="col"
                  className={cn(head, "sticky top-0 z-2", col === cell.col && "text-foreground")}
                >
                  {columnName(col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {from > 0 && <tr style={{ height: from * ROW_PX }} />}
            {Array.from({ length: to - from }, (_, i) => from + i).map((row) => (
              <tr key={row} style={{ height: ROW_PX }} aria-rowindex={row + 1}>
                <th
                  scope="row"
                  className={cn(head, "sticky left-0 z-1", row === cell.row && "text-foreground")}
                >
                  {row + 1}
                </th>
                {widths.map((_, col) => {
                  const here = row === cell.row && col === cell.col;
                  const text = sheet.shown[row]?.[col] ?? "";
                  return (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: the grid takes the arrow keys
                    <td
                      key={columnName(col)}
                      className={cn(
                        "max-w-0 cursor-cell truncate border-r border-b border-border px-2",
                        sheet.numeric[row]?.[col] && "text-right tabular-nums",
                        here && "[box-shadow:inset_0_0_0_2px_var(--accent)]",
                      )}
                      title={text.length > 40 ? text : undefined}
                      onClick={() => setCell({ row, col })}
                    >
                      {text}
                    </td>
                  );
                })}
              </tr>
            ))}
            {to < rows && <tr style={{ height: (rows - to) * ROW_PX }} />}
          </tbody>
        </table>
      </div>
      {sheets.length > 1 && (
        <div
          className="flex flex-none gap-1 overflow-x-auto border-t border-border px-2 py-1"
          role="tablist"
          aria-label={t("artifact.sheets")}
        >
          {sheets.map((one, at) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: two sheets may share a name
              key={at}
              type="button"
              role="tab"
              aria-selected={at === shownIndex}
              className={cn("flex-none", tabTriggerVariants({ active: at === shownIndex }))}
              onClick={() => {
                setIndex(at);
                setCell({ row: 0, col: 0 });
                scroller.current?.scrollTo(0, 0);
              }}
            >
              {one.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
