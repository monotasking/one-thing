import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LeafActions } from '../LeafActions'
import { registerContentKind, resetContentKinds, stripAccessoryOf } from '../kinds'
import { useWorkbenchStore } from '../store'
import { makeLeaf } from '../tree'
import type { ContentKind, ContentRef, StripAccessoryProps } from '../kinds'

/**
 * **叶檐右端挂的东西是种类自述**(`ContentKind.accessory`,10-25 方案一:项目会话顶带右端那枚「看板」开关)。
 * 叶的动作组只问活动那一格要不要挂一样东西;问到了画在最前面,没有就一个节点都不多。叶不认识任何一种内容。
 */

function Accessory({ contentRef }: StripAccessoryProps) {
  return <span data-testid="accessory">{contentRef.key}</span>
}

const withAccessory: ContentKind = {
  id: 'acc-doc',
  singleton: false,
  title: (ref) => ({ text: ref.key }),
  icon: () => 'File',
  render: () => null,
  accessory: (ref) => (ref.key === 'plain' ? undefined : Accessory),
}
const without: ContentKind = { ...withAccessory, id: 'acc-none', accessory: undefined }

const doc = (key: string): ContentRef => ({ kind: 'acc-doc', key })
const other: ContentRef = { kind: 'acc-none', key: 'x' }

beforeEach(() => {
  resetContentKinds()
  registerContentKind(withAccessory)
  registerContentKind(without)
  useWorkbenchStore.getState().reset()
})
afterEach(() => resetContentKinds())

describe('stripAccessoryOf', () => {
  it('按种类自述答,一格一格问(同一种的不同几格可以各答各的)', () => {
    expect(stripAccessoryOf(doc('a'))).toBe(Accessory)
    expect(stripAccessoryOf(doc('plain'))).toBeUndefined()
    expect(stripAccessoryOf(other)).toBeUndefined()
    expect(stripAccessoryOf(null)).toBeUndefined()
  })
})

describe('LeafActions 画活动那一格的檐上挂件', () => {
  it('活动格自述了挂件:画在动作组里;换到没有挂件的那一格就不画', () => {
    const { rerender } = render(<LeafActions leaf={makeLeaf('leaf-acc', [doc('a'), other], 0)} />)
    expect(screen.getByTestId('accessory').textContent).toBe('a')
    expect(screen.getByTestId('accessory').closest('[data-testid="leaf-actions"]')).not.toBeNull()
    rerender(<LeafActions leaf={makeLeaf('leaf-acc', [doc('a'), other], 1)} />)
    expect(screen.queryByTestId('accessory')).toBeNull()
  })
})
