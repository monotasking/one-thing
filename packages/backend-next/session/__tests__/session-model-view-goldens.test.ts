import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { VIEW_FIXTURES, ledgerNames, viewOf } from '../../../../scripts/next-gate/view-goldens.js'

describe('模型视图金样(账本 → 模型看到的消息列表)', () => {
  for (const name of ledgerNames()) {
    it(`${name}:整本折出来的视图逐字等于金样`, () => {
      const expected = JSON.parse(readFileSync(path.join(VIEW_FIXTURES, `${name}.view.json`), 'utf8'))
      expect(viewOf(name)).toEqual(expected)
    })
  }

  it('每本账本夹具都有一份视图金样,反过来也是', () => {
    const views = readdirSync(VIEW_FIXTURES).filter((n) => n.endsWith('.view.json')).map((n) => n.replace(/\.view\.json$/, '')).sort()
    expect(views).toEqual(ledgerNames())
  })
})
