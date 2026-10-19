import { describe, expect, it } from 'vitest'
import { inboundOf, isNewSessionCommand } from '../wechat-inbound.js'

const text = (value: string) => [{ type: 1, text_item: { text: value } }]

describe('收到的一条 iLink 消息', () => {
  it('文字消息读出发信人、名字、正文、消息 id 与 context_token;名字按备注 > 昵称 > … 的顺序取,与 id 相同的不算', () => {
    expect(inboundOf({ message_id: 3, from_user_id: 'wx-1', message_type: 1, context_token: 'c', remark_name: '老王', nickname: '王', item_list: text('在吗') }, 0))
      .toEqual({ from: 'wx-1', name: '老王', text: '在吗', messageId: '3', contextToken: 'c' })
    expect(inboundOf({ seq: 8, from_user_id: 'wx-1', nickname: 'wx-1', item_list: text('hi') }, 0)).toEqual({ from: 'wx-1', text: 'hi', messageId: '8', contextToken: null })
    expect(inboundOf({ from_user_id: 'wx-1', create_time_ms: 77, item_list: text('hi') }, 5)?.messageId).toBe('wx-1@77')
  })

  it('不收:没有发信人、机器人自己发的(message_type 2)、群消息(带 group_id)、没有文字块的', () => {
    expect(inboundOf({ item_list: text('x') }, 0)).toBeNull()
    expect(inboundOf({ from_user_id: 'wx-1', message_type: 2, item_list: text('x') }, 0)).toBeNull()
    expect(inboundOf({ from_user_id: 'wx-1', group_id: 'g1', item_list: text('x') }, 0)).toBeNull()
    expect(inboundOf({ from_user_id: 'wx-1', item_list: [{ type: 2 }] }, 0)).toBeNull()
  })

  it('「新会话」、/new、全角 ／new 是开新会话的命令(前后空白不算);别的不是', () => {
    for (const word of ['新会话', ' /new ', '／new']) expect(isNewSessionCommand(word)).toBe(true)
    for (const word of ['新会话吧', '/newer', '开个新会话']) expect(isNewSessionCommand(word)).toBe(false)
  })
})
