/** Which worktree a click on a project opens: the one last active there
 *  when you come from another project, else main. A click on the project
 *  you are already in opens main, so main stays one click away. */
export function pickProjectWorktree({
  homePath,
  remembered,
  activeInProject,
  worktreePaths
}: {
  homePath: string
  remembered: string | undefined
  activeInProject: boolean
  worktreePaths: string[]
}): string {
  if (!activeInProject && remembered && worktreePaths.includes(remembered)) return remembered
  return homePath
}

/** Reads the persisted project → last worktree map, dropping anything
 *  that isn't a string entry. */
export function parseLastWorktreeMap(raw: string | null): Record<string, string> {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') out[key] = value
    }
    return out
  } catch {
    return {}
  }
}
