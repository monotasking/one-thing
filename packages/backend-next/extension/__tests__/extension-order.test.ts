import { describe, expect, it } from 'vitest'
import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import { ExtensionOrderError, orderByDependencies, orderForStage } from '../extension-order.js'

const manifest = (id: string, extra: Partial<ExtensionManifest> = {}): ExtensionManifest => ({ id, name: id, version: '0', description: id, ...extra })

describe('orderByDependencies', () => {
  it('被依赖的先激活;缺依赖与成环都抛', () => {
    expect(orderByDependencies([manifest('b', { dependencies: ['a'] }), manifest('a'), manifest('c', { dependencies: ['b'] })])).toEqual(['a', 'b', 'c'])
    expect(() => orderByDependencies([manifest('a', { dependencies: ['zzz'] })])).toThrow(ExtensionOrderError)
    expect(() => orderByDependencies([manifest('a', { dependencies: ['b'] }), manifest('b', { dependencies: ['a'] })])).toThrow(/成环/)
  })
})

describe('orderForStage', () => {
  it('按清单的 before / after 排,没声明的按名册序殿后', () => {
    const list = [
      manifest('title'),
      manifest('goal', { stages: { view: { after: ['collab'] } } }),
      manifest('collab'),
      manifest('voice', { stages: { turnSetup: { before: ['title'] } } }),
    ]
    expect(orderForStage(list, 'view')).toEqual(['collab', 'goal', 'title', 'voice'])
    expect(orderForStage(list, 'turnSetup')).toEqual(['voice', 'title', 'goal', 'collab'])
    expect(orderForStage(list, 'settle')).toEqual(['title', 'goal', 'collab', 'voice'])
  })

  it('先后声明成环就抛;指向没装载的扩展就忽略', () => {
    expect(() => orderForStage([manifest('a', { stages: { turnSetup: { before: ['b'] } } }), manifest('b', { stages: { turnSetup: { before: ['a'] } } })], 'turnSetup')).toThrow(/成环/)
    expect(orderForStage([manifest('a', { stages: { turnSetup: { after: ['ghost'] } } })], 'turnSetup')).toEqual(['a'])
  })
})
