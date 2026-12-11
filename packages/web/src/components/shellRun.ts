/** The languages a fenced block can be tagged with to get a Run button (decision 305). */
const SHELLS = new Set(["bash", "sh", "shell", "zsh", "fish", "console", "powershell", "pwsh"]);

/**
 * Control characters, and the invisible and direction-changing ones that can make a line read
 * differently from what the shell gets. A block holding any of them gets no Run button.
 */
const HIDDEN: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
];

function hasHidden(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (HIDDEN.some(([from, to]) => code >= from && code <= to)) return true;
  }
  return false;
}

const MAX_LENGTH = 2000;

/**
 * The command a fenced block runs when its Run button is clicked, or null when it gets no button:
 * a block tagged with a shell whose code is one line, so what is shown is all that runs. A
 * leading `$ ` prompt, as agents sometimes write, is left out.
 */
export function runnableCommand(language: string, text: string): string | null {
  if (!SHELLS.has(language.trim().toLowerCase())) return null;
  const line = text.replace(/\r?\n$/, "");
  if (line.includes("\n") || hasHidden(line)) return null;
  const command = line
    .trim()
    .replace(/^\$(?:\s+|$)/, "")
    .trim();
  if (command === "" || command.length > MAX_LENGTH) return null;
  return command;
}

/** A terminal's title for a command: the command, cut short with an ellipsis. */
export function terminalTitle(command: string): string {
  return command.length <= 40 ? command : `${command.slice(0, 39)}…`;
}
