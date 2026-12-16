/**
 * Spreadsheet artifacts (decision 360): CSV in, worked-out cells out. A cell that starts with `=`
 * is a formula. Formulas are parsed here and never run as script.
 */
export interface Sheet {
  name: string;
  /** Each cell as written. */
  rows: string[][];
}

type CellValue = number | string | boolean;

export interface WorkedSheet extends Sheet {
  columns: number;
  /** What each cell shows, in the shape of `rows`. */
  shown: string[][];
  /** Cells that hold a number or work out to one, drawn to the right. */
  numeric: boolean[][];
}

const SHEET_LINE = /^===\s*(.+?)\s*===\s*$/;

/** The CSV's rows: quoted cells may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  if (cell !== "" || row.length > 0) endRow();
  return joinFormulas(rows.map((r) => r.map((x) => x.trim())));
}

/**
 * A formula's own commas split it when the writer left out the quotes: `=SUM(A1,B1)` comes as two
 * cells. While a formula's brackets are open, the next cell belongs to it.
 */
function joinFormulas(rows: string[][]): string[][] {
  const open = (text: string) => {
    const bare = text.replace(/"[^"]*"/g, "");
    return bare.split("(").length > bare.split(")").length;
  };
  return rows.map((row) => {
    const out: string[] = [];
    for (const cell of row) {
      const last = out.at(-1);
      if (last?.startsWith("=") && open(last)) out[out.length - 1] = `${last},${cell}`;
      else out.push(cell);
    }
    return out;
  });
}

/** The sheets in an artifact's text: one, or one after each `=== Name ===` line. */
export function parseSheets(text: string): Sheet[] {
  const parts: { name: string; lines: string[] }[] = [{ name: "Sheet 1", lines: [] }];
  for (const line of text.split("\n")) {
    const name = line.match(SHEET_LINE)?.[1];
    if (name) parts.push({ name, lines: [] });
    else parts.at(-1)?.lines.push(line);
  }
  return parts
    .filter((part, at) => at > 0 || parts.length === 1 || part.lines.some((l) => l.trim() !== ""))
    .map((part) => {
      const rows = parseCsv(part.lines.join("\n"));
      while (rows.at(-1)?.every((c) => c === "")) rows.pop();
      return { name: part.name, rows };
    });
}

/** A column's letters: 0 is A, 26 is AA. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

const columnIndex = (letters: string) =>
  [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** A cell's text as a number where it reads as one: `1,200`, `$18,000`, `30%`, `(45)`. */
export function numberOf(text: string): number | null {
  const negative = /^\(.*\)$/.test(text);
  const bare = (negative ? text.slice(1, -1) : text).replace(/^([-+]?)[$€£¥]\s?/, "$1");
  if (!/^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?(e[-+]?\d+)?%?$/i.test(bare) || !/\d/.test(bare)) {
    return null;
  }
  const n = Number(bare.replace(/[,%]/g, "")) / (bare.endsWith("%") ? 100 : 1);
  return negative ? -n : n;
}

/** What a formula that cannot be worked out shows, as spreadsheets name it. */
class FormulaError extends Error {}
const fail = (code: string): never => {
  throw new FormulaError(code);
};

const TOKEN =
  /\s*(?:("(?:[^"]|"")*")|((?:'[^']+'|[A-Za-z_][\w.]*)!)?(\$?[A-Za-z]{1,3}\$?\d+)(?![\w(])|(\d+\.?\d*(?:e[-+]?\d+)?|\.\d+)|([A-Za-z_][\w.]*)|(<=|>=|<>|[-+*/^&=<>(),:%]))/iy;

type Token =
  | { t: "text" | "name" | "op"; v: string }
  | { t: "number"; v: number }
  | { t: "ref"; sheet: string | null; row: number; col: number };

function tokens(source: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.trimEnd().length) {
    const m = TOKEN.exec(source);
    if (!m) return fail("#ERROR!");
    const [, text, sheet, ref, number, name, op] = m;
    if (text !== undefined) out.push({ t: "text", v: text.slice(1, -1).replaceAll('""', '"') });
    else if (ref !== undefined) {
      const [, letters = "", digits = ""] = ref.match(/^\$?([A-Za-z]+)\$?(\d+)$/) ?? [];
      out.push({
        t: "ref",
        sheet: sheet ? sheet.slice(0, -1).replace(/^'|'$/g, "") : null,
        row: Number(digits) - 1,
        col: columnIndex(letters),
      });
    } else if (number !== undefined) out.push({ t: "number", v: Number(number) });
    else if (name !== undefined) out.push({ t: "name", v: name.toUpperCase() });
    else if (op !== undefined) out.push({ t: "op", v: op });
  }
  return out;
}

const asNumber = (v: CellValue): number => {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === "") return 0;
  return numberOf(v) ?? fail("#VALUE!");
};
const asText = (v: CellValue) => (typeof v === "boolean" ? String(v).toUpperCase() : show(v));
const truthy = (v: CellValue) => (typeof v === "string" ? v !== "" : Boolean(v));

/** A number as a cell shows it: no binary rounding noise, at most 10 significant decimals. */
function show(value: CellValue): string {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value;
  return String(Number(value.toPrecision(12)));
}

/** A range's cells; `single` is false, so a function knows to skip the text among them. */
type Argument = { cells: CellValue[]; single: boolean };

const numbers = (args: Argument[]) =>
  args.flatMap((a) =>
    a.single
      ? a.cells.map(asNumber)
      : a.cells.flatMap((c) => {
          const n = typeof c === "number" ? c : typeof c === "string" ? numberOf(c) : null;
          return n === null ? [] : [n];
        }),
  );
const first = (args: Argument[], at = 0): CellValue => args[at]?.cells[0] ?? fail("#N/A");
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const average = (list: number[]) => (list.length > 0 ? sum(list) / list.length : fail("#DIV/0!"));
const rounded = (args: Argument[], how: (n: number) => number) => {
  const scale = 10 ** (args.length > 1 ? asNumber(first(args, 1)) : 0);
  const n = asNumber(first(args));
  return (Math.sign(n) * how(Number((Math.abs(n) * scale).toPrecision(15)))) / scale;
};

/** Whether a cell meets a COUNTIF or SUMIF condition: a value, or `>5`, `<>done`. */
function meets(cell: CellValue, condition: CellValue): boolean {
  const [, op = "=", wanted = ""] = asText(condition).match(/^(<=|>=|<>|[<>=])?(.*)$/s) ?? [];
  const right = numberOf(wanted);
  return compare(op, typeof cell === "string" ? (numberOf(cell) ?? cell) : cell, right ?? wanted);
}

function compare(op: string, a: CellValue, b: CellValue): boolean {
  const same = typeof a === typeof b;
  const left = same && typeof a === "string" ? a.toLowerCase() : a;
  const right = same && typeof b === "string" ? b.toLowerCase() : b;
  if (op === "=") return left === right;
  if (op === "<>") return left !== right;
  if (!same) return false;
  if (op === "<") return left < right;
  if (op === ">") return left > right;
  return op === "<=" ? left <= right : left >= right;
}

const FUNCTIONS: Readonly<Record<string, (args: Argument[]) => CellValue>> = {
  SUM: (a) => sum(numbers(a)),
  AVERAGE: (a) => average(numbers(a)),
  MIN: (a) => numbers(a).reduce((x, y) => Math.min(x, y), Number.POSITIVE_INFINITY),
  MAX: (a) => numbers(a).reduce((x, y) => Math.max(x, y), Number.NEGATIVE_INFINITY),
  MEDIAN: (a) => {
    const n = numbers(a).sort((x, y) => x - y);
    return average(n.slice(Math.ceil(n.length / 2) - 1, Math.floor(n.length / 2) + 1));
  },
  PRODUCT: (a) => numbers(a).reduce((x, y) => x * y, 1),
  COUNT: (a) => numbers(a).length,
  COUNTA: (a) => a.flatMap((x) => x.cells).filter((c) => c !== "").length,
  COUNTIF: (a) => (a[0]?.cells ?? []).filter((c) => meets(c, first(a, 1))).length,
  SUMIF: (a) => {
    const from = a[2] ?? a[0];
    const cells = (a[0]?.cells ?? []).map((c, i) =>
      meets(c, first(a, 1)) ? (from?.cells[i] ?? "") : "",
    );
    return sum(numbers([{ cells, single: false }]));
  },
  ROUND: (a) => rounded(a, Math.round),
  ROUNDUP: (a) => rounded(a, Math.ceil),
  ROUNDDOWN: (a) => rounded(a, Math.floor),
  ABS: (a) => Math.abs(asNumber(first(a))),
  INT: (a) => Math.floor(asNumber(first(a))),
  SQRT: (a) => Math.sqrt(asNumber(first(a))),
  AND: (a) => a.flatMap((x) => x.cells).every(truthy),
  OR: (a) => a.flatMap((x) => x.cells).some(truthy),
  NOT: (a) => !truthy(first(a)),
  CONCAT: (a) =>
    a
      .flatMap((x) => x.cells)
      .map(asText)
      .join(""),
  LEN: (a) => asText(first(a)).length,
  UPPER: (a) => asText(first(a)).toUpperCase(),
  LOWER: (a) => asText(first(a)).toLowerCase(),
};

type Lookup = (sheet: string | null, row: number, col: number) => CellValue;
type Extent = (sheet: string | null) => { rows: number; columns: number };

/** Works one formula out, asking `cell` for the cells it names. */
function work(source: string, cell: Lookup, extent: Extent): CellValue {
  const list = tokens(source);
  let at = 0;
  // A branch IF or IFERROR does not take is still read, with its cells and functions left alone.
  let idle = 0;
  const isOp = (v: string) => {
    const next = list[at];
    return next?.t === "op" && next.v === v;
  };
  const take = (...ops: string[]) => {
    const op = ops.find(isOp);
    if (op) at++;
    return op;
  };
  const need = (op: string) => take(op) ?? fail("#ERROR!");
  const skipping = <T>(skip: boolean, read: () => T): T => {
    if (skip) idle++;
    try {
      return read();
    } finally {
      if (skip) idle--;
    }
  };

  const binary = (
    ops: string[],
    next: () => CellValue,
    run: (op: string, a: CellValue, b: CellValue) => CellValue,
  ): CellValue => {
    let left = next();
    for (let op = take(...ops); op; op = take(...ops)) {
      const right = next();
      left = idle > 0 ? 0 : run(op, left, right);
    }
    return left;
  };
  const comparison = (): CellValue => binary(["<=", ">=", "<>", "<", ">", "="], joined, compare);
  const joined = () => binary(["&"], added, (_op, a, b) => asText(a) + asText(b));
  const added = () =>
    binary(["+", "-"], multiplied, (op, a, b) =>
      op === "+" ? asNumber(a) + asNumber(b) : asNumber(a) - asNumber(b),
    );
  const multiplied = () =>
    binary(["*", "/"], power, (op, a, b) => {
      if (op === "*") return asNumber(a) * asNumber(b);
      return asNumber(b) === 0 ? fail("#DIV/0!") : asNumber(a) / asNumber(b);
    });
  const power = () => binary(["^"], signed, (_op, a, b) => asNumber(a) ** asNumber(b));
  // A sign belongs to its number before `^` does, as in other spreadsheets: -2^2 is 4.
  const signed = (): CellValue => {
    const sign = take("-", "+");
    let value = sign ? signed() : single();
    while (take("%")) value = idle > 0 ? 0 : asNumber(value) / 100;
    return sign === "-" && idle === 0 ? -asNumber(value) : value;
  };
  const single = (): CellValue => {
    const token = list[at++];
    if (!token) return fail("#ERROR!");
    if (token.t === "number" || token.t === "text") return token.v;
    if (token.t === "ref") return idle > 0 ? 0 : cell(token.sheet, token.row, token.col);
    if (token.t === "name") return named(token.v);
    if (token.v !== "(") return fail("#ERROR!");
    const value = comparison();
    need(")");
    return value;
  };
  const named = (name: string): CellValue => {
    if (!isOp("(")) return name === "TRUE" || name === "FALSE" ? name === "TRUE" : fail("#NAME?");
    need("(");
    if (name === "IF") {
      const yes = truthy(comparison());
      need(",");
      const then = skipping(!yes, comparison);
      const otherwise = take(",") ? skipping(yes, comparison) : false;
      need(")");
      return yes ? then : otherwise;
    }
    if (name === "IFERROR") {
      const start = at;
      let value: CellValue | null = null;
      try {
        value = comparison();
      } catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        at = start;
        skipping(true, comparison);
      }
      need(",");
      const fallback = skipping(value !== null, comparison);
      need(")");
      return value ?? fallback;
    }
    const args: Argument[] = [];
    if (!isOp(")")) {
      do args.push(argument());
      while (take(","));
    }
    need(")");
    if (idle > 0) return 0;
    const run = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    const value = run ? run(args) : fail("#NAME?");
    // MIN and MAX of nothing are 0, as in other spreadsheets.
    return value === Number.POSITIVE_INFINITY || value === Number.NEGATIVE_INFINITY ? 0 : value;
  };
  const argument = (): Argument => {
    const from = list[at];
    const colon = list[at + 1];
    const to = list[at + 2];
    if (from?.t !== "ref" || colon?.t !== "op" || colon.v !== ":" || to?.t !== "ref") {
      return { cells: [comparison()], single: true };
    }
    at += 3;
    if (idle > 0) return { cells: [], single: false };
    // Never past what the sheet holds, so `A1:A999999` costs what its cells do.
    const size = extent(from.sheet);
    const cells: CellValue[] = [];
    const last = {
      row: Math.min(Math.max(from.row, to.row), size.rows - 1),
      col: Math.min(Math.max(from.col, to.col), size.columns - 1),
    };
    for (let row = Math.min(from.row, to.row); row <= last.row; row++) {
      for (let col = Math.min(from.col, to.col); col <= last.col; col++) {
        cells.push(cell(from.sheet, row, col));
      }
    }
    return { cells, single: false };
  };

  const value = comparison();
  if (at < list.length) return fail("#ERROR!");
  return typeof value === "number" && !Number.isFinite(value) ? fail("#NUM!") : value;
}

/** Every sheet with its formulas worked out. */
export function workSheets(sheets: readonly Sheet[]): WorkedSheet[] {
  const widths = sheets.map((s) => s.rows.reduce((n, r) => Math.max(n, r.length), 0));
  const done = new Map<string, CellValue | FormulaError>();
  const busy = new Set<string>();
  const indexOf = (name: string | null, here: number) => {
    if (name === null) return here;
    const found = sheets.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    return found >= 0 ? found : fail("#REF!");
  };
  const valueAt = (sheet: number, row: number, col: number): CellValue => {
    const raw = sheets[sheet]?.rows[row]?.[col] ?? "";
    if (!raw.startsWith("=")) return numberOf(raw) ?? raw;
    const key = `${sheet}:${row}:${col}`;
    const known = done.get(key);
    if (known instanceof FormulaError) throw known;
    if (known !== undefined) return known;
    if (busy.has(key)) return fail("#CYCLE!");
    busy.add(key);
    try {
      const value = work(
        raw.slice(1),
        (name, r, c) => valueAt(indexOf(name, sheet), r, c),
        (name) => {
          const at = indexOf(name, sheet);
          return { rows: sheets[at]?.rows.length ?? 0, columns: widths[at] ?? 0 };
        },
      );
      done.set(key, value);
      return value;
    } catch (error) {
      // Anything else is a chain of formulas too long to follow.
      const problem = error instanceof FormulaError ? error : new FormulaError("#ERROR!");
      done.set(key, problem);
      throw problem;
    } finally {
      busy.delete(key);
    }
  };
  return sheets.map((sheet, at) => {
    const numeric: boolean[][] = [];
    const shown = sheet.rows.map((row, r) => {
      const right: boolean[] = [];
      numeric.push(right);
      return row.map((raw, c) => {
        if (!raw.startsWith("=")) {
          right.push(numberOf(raw) !== null);
          return raw;
        }
        try {
          const value = valueAt(at, r, c);
          right.push(typeof value === "number");
          return show(value);
        } catch (error) {
          right.push(false);
          return error instanceof FormulaError ? error.message : "#ERROR!";
        }
      });
    });
    return { ...sheet, columns: widths[at] ?? 0, shown, numeric };
  });
}

/** One sheet's rows as CSV again, formulas and all, for a download or the clipboard. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const cell = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  return `${rows.map((row) => row.map(cell).join(",")).join("\n")}\n`;
}
