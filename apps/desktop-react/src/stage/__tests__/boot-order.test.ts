import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STAGE_PERSIST_VERSION } from '../transitions'

const SRC = resolve(__dirname, '../..')

function importsUpToApp(): string[] {
  const source = readFileSync(resolve(SRC, 'main.tsx'), 'utf8')
  const found = [...source.matchAll(/^import (?:[^'"]* from )?'(\.[^']+)'/gm)].map((hit) => hit[1]!)
  return found.slice(0, found.indexOf('./App') + 1).filter((path) => !path.endsWith('.css'))
}

describe('入口的加载顺序', () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
  })

  it('照 main.tsx 的顺序加载,存过的语言读得回来', async () => {
    localStorage.setItem(
      'onething.stage',
      JSON.stringify({ state: { locale: 'zh', byWorkspace: {} }, version: STAGE_PERSIST_VERSION }),
    )
    for (const path of importsUpToApp()) await import(resolve(SRC, path))
    const { useStageStore } = await import('../store')
    expect(useStageStore.getState().locale).toBe('zh')
  }, 60_000)
})
