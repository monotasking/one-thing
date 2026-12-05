import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ICON_SLOTS } from './file-icons'
import { ONETHING_ICON_PACK } from './icon-packs/onething'
import { configureIconPackPort, iconAssetFor, iconPackState, resetIconPackSource, useIconAsset } from './icon-pack-source'
import { isIconAsset, sanitizeIconSlots } from './icon-pack'

const SRC = 'data:image/svg+xml;base64,PHN2Zy8+'

afterEach(() => {
  cleanup()
  resetIconPackSource()
})

describe('图标包的值', () => {
  it('只收 data:image 的两种形;mask 必须是 SVG', () => {
    expect(isIconAsset({ kind: 'mask', src: SRC })).toBe(true)
    expect(isIconAsset({ kind: 'image', src: 'data:image/png;base64,AAAA' })).toBe(true)
    expect(isIconAsset({ kind: 'mask', src: 'https://e.test/a.svg' })).toBe(false)
    expect(isIconAsset({ kind: 'mask', src: 'data:image/png;base64,AAAA' })).toBe(false)
    expect(isIconAsset({ kind: 'image', src: 'data:text/html;base64,AAAA' })).toBe(false)
  })

  it('坏的槽位整条丢掉,好的留下', () => {
    expect(sanitizeIconSlots({
      folder: { kind: 'mask', src: SRC },
      evil: { kind: 'mask', src: 'javascript:alert(1)' },
    })).toEqual({ folder: { kind: 'mask', src: SRC } })
  })

  it('内置包给语言与常见文件类型配了官方图标;目录与链接的默认脸仍来自 lucide', () => {
    expect(ONETHING_ICON_PACK.slots['file.brand.ts']).toBeDefined()
    expect(ONETHING_ICON_PACK.slots['file.ext.xlsx']).toBeDefined()
    expect(ONETHING_ICON_PACK.slots['file.name.package-json']).toBeDefined()
    for (const slot of Object.values(ICON_SLOTS)) expect(iconAssetFor(slot)).toBeUndefined()
  })
})

describe('包的覆盖与退回', () => {
  it('包只覆盖给了的槽位;没给的落回内置包,里面也没有的答 undefined', async () => {
    configureIconPackPort({
      start: (onPack) => {
        onPack({ id: 'demo', name: '演示', slots: { [ICON_SLOTS.folder]: { kind: 'mask', src: SRC } } })
        return Promise.resolve(() => {})
      },
    })
    const { result } = renderHook(() => useIconAsset(ICON_SLOTS.folder))
    await waitFor(() => expect(result.current).toEqual({ kind: 'mask', src: SRC }))
    expect(iconPackState()).toEqual({ id: 'demo', source: 'extension', overlayCount: 1 })
    expect(iconAssetFor(ICON_SLOTS.linkWeb)).toEqual(ONETHING_ICON_PACK.slots[ICON_SLOTS.linkWeb])
    expect(iconAssetFor('file.ext.qqq')).toBeUndefined()
  })

  it('后端答 null(只有内置包)时回到内置包,状态说得出「现在没有覆盖」', async () => {
    configureIconPackPort({
      start: (onPack) => {
        onPack(null)
        return Promise.resolve(() => {})
      },
    })
    const { result } = renderHook(() => useIconAsset(ICON_SLOTS.folder))
    await waitFor(() => expect(iconPackState().source).toBe('builtin'))
    expect(result.current).toEqual(ONETHING_ICON_PACK.slots[ICON_SLOTS.folder])
  })
})
