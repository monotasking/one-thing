import { describe, expect, it } from 'vitest'
import type { SidebarThreadRow } from '../data/sessions-sidebar'
import {
  boardRows,
  firstSentence,
  needsAttention,
  threadLabel,
  threadLineOf,
  threadMarkOf,
} from './project-board-model'

/**
 * 项目看板的排序与每行写什么(S4-b 笔 5b;样例页的项目视图)。纯函数,全在这里钉。
 */


function row(id: string, patch: Partial<SidebarThreadRow> = {}): SidebarThreadRow {
  return { id, ordinal: 1, title: id, status: 'idle', doing: null, wants: null, reason: null, summary: null, since: null, ...patch }
}

describe('boardRows', () => {
  it('要人处理的在最上(等你同意 → 卡住 → 失败),再是进行中、空闲,完成沉底', () => {
    const rows = [
      row('done', { status: 'completed', ordinal: 1 }),
      row('idle', { status: 'idle', ordinal: 2 }),
      row('run', { status: 'running', ordinal: 3 }),
      row('fail', { status: 'failed', ordinal: 4 }),
      row('block', { status: 'blocked', ordinal: 5 }),
      row('wait', { status: 'waiting-approval', ordinal: 6 }),
    ]
    expect(boardRows(rows).map((r) => r.id)).toEqual(['wait', 'block', 'fail', 'run', 'idle', 'done'])
  })

  it('同一档按短号', () => {
    const rows = [row('t3', { status: 'running', ordinal: 3 }), row('t1', { status: 'running', ordinal: 1 })]
    expect(boardRows(rows).map((r) => r.id)).toEqual(['t1', 't3'])
  })

  it('不改传进来的那一份(交回新数组)', () => {
    const rows = [row('b', { ordinal: 2 }), row('a', { ordinal: 1 })]
    const sorted = boardRows(rows)
    expect(sorted).not.toBe(rows)
    expect(rows.map((r) => r.id)).toEqual(['b', 'a'])
  })
})

describe('needsAttention / threadMarkOf', () => {
  it('只有等你同意与卡住算要人处理', () => {
    expect(needsAttention('waiting-approval')).toBe(true)
    expect(needsAttention('blocked')).toBe(true)
    expect(needsAttention('failed')).toBe(false)
    expect(needsAttention('running')).toBe(false)
    expect(needsAttention('completed')).toBe(false)
  })

  it('完成是一枚勾,别的是一颗点(色调按状态)', () => {
    expect(threadMarkOf('completed')).toEqual({ kind: 'check' })
    expect(threadMarkOf('waiting-approval')).toEqual({ kind: 'dot', tone: 'warn' })
    expect(threadMarkOf('blocked')).toEqual({ kind: 'dot', tone: 'warn' })
    expect(threadMarkOf('failed')).toEqual({ kind: 'dot', tone: 'bad' })
    expect(threadMarkOf('running')).toEqual({ kind: 'dot', tone: 'info' })
    expect(threadMarkOf('idle')).toEqual({ kind: 'dot', tone: 'idle' })
  })
})

describe('firstSentence', () => {
  it('到第一个句末标点为止,标点留着', () => {
    expect(firstSentence('迁移脚本写完了。测试也补了。')).toBe('迁移脚本写完了。')
    expect(firstSentence('Done. Tests added.')).toBe('Done.')
    expect(firstSentence('真的好了!还有一件')).toBe('真的好了!')
  })

  it('换行也断;没有标点就整行;空的答 null', () => {
    expect(firstSentence('第一行\n第二行')).toBe('第一行')
    expect(firstSentence('  没有标点的一句  ')).toBe('没有标点的一句')
    expect(firstSentence('   ')).toBeNull()
    expect(firstSentence(null)).toBeNull()
  })

  it('句中的小数点、版本号不当句末', () => {
    expect(firstSentence('升到 v2.3 了。下一步')).toBe('升到 v2.3 了。')
  })
})

describe('threadLineOf', () => {
  it('受阻:写原因', () => {
    expect(threadLineOf(row('t', { status: 'blocked', since: 1, reason: ' 等你给测试库的密码 ' }))).toEqual({ status: 'blocked', detail: '等你给测试库的密码' })
  })

  it('失败:写报错', () => {
    expect(threadLineOf(row('t', { status: 'failed', reason: '服务商 401'}))).toEqual({
      status: 'failed',
      detail: '服务商 401',
    })
  })

  it('完成:摘要第一句', () => {
    expect(
      threadLineOf(row('t', { status: 'completed', summary: '改完了三处。另附说明' })),
    ).toEqual({ status: 'completed', detail: '改完了三处。' })
  })

  it('进行中 / 空闲 / 等你同意:只有状态字(残留的原因不显示)', () => {
    for (const status of ['running', 'idle', 'waiting-approval'] as const) {
      expect(threadLineOf(row('t', { status, reason: '旧原因', summary: '旧摘要' }))).toEqual({
        status,
        detail: null,
      })
    }
  })
})

describe('threadLabel', () => {
  it('短号写成 T<n>', () => {
    expect(threadLabel(3)).toBe('T3')
  })
})
