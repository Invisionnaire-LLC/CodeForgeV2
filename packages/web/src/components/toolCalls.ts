/**
 * Whether a group of tool calls shows its rows (decisions 223 and 247). A click on the group
 * wins. Left alone it is open where this device keeps tool calls expanded and folded where it
 * does not, the same while one of them runs as afterwards: nothing opens and shuts by itself.
 */
export function groupOpen(choice: boolean | null, keepOpen: boolean): boolean {
  return choice ?? keepOpen;
}
