import type { ProjectedChatMessage } from '@shared/session/projection/types'
import { describe, expectTypeOf, it } from 'vitest'
import type { ProjectedMessage } from './chat-view-types'

describe('chat-view-types', () => {
  it('ProjectedMessage 与 @shared 的 ProjectedChatMessage 是同一个形', () => {
    expectTypeOf<ProjectedMessage>().toEqualTypeOf<ProjectedChatMessage>()
  })
})
