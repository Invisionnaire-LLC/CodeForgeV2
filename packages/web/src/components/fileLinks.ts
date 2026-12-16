/** A file a reply points at, and the line it names. */
export interface FileTarget {
  path: string;
  line?: number;
}

// `#L42`, `#L42C3` and `#L42-L50` as GitHub writes them; `:42`, `:42:7` and `:42-50` as tools do.
const LINE = /(?:#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:(\d+)(?::\d+)?(?:-\d+)?)$/;

function withLine(path: string): FileTarget | null {
  const match = LINE.exec(path);
  // A folder is often written with a slash at its end.
  const bare = (match ? path.slice(0, match.index) : path).replace(/[\\/]+$/, "");
  if (bare === "") return null;
  const line = match ? Number(match[1] ?? match[2]) : 0;
  return line > 0 ? { path: bare, line } : { path: bare };
}

/**
 * Reads a link's address as a file on the server's computer (decision 303): a path, relative to
 * the thread's folder or absolute, or a `file:` URL, with an optional line. A web address, a
 * `mailto:` or another scheme, and a link to a heading of the same page are not files.
 */
export function fileTarget(href: string): FileTarget | null {
  if (href === "" || href.startsWith("#") || href.startsWith("//")) return null;
  let path = href;
  try {
    path = decodeURIComponent(href);
  } catch {
    // A stray percent sign is part of the name.
  }
  if (/^file:/i.test(path)) {
    path = path.replace(/^file:(\/\/[^/]*)?/i, "");
    // `file:///C:/x` is the Windows path `C:/x`.
    if (/^\/[a-z]:[\\/]/i.test(path)) path = path.slice(1);
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) {
    return null;
  }
  if (/[\0\n\r]/.test(path)) return null;
  return withLine(path);
}

// A path with at least one folder and a file with an extension, then an optional line.
const CODE_PATH =
  /^(?:[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])?(?:[\w.@-]+[\\/])+[\w@-][\w.@-]*\.[A-Za-z][A-Za-z0-9]*(?::\d+(?::\d+)?(?:-\d+)?|#L\d+)?$/;

/**
 * Reads inline code as a file when all of it is a path such as `src/app.ts:42`. A bare name like
 * `app.ts` is left alone: it may not be at the top of the folder, and is often just a name.
 */
export function codeFileTarget(text: string): FileTarget | null {
  const trimmed = text.trim();
  return CODE_PATH.test(trimmed) ? withLine(trimmed) : null;
}
