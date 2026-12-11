import type { GitStatus } from "@codeforge/contracts";

/**
 * Whether Push has anything to do: a branch with commits its upstream lacks, or a branch with no
 * upstream yet (the first push sets it). A branch level with its upstream has nothing to push.
 */
export function canPush(status: GitStatus): boolean {
  if (!status.repo || !status.remote || !status.branch) return false;
  return status.upstream === null || status.ahead > 0;
}
