import { describeError } from './error-details'

// For effect cleanups that tear down Monaco objects. When a component
// unmounts because its worktree was deleted, every error boundary between
// it and the workspace is being deleted too, so React hands a cleanup
// throw to app:root and the whole window goes to the crash screen. Each
// item is attempted in order even if an earlier one fails.
export function safeDispose(label: string, ...items: ({ dispose(): void } | null | undefined)[]): void {
  for (const item of items) {
    try {
      item?.dispose()
    } catch (err) {
      console.error(`[${label}] failed to dispose\n${describeError(err)}`)
    }
  }
}
