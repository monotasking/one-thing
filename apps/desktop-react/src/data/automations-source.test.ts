import { afterEach, describe, expect, it } from 'vitest'
import { settleBackendKind } from '../platform/backend-kind'
import { automationsBackend } from './automations-source'

afterEach(() => settleBackendKind('legacy'))

describe('automationsBackend', () => {
  it('新后端下每次都是同一台,旧后端没有', () => {
    expect(automationsBackend()).toBeUndefined()
    settleBackendKind('next')
    expect(automationsBackend()).toBeDefined()
    expect(automationsBackend()).toBe(automationsBackend())
  })
})
