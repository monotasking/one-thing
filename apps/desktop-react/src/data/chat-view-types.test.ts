import type { ProjectedChatMessage } from '@shared/session/projection/types'
import { describe, expectTypeOf, it } from 'vitest'
import type { ProjectedMessage } from './chat-view-types'

/**
 * 壳自己那份消息形(`chat-view-types.ts`,S4-b 笔 6b)与 `@shared` 投影的那一份**逐字相同**:旧实现照旧把投影的产物
 * 交给组件,新实现照这一份摆,两边不许漂。判的是类型(tsc 跑 `npm run typecheck` 时判;vitest 里这一句是空操作)。
 * S4-e 删 `@shared` 时这只文件一起删。
 */
describe('chat-view-types', () => {
  it('ProjectedMessage 与 @shared 的 ProjectedChatMessage 是同一个形', () => {
    expectTypeOf<ProjectedMessage>().toEqualTypeOf<ProjectedChatMessage>()
  })
})
