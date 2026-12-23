import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import { useStageStore } from '../../stage/store'
import { useWorkbenchStore } from '../../workbench/store'
import { initialStageState } from '../../stage/transitions'
import { useKeymapStore } from '../../keymap/store'
import { initialKeymapState } from '../../keymap/transitions'
import { useAgentMenu } from '../agent-menu'
import { focusTree } from '../../focus/registry'
import { AppShell } from '../AppShell'


const VIEWPORT = { w: 1440, h: 900 }

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  useWorkbenchStore.setState({ full: null })
  useKeymapStore.setState({ ...initialKeymapState })
  useAgentMenu.setState({ open: false })
  window.innerWidth = VIEWPORT.w
  window.innerHeight = VIEWPORT.h
})

afterEach(() => {
  focusTree.reset()
})

function pressEscape(): boolean {
  let prevented = false
  act(() => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(event)
    prevented = event.defaultPrevented
  })
  return prevented
}

const formOf = (id: string) => useStageStore.getState().placements[id]?.kind ?? 'closed'
const fullRefId = () => {
  const full = useWorkbenchStore.getState().full
  return full ? `${full.ref.kind}:${full.ref.key}` : null
}

describe('Esc 退层链(root 作用域的 onEscape)', () => {
  it('**浮窗关得掉** —— 修前这一下掉进空里(真机复现:placements 一个字节不变)', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().openAs('notifications', { kind: 'float' }))
    expect(formOf('notifications')).toBe('float')

    expect(pressEscape()).toBe(true)
    expect(formOf('notifications')).toBe('closed')
  })

  it('舞台照旧关得掉(两次搬家都没有弄丢原来那条行为)', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().openAs('files', { kind: 'stage' }))
    expect(pressEscape()).toBe(true)
    expect(formOf('files')).toBe('closed')
  })

  it('**全屏也退得掉**(W2:接替「盖」的那一层,它排在链的第一站)', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().openAs('apps', { kind: 'full' }))
    expect(fullRefId()).toBe('panel:apps')
    expect(pressEscape()).toBe(true)
    expect(fullRefId()).toBe(null)
    expect(formOf('apps')).toBe('closed')
  })

  it('架子不退 —— 常驻家具不该被一下 Esc 搬走,而且这一下不拦', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().openAs('files', { kind: 'edge', side: 'right' }))
    expect(pressEscape()).toBe(false)
    expect(formOf('files')).toBe('edge')
  })

  it('内层已消费(defaultPrevented)时**不接**:让位契约的宿主半边', () => {
    const consume = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault()
    }
    window.addEventListener('keydown', consume, true)
    try {
      render(<AppShell />)
      act(() => useStageStore.getState().openAs('notifications', { kind: 'float' }))
      pressEscape()
    } finally {
      window.removeEventListener('keydown', consume, true)
    }
    expect(formOf('notifications')).toBe('float')
  })

  it('没有面可退时不 preventDefault —— 后面还有别的层在等这一下', () => {
    render(<AppShell />)
    expect(pressEscape()).toBe(false)
  })

  it('退一层就是一层:三级链按 z 序 —— 全屏 → 舞台 → 最上面那扇浮窗', () => {
    render(<AppShell />)
    act(() => {
      useStageStore.getState().openAs('files', { kind: 'float' })
      useStageStore.getState().openAs('notifications', { kind: 'stage' })
      useStageStore.getState().openAs('apps', { kind: 'full' })
    })
    expect(pressEscape()).toBe(true)
    expect(fullRefId()).toBe(null)
    expect(formOf('notifications')).toBe('stage')
    expect(formOf('files')).toBe('float')
    expect(pressEscape()).toBe(true)
    expect(formOf('notifications')).toBe('closed')
    expect(formOf('files')).toBe('float')
    expect(pressEscape()).toBe(true)
    expect(formOf('files')).toBe('closed')
  })

  it('别的键一概不碰', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
    act(() => void fireEvent.keyDown(window, { key: 'Enter' }))
    expect(formOf('files')).toBe('float')
  })
})

describe('浮层压在面板上:一下 Esc 只退一层', () => {
  function mountOverlayLike(capture: boolean, onEsc: () => void) {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onEsc()
    }
    window.addEventListener('keydown', handler, capture)
    return () => window.removeEventListener('keydown', handler, capture)
  }

  it('浮层先退,面板一动不动', () => {
    let overlayClosed = false
    const off = mountOverlayLike(true, () => {
      overlayClosed = true
    })
    try {
      render(<AppShell />)
      act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
      pressEscape()
    } finally {
      off()
    }
    expect(overlayClosed).toBe(true)
    expect(formOf('files')).toBe('float')
  })

  it('浮层退掉之后,下一下 Esc 才轮到面板', () => {
    render(<AppShell />)
    act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
    const off = mountOverlayLike(true, () => {})
    off()
    pressEscape()
    expect(formOf('files')).toBe('closed')
  })
})
