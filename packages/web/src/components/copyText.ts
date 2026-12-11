/**
 * Puts text on the clipboard. Pages on plain-HTTP network addresses have no clipboard API, so
 * this falls back to copying from a text box that is on the page only for that moment.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.append(box);
    box.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      box.remove();
    }
  }
}

/**
 * Puts text on the clipboard in two forms: HTML for apps that paste formatting (documents,
 * spreadsheets, mail) and plain text for the rest. Where the page cannot write HTML, only the
 * plain text is copied.
 */
export async function copyRich(html: string, plain: string): Promise<boolean> {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([plain], { type: "text/plain" }),
      }),
    ]);
    return true;
  } catch {
    return copyText(plain);
  }
}
