import { afterEach, describe, expect, it, vi } from 'vitest'
import { settleBackendKind } from '../platform/backend-kind'
import { chooseBackend } from './backends'

/** 数据层新旧两套实现的唯一选择点(S4-b 笔 2):按那一个事实挑工厂,挑中的只造一次。 */

describe('chooseBackend', () => {
  afterEach(() => settleBackendKind('legacy'))

  it('旧后端挑 legacy,新后端挑 next;没挑中的那个工厂一次都不调(import 不做事,用到才造)', () => {
    const legacy = vi.fn(() => 'legacy-impl')
    const next = vi.fn(() => 'next-impl')
    expect(chooseBackend({ legacy, next })).toBe('legacy-impl')
    expect(next).not.toHaveBeenCalled()
    settleBackendKind('next')
    expect(chooseBackend({ legacy, next })).toBe('next-impl')
    expect(legacy).toHaveBeenCalledTimes(1)
  })

  it('挑中的工厂只造一次:按工厂身份记住造出来的那一份', () => {
    settleBackendKind('next')
    const next = vi.fn(() => ({ made: true }))
    const legacy = vi.fn(() => ({ made: false }))
    const a = chooseBackend({ legacy, next })
    const b = chooseBackend({ legacy, next })
    expect(a).toBe(b)
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('只有新实现的业务:旧后端下答 undefined(调用方照旧用旧界面),新后端下照常造', () => {
    const next = vi.fn(() => 'only-next')
    expect(chooseBackend({ next })).toBeUndefined()
    expect(next).not.toHaveBeenCalled()
    settleBackendKind('next')
    expect(chooseBackend({ next })).toBe('only-next')
  })
})
