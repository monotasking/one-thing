import { createMutation, type Mutation } from './kernel'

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
