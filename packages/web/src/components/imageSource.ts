/** What an image address in a reply stands for. */
export type ImageSource =
  | { kind: "local"; path: string }
  | { kind: "remote"; url: string }
  | { kind: "none" };

/**
 * Reads the address of a markdown image. A path or a `file:` URL names a file on the server's
 * computer, which the server may show (decision 237). A web address is never loaded: the app's
 * policy allows no remote images. Any other scheme is nothing to show.
 */
export function imageSource(src: string): ImageSource {
  if (src === "" || src.startsWith("//")) return { kind: "none" };
  if (/^https?:\/\//i.test(src)) return { kind: "remote", url: src };
  if (/^file:/i.test(src)) return { kind: "local", path: src };
  // Markdown hands the address over percent-encoded: a space is `%20`, a backslash `%5C`.
  let path = src;
  try {
    path = decodeURIComponent(src);
  } catch {
    // A stray percent sign is part of the name.
  }
  // `C:\shots\a.png` is a path; `data:…` and `javascript:…` are schemes.
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return { kind: "none" };
  return { kind: "local", path };
}
