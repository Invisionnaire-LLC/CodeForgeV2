/** How near the end, in pixels, still counts as reading the newest output. */
const NEAR = 48;

/**
 * Whether the thread goes on following its newest output after a scroll. Only moving up stops it:
 * the event of the view's own scroll to the end comes late, and an image that loads meanwhile
 * leaves the end far below without the reader having moved.
 */
export function followsBottom(
  following: boolean,
  lastTop: number,
  now: { scrollTop: number; scrollHeight: number; clientHeight: number },
): boolean {
  if (now.scrollHeight - now.scrollTop - now.clientHeight < NEAR) return true;
  return following && now.scrollTop >= lastTop;
}
