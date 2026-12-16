import { describe, expect, it } from "vitest";
import { columnName, numberOf, parseCsv, parseSheets, toCsv, workSheets } from "./sheet.ts";

const shown = (text: string) => workSheets(parseSheets(text)).map((s) => s.shown);
/** What one formula shows in a sheet whose first rows are `data`. */
const formula = (source: string, data = "1,2,3\n4,5,6\nred,,blue") =>
  shown(`${data}\n"${source.replaceAll('"', '""')}"`)[0]?.at(-1)?.[0];

describe("spreadsheet artifacts (decision 360)", () => {
  it("reads CSV: quotes, line breaks in a cell, doubled quotes, CRLF", () => {
    expect(parseCsv('a,"b, c"\r\n"say ""hi""","two\nlines"\n')).toEqual([
      ["a", "b, c"],
      ['say "hi"', "two\nlines"],
    ]);
    const rows = [["a,b", 'q"q'], ["=SUM(A1,B1)"]];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it("keeps a formula whole when its commas were not quoted", () => {
    expect(shown("2,3,=SUM(A1,B1),end")[0]).toEqual([["2", "3", "5", "end"]]);
  });

  it("splits sheets at their name lines, and formulas reach across them", () => {
    const text =
      "=== Costs ===\nRent,100\nFood,50\n\n=== Year ===\n=SUM(Costs!B1:B2)*12\n='Costs'!A1";
    expect(parseSheets(text).map((s) => s.name)).toEqual(["Costs", "Year"]);
    expect(shown(text)[1]).toEqual([["1800"], ["Rent"]]);
    expect(formula("=Nowhere!A1")).toBe("#REF!");
    expect(parseSheets("a,b")).toEqual([{ name: "Sheet 1", rows: [["a", "b"]] }]);
  });

  it("reads numbers as people write them", () => {
    expect(["1,200", "$18,000", "30%", "(45)", "-$5", "1.5e3"].map(numberOf)).toEqual([
      1200, 18000, 0.3, -45, -5, 1500,
    ]);
    expect(["", "10/15/2026", "1,2", "v2", "-", "%"].map(numberOf)).toEqual(Array(6).fill(null));
  });

  it("works formulas out in the usual order", () => {
    expect(formula("=1+2*3^2-4/2")).toBe("17");
    expect(formula("=-2^2+(1+2)*10%")).toBe("4.3");
    expect(formula("=2^-1")).toBe("0.5");
    expect(formula("=0.1+0.2")).toBe("0.3");
    expect(formula("=$A$1+b2")).toBe("6");
    expect(formula('="Total: "&SUM(A1:C2)')).toBe("Total: 21");
  });

  it("has the usual functions, which skip text in a range", () => {
    expect(formula("=SUM(A1:C3)")).toBe("21");
    expect(formula("=SUM(A1:A999999)")).toBe("#CYCLE!");
    expect(formula("=SUM(B1:B999999)")).toBe("7");
    expect(formula("=AVERAGE(A1:C1)")).toBe("2");
    expect(formula("=MEDIAN(A1:C2)")).toBe("3.5");
    expect(formula("=MAX(A1:C2)-MIN(A1:C2)")).toBe("5");
    expect(formula("=MAX(B3:B3)")).toBe("0");
    expect(formula("=COUNT(A1:C3)")).toBe("6");
    expect(formula("=COUNTA(A3:C3)")).toBe("2");
    expect(formula('=COUNTIF(A1:C2,">3")')).toBe("3");
    expect(formula('=SUMIF(A1:C1,"<>2",A2:C2)')).toBe("10");
    expect(formula("=ROUND(2.345,2)")).toBe("2.35");
    expect(formula("=ROUND(-2.5)")).toBe("-3");
    expect(formula('=IF(A1<B1,"less","more")')).toBe("less");
    expect(formula('=IF(A1=0,1/A1,IF(B3="",9,8))')).toBe("9");
    expect(formula("=IF(A1=1,5,1/0)")).toBe("5");
    expect(formula("=IFERROR(1/0,7)")).toBe("7");
    expect(formula("=IFERROR(SUM(A1,1/0),A2)")).toBe("4");
  });

  it("says what is wrong instead of failing", () => {
    expect(formula("=1/0")).toBe("#DIV/0!");
    expect(formula("=A3+1")).toBe("#VALUE!");
    expect(formula("=NOPE(1)")).toBe("#NAME?");
    expect(formula("=constructor(1)")).toBe("#NAME?");
    expect(formula("=1+")).toBe("#ERROR!");
    expect(formula("=alert`1`")).toBe("#ERROR!");
    expect(shown("=B1,=A1")[0]).toEqual([["#CYCLE!", "#CYCLE!"]]);
    expect(shown("=1/0,=A1+1")[0]).toEqual([["#DIV/0!", "#DIV/0!"]]);
  });

  it("follows a long running total", () => {
    const rows = ["1", ...Array.from({ length: 4000 }, (_, i) => `=A${i + 1}+1`)];
    expect(shown(rows.join("\n"))[0]?.at(-1)).toEqual(["4001"]);
  });

  it("names columns past Z", () => {
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
  });
});
