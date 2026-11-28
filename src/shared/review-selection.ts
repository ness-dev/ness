/** `getBranchCommits` returns at most this many commits, newest first. */
export const BRANCH_COMMITS_CAP = 200

/** Whether a persisted review selection names commits that are no longer on
 *  the branch, e.g. after a rebase or amend while Ness was closed.
 *
 *  Errs toward "not stale": a wrong reset discards the user's selection, a
 *  missed one only shows an empty diff. `getBranchCommits` resolves `[]` on a
 *  git error or an unresolved base, so an empty list proves nothing, and a
 *  full list may be truncated, so a missing hash may just be older. */
export function isReviewSelectionStale(
  commits: readonly { hash: string }[],
  fromCommit: string | undefined,
  toCommit: string | undefined
): boolean {
  if (!fromCommit && !toCommit) return false
  if (commits.length === 0 || commits.length >= BRANCH_COMMITS_CAP) return false
  const onBranch = (h: string | undefined): boolean => !h || commits.some((c) => c.hash === h)
  return !onBranch(fromCommit) || !onBranch(toCommit)
}
