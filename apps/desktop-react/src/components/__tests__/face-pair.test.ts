import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(__dirname, '../..')

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) cssFiles(p, out)
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

function blocksOf(text: string): string[] {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks: string[] = []
  const re = /\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(stripped))) blocks.push(m[1])
  return blocks
}

describe('脸与檐配对', () => {
  const files = cssFiles(SRC)

  it('每一条改写 --pane-face 的规则在同一块里也改写 --strip-face', () => {
    const offenders: string[] = []
    let pairs = 0
    for (const file of files) {
      for (const block of blocksOf(readFileSync(file, 'utf8'))) {
        if (!/^\s*--pane-face\s*:/m.test(block)) continue
        pairs += 1
        if (!/^\s*--strip-face\s*:/m.test(block)) offenders.push(path.relative(SRC, file))
      }
    }
    expect(offenders).toEqual([])
    expect(pairs).toBe(5)
  })

  it('--code-face 不在根上声明:缺省落在读它的地方', () => {
    const tokens = readFileSync(path.join(SRC, 'styles/tokens.css'), 'utf8')
    expect(/^\s*--code-face\s*:/m.test(tokens)).toBe(false)
    const lines = readFileSync(path.join(SRC, 'content/code/CodeLines.module.css'), 'utf8')
    const reads = lines.match(/var\(--code-face(?:, var\(--pane-face\))?\)/g) ?? []
    expect(reads.length).toBeGreaterThan(0)
    for (const read of reads) expect(read).toBe('var(--code-face, var(--pane-face))')
  })

  it.each([
    'content/AppsPanel',
    'content/FilesPanel',
    'content/MusicPanel',
    'content/NotificationsPanel',
    'content/changes/ChangesPanel',
    'content/kinds/ShelfAppPicker',
    'content/todo/TodoPanel',
    'search/components/SearchPanel',
    'tasks/TasksPanel',
    'workspace/components/WorkspaceOverview',
  ])('%s 的底跟着它所在的区域,不自己铺卡片色', (panel) => {
    const css = readFileSync(path.join(SRC, `${panel}.module.css`), 'utf8')
    const root = /(?:^|\n)\.panel\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(root).toContain('background: var(--pane-face)')
  })
})
