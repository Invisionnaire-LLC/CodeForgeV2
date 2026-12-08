/**
 * Whether a group of tool calls shows its rows (decision 223). A click on the group wins. Left
 * alone it is open while one of them runs, and stays open afterwards where this device keeps
 * tool calls expanded.
 */
export function groupOpen(choice: boolean | null, running: boolean, keepOpen: boolean): boolean {
  return choice ?? (running || keepOpen);
}
