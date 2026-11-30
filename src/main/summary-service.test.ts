import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readdir, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { Store } from './store'
import { initialState } from '../shared/state'
import { persistSummaryImages, summaryImagesDir, writeSummary } from './summary-service'

let tmp: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'summary-test-'))
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

describe('persistSummaryImages', () => {
  it('copies local images and rewrites their srcs, keeping size fragments', async () => {
    const shot = join(tmp, 'shot.png')
    await writeFile(shot, 'png-bytes')
    const dir = join(tmp, 'out')
    const md = `Before\n\n![after](${shot}#w=500)\n\n![again](${shot} "=300")`
    const out = await persistSummaryImages(md, dir)
    const [copy] = await readdir(dir)
    expect(copy).toMatch(/^[0-9a-f]{16}\.png$/)
    expect(out).toContain(`![after](${join(dir, copy)}#w=500)`)
    expect(out).toContain(`![again](${join(dir, copy)} "=300")`)
    expect(out).not.toContain(shot)
  })

  it('leaves remote and missing images alone', async () => {
    const md = '![a](https://example.com/a.png) ![b](/nope/missing.png)'
    expect(await persistSummaryImages(md, join(tmp, 'out'))).toBe(md)
  })
})

describe('writeSummary', () => {
  it('records author, head and keeps createdAt across rewrites', async () => {
    const store = new Store(initialState)
    const deps = { dataDir: tmp, headSha: async () => 'abc123' }
    const first = await writeSummary(store, deps, '/wt', 'tab-1', '# Done')
    expect(first).toMatchObject({ markdown: '# Done', authorTabId: 'tab-1', headSha: 'abc123' })
    const second = await writeSummary(store, deps, '/wt', 'tab-1', '# Done again')
    expect(second.createdAt).toBe(first.createdAt)
    expect(store.getSnapshot().state.summaries.byPath['/wt'].markdown).toBe('# Done again')
    expect(summaryImagesDir(tmp, '/wt')).toContain(join(tmp, 'summary-images'))
  })
})
