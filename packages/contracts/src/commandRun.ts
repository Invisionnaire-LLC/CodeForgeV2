/**
 * The message a reply's Run button sends the agent when its command ends (decision 308): the
 * command, how it ended and what it printed. The server writes it; the web client reads it back to
 * draw the message as a command card instead of a bubble of tags.
 */
export interface CommandRun {
  command: string;
  /** Null when the command was stopped by a signal. */
  exitCode: number | null;
  output: string;
}

const PATTERN =
  /^<command-run exit="(-?\d+|signal)">\n<command>([^\n]*)<\/command>\n<output>\n([\s\S]*)\n<\/output>\n<\/command-run>$/;

export function commandRunText(run: CommandRun): string {
  const exit = run.exitCode === null ? "signal" : String(run.exitCode);
  return `<command-run exit="${exit}">\n<command>${run.command}</command>\n<output>\n${run.output}\n</output>\n</command-run>`;
}

/** The command run a message holds, or null for any other message. */
export function parseCommandRun(text: string): CommandRun | null {
  const match = PATTERN.exec(text);
  if (!match) return null;
  const [, exit = "signal", command = "", output = ""] = match;
  return { command, exitCode: exit === "signal" ? null : Number(exit), output };
}
