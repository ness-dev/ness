// An Error's own stack leaves out AggregateError.errors and `cause`, so a
// Monaco "Encountered errors while disposing of store" reaches debug.log
// with nothing saying what actually failed. Flatten the whole tree.
export function describeError(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) return String(error)
  const head = error.stack ?? `${error.name}: ${error.message}`
  if (depth >= 5) return head
  const parts = [head]
  if (error instanceof AggregateError) {
    error.errors.forEach((inner, i) => {
      parts.push(indent(`[${i + 1}/${error.errors.length}] ${describeError(inner, depth + 1)}`))
    })
  }
  if (error.cause !== undefined) {
    parts.push(indent(`Caused by: ${describeError(error.cause, depth + 1)}`))
  }
  return parts.join('\n')
}

function indent(text: string): string {
  return text.replace(/^/gm, '  ')
}
