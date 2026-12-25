import { describe, expect, it } from 'vitest'
import type { ToolCatalog } from '../../data/tool-catalog'
import { t } from '../../i18n'
import '../index'
import { connectorHitsOf, connectorRow, matchesTool, toolReferenceKind } from '../kinds/tool'

const CATALOG: ToolCatalog = {
  items: [{ name: 'bash', description: '跑命令', origin: 'core', onSurface: true }],
  connectors: [{ id: 'gh', name: 'GitHub', actions: 12 }, { id: 'echo', name: 'echo', actions: 1 }],
}

describe('@ 抽屉里的连接器', () => {
  it('matchesTool:名字里按顺序出现查询的每个字,不分大小写;空查询全中', () => {
    expect(matchesTool('GitHub', 'gub')).toBe(true)
    expect(matchesTool('GitHub', 'bug')).toBe(false)
    expect(matchesTool('bash', '')).toBe(true)
  })

  it('按 id 或名字收窄;目录还没到一行都没有', () => {
    expect(connectorHitsOf(CATALOG, '').map((hit) => hit.id)).toEqual(['gh', 'echo'])
    expect(connectorHitsOf(CATALOG, 'github').map((hit) => hit.id)).toEqual(['gh'])
    expect(connectorHitsOf(CATALOG, 'ec').map((hit) => hit.id)).toEqual(['echo'])
    expect(connectorHitsOf(undefined, '')).toEqual([])
  })

  it('一行写名字与有几只工具', () => {
    expect(connectorRow(CATALOG.connectors[0])).toEqual({ primary: 'GitHub', secondary: t('toolCatalog.setSize', { count: 12 }) })
  })

  it('落稿是 AI 叫它用的 id;线上写 <ref type="tool" name="…"/> 并认得回来,旧消息里的也认得;画成一枚不可点的记号', () => {
    const ref = toolReferenceKind.draft!.toRef(CATALOG.connectors[0])
    expect(ref).toEqual({ kind: 'tool', name: 'gh' })
    expect(toolReferenceKind.tag!.toTag(ref)).toEqual({ type: 'tool', attrs: { name: 'gh' } })
    expect(toolReferenceKind.tag!.toRef({ type: 'tool', attrs: { name: ' mcp:echo ' } })).toEqual({ kind: 'tool', name: 'mcp:echo' })
    expect(toolReferenceKind.tag!.toRef({ type: 'tool', attrs: {} })).toBeNull()
    expect(toolReferenceKind.render!(ref)).toMatchObject({ label: 'gh', dataKind: 'tool', clickable: false })
  })
})
