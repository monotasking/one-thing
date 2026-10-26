import { describe, expect, it } from 'vitest'
import type { ChatSourceState } from '../chat-backend'
import type { ProjectedMessage } from '../chat-view-types'
import { markerSelector } from './toc-next'

/**
 * 目录 rail 的新后端那一套:键从屏上这条分支的消息推(用户消息,标签是第一行),身份稳 —— 流式每帧一只新数组时键不跟着换。
 */
const message = (id: string, role: ProjectedMessage['role'], content: string): ProjectedMessage => ({ id, role, content, timestamp: 0 })

const state = (messages: ProjectedMessage[], status: ChatSourceState['status'] = 'ready') => ({ status, messages }) as ChatSourceState

describe('toc-next:键从折账推', () => {
  it('只列用户消息,次序照屏上;标签是第一个非空行;还没起底是 undefined', () => {
    const select = markerSelector()
    expect(select(state([], 'loading'))).toBeUndefined()
    expect(select(state([message('u1', 'user', '\n  第一句\n第二行'), message('r1', 'assistant', '答'), message('u2', 'user', '再问')]))).toEqual([
      { id: 'u1', preview: '第一句' },
      { id: 'u2', preview: '再问' },
    ])
  })

  it('身份稳:同一只数组当场交回上一次;换了数组而用户消息没变(回答在长)也是上一次那个;多一句才换', () => {
    const select = markerSelector()
    const first = [message('u1', 'user', '问'), message('r1', 'assistant', '答')]
    const keys = select(state(first))
    expect(select(state(first))).toBe(keys)
    expect(select(state([first[0]!, message('r1', 'assistant', '答得更长')]))).toBe(keys)
    const more = select(state([...first, message('u2', 'user', '再问')]))
    expect(more).not.toBe(keys)
    expect(more?.map((marker) => marker.id)).toEqual(['u1', 'u2'])
  })
})
