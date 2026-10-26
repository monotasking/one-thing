import { createMutation, type Mutation } from './kernel'

/**
 * **一轮起头那句话上的两件写**(10-26):改了再发、换几个模型对比。真正的活在那条会话的机器上(`ChatSourceState.editMessage` /
 * `compareModels`,新后端才有),这里只给它们一个 kernel 的写数原语 —— 于是「在办了」长在被按的那颗钮上(律③,`ui/AsyncButton`
 * 读的就是它),同一句话上连点两下不会发两发。键是 (会话, 消息):一条会话里改这一句不会把别的句子的钮也按住。
 *
 * 机器那两口自己说失败(通知带后端原话),答 false 也不抛 —— 所以这里没有 `onError`;成败由调用方按答的那个布尔收编辑框。
 */
export interface TurnActionInput {
  readonly sessionId: string
  readonly messageId: string
  readonly run: () => Promise<boolean>
}

export function turnActionKey(sessionId: string, messageId: string): string {
  return `${sessionId}:${messageId}`
}

const options = {
  run: (input: TurnActionInput) => input.run(),
  key: (input: TurnActionInput) => turnActionKey(input.sessionId, input.messageId),
}

export const editTurn: Mutation<TurnActionInput, boolean> = createMutation('chat.editTurn', options)

export const compareTurn: Mutation<TurnActionInput, boolean> = createMutation('chat.compareTurn', options)
