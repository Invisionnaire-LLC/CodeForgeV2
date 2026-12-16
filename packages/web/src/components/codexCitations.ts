// Code first, so a marker quoted in it stays as written.
const CODE_OR_CITATION =
  /(^ {0,3}(`{3,}|~{3,})[\s\S]*?(?:^ {0,3}\2[`~]*[ \t]*$|$(?![\s\S]))|(`+)(?!`)[^\n]*?[^`\n]\3(?!`))|:codex-file-citation\{((?:\s*[\w-]+="[^"\n]*")*)\s*\}/gm;
const UNFINISHED = /:codex-file-citation(?:\{[^}\n]*)?$/;

/**
 * Codex names a file it made or read with `:codex-file-citation{path="…" purpose="…"}`, which its
 * own app draws as a file. Written here as a markdown link, so it is drawn as a file chip
 * (decision 359). While a reply is `streaming`, a marker still being written is held back.
 */
export function citationsAsLinks(text: string, streaming = false): string {
  if (!text.includes(":codex-file-citation")) return text;
  const linked = text.replace(
    CODE_OR_CITATION,
    (whole: string, code: string | undefined, _fence, _ticks, attributes: string | undefined) => {
      const file = code === undefined && /(?:^|\s)path="([^"]+)"/.exec(attributes ?? "")?.[1];
      if (!file) return whole;
      const name = file.split(/[\\/]/).filter(Boolean).at(-1) ?? file;
      const label = name.replace(/[\\`*_[\]<>~&!:@.]/g, "\\$&");
      return `[${label}](<${file.split("/").map(encodeURIComponent).join("/")}>)`;
    },
  );
  return streaming ? linked.replace(UNFINISHED, "") : linked;
}
