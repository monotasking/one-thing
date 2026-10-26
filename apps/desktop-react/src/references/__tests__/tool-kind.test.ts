import { describe, expect, it } from 'vitest'
import type { ToolCatalog } from '../../data/tool-catalog'
import { t } from '../../i18n'
import '../index'
import { matchesTool, toolHitsOf, toolReferenceKind, toolRow } from '../kinds/tool'

/**
 * `@` 抽屉里「工具」那一组(10-26):只列按需的,按名字里依次出现的字收窄;不能按需加载的会话一行都没有;
 * 加载过的那一行写「已加载」;线上是 `<ref type="tool" name="…"/>`。真机那一半(选中就加载、下一次请求工具面多了它)在
 * `gate:next-session-extras`。
 */

const CATALOG: ToolCatalog = {
  loadable: true,
  items: [
    { name: 'bash', kind: 'tool', description: '跑命令', origin: 'core', members: [], onDemand: false, onSurface: true, loaded: false },
    { name: 'mcp:echo', kind: 'set', description: '', origin: 'ext:mcp', members: ['mcp__echo__a', 'mcp__echo__b'], onDemand: true, onSurface: false, loaded: false },
    { name: 'mcp__echo__a', kind: 'tool', description: '回显', origin: 'ext:mcp', members: [], onDemand: true, onSurface: true, loaded: true },
  ],
}

describe('工具那一组', () => {
  it('matchesTool:名字里按顺序出现查询的每个字,不分大小写;空查询全中', () => {
    expect(matchesTool('mcp__echo__a', 'ECA')).toBe(true)
    expect(matchesTool('mcp__echo__a', 'ace')).toBe(false)
    expect(matchesTool('bash', '')).toBe(true)
  })

  it('toolHitsOf:只列按需的,带上会话 id;不能按需加载 / 目录还没到:一行都没有', () => {
    expect(toolHitsOf(CATALOG, '', 's').map((hit) => [hit.name, hit.sessionId])).toEqual([['mcp:echo', 's'], ['mcp__echo__a', 's']])
    expect(toolHitsOf(CATALOG, 'echo:', 's')).toEqual([])
    expect(toolHitsOf({ ...CATALOG, loadable: false }, '', 's')).toEqual([])
    expect(toolHitsOf(undefined, '', 's')).toEqual([])
  })

  it('一行:名字、集合写有几只 / 工具写说明、加载过的写「已加载」', () => {
    const [set, tool] = toolHitsOf(CATALOG, '', 's')
    expect(toolRow(set)).toEqual({ primary: 'mcp:echo', secondary: t('toolCatalog.setSize', { count: 2 }), meta: undefined })
    expect(toolRow(tool)).toEqual({ primary: 'mcp__echo__a', secondary: '回显', meta: t('toolCatalog.loaded') })
  })

  it('落稿是那个名字;线上写 <ref type="tool" name="…"/> 并认得回来;画成一枚不可点的记号', () => {
    const ref = toolReferenceKind.draft!.toRef({ ...CATALOG.items[1], sessionId: 's' })
    expect(ref).toEqual({ kind: 'tool', name: 'mcp:echo' })
    expect(toolReferenceKind.tag!.toTag(ref)).toEqual({ type: 'tool', attrs: { name: 'mcp:echo' } })
    expect(toolReferenceKind.tag!.toRef({ type: 'tool', attrs: { name: ' mcp:echo ' } })).toEqual(ref)
    expect(toolReferenceKind.tag!.toRef({ type: 'tool', attrs: {} })).toBeNull()
    expect(toolReferenceKind.render!(ref)).toMatchObject({ label: 'mcp:echo', dataKind: 'tool', clickable: false })
  })
})
