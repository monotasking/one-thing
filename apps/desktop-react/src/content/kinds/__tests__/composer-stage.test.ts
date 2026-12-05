import { describe, expect, it } from 'vitest'
import { composerStageOf, type ComposerStageFacts } from '../composer-stage'

/**
 * **空舞台判据**(`data-composer-empty`)—— 用户报「新会话会闪烁」的那一格。
 *
 * 真机量到的那次闪烁:新会话绑上真 id 之后,摘要答不出条数(新后端卡片没有
 * `messageCount`,恒 null)、账本还在 `idle`,输入框于是先落到底边;
 * `ready` 之后又弹回中间 —— 408 → 753 → 408。这一组把那份时序压成事实表:
 * 「刚建成」必须让空闲 / 冷载那一档当场判空。
 */

const facts = (partial: Partial<ComposerStageFacts>): ComposerStageFacts => ({
  sessionId: 's1',
  status: 'idle',
  hasContent: false,
  summaryCount: null,
  justCreated: false,
  ...partial,
})

describe('composerStageOf:输入框该不该停在空舞台', () => {
  it('还没绑会话(保留键)恒是空舞台 —— 它一辈子没有消息', () => {
    expect(composerStageOf(facts({ sessionId: '', status: 'error' }))).toBe(true)
  })

  it('刚建成 + 账本还没起底 / 冷载:当场判空,不许先落底边再弹回中间', () => {
    expect(composerStageOf(facts({ justCreated: true, status: 'idle' }))).toBe(true)
    expect(composerStageOf(facts({ justCreated: true, status: 'loading' }))).toBe(true)
  })

  it('摘要明说 0 条:旧后端的新会话同样当场判空', () => {
    expect(composerStageOf(facts({ summaryCount: 0, status: 'loading' }))).toBe(true)
  })

  it('摘要没算过、也不是刚建的:先站底边,等 ready(有内容的会话不许先跑上去)', () => {
    expect(composerStageOf(facts({ summaryCount: null, status: 'idle' }))).toBe(false)
    expect(composerStageOf(facts({ summaryCount: null, status: 'loading' }))).toBe(false)
  })

  it('账本一旦有东西,任何态都不是空舞台', () => {
    expect(composerStageOf(facts({ hasContent: true, justCreated: true }))).toBe(false)
    expect(composerStageOf(facts({ hasContent: true, summaryCount: 0 }))).toBe(false)
  })

  it('ready 是账本的权威:空 / 有内容各答一次', () => {
    expect(composerStageOf(facts({ status: 'ready' }))).toBe(true)
    expect(composerStageOf(facts({ status: 'ready', hasContent: true }))).toBe(false)
  })

  it('error 不判空舞台 —— 留在底边,别用一次跳动替那句错误读数说话', () => {
    expect(composerStageOf(facts({ status: 'error', justCreated: true }))).toBe(false)
  })
})
