import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PREVIEW_DELAY_MS, PREVIEW_REOPEN_QUIET_MS } from '../../components/motion'
import { useWorkbenchStore } from '../../workbench/store'
import { usePreviewAnchor, usePreviewHover } from './preview-hover'

const RECT = new DOMRect(0, 0, 10, 10)
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const drag = (on: boolean) => act(() => useWorkbenchStore.getState().setDragging(on))
const hovering = () => {
  const hook = renderHook(() => {
    const hover = usePreviewHover(false)
    return { ...hover, shown: usePreviewAnchor(hover.anchor).anchor }
  })
  wait(PREVIEW_REOPEN_QUIET_MS + 1)
  return hook.result
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  drag(false)
  vi.useRealTimers()
})

describe('拖会话时没有预览卡', () => {
  it('按下就取消等着要弹的那一张,按住不动也不弹', () => {
    const hover = hovering()
    act(() => hover.current.onHoverStart(RECT))
    act(() => hover.current.onPress())
    wait(PREVIEW_DELAY_MS * 3)
    expect(hover.current.shown).toBeNull()
  })

  it('已经弹出来的,起拖当下就没有,不留淡出的影子', () => {
    const hover = hovering()
    act(() => hover.current.onHoverStart(RECT))
    wait(PREVIEW_DELAY_MS)
    expect(hover.current.shown).toBe(RECT)
    drag(true)
    expect(hover.current.shown).toBeNull()
  })

  it('拖着经过别的行不弹;放手后再悬停照常弹', () => {
    const hover = hovering()
    drag(true)
    act(() => hover.current.onHoverStart(RECT))
    wait(PREVIEW_DELAY_MS * 3)
    drag(false)
    wait(PREVIEW_REOPEN_QUIET_MS + 1)
    expect(hover.current.shown).toBeNull()
    act(() => hover.current.onHoverStart(RECT))
    wait(PREVIEW_DELAY_MS)
    expect(hover.current.shown).toBe(RECT)
  })
})
