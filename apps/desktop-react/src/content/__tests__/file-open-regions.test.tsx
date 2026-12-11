import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act } from '@testing-library/react'
import { openFileInCurrentTarget, setFileOpenMode } from '../viewer/open-target'
import { FILE_OPEN_MODES, regionOfFileOpenMode, useFileOpenMode } from '../../data/file-open-mode'
import { useWorkbenchStore, regionOfRefIn } from '../../workbench/store'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { registerContentKind, resetContentKinds, refId } from '../../workbench/kinds'
import { leavesOf } from '../../workbench/tree'
import { floatRegion } from '../../workbench/regions'
import { nextFloatId } from '../../stage/placement'
import { configureFilesPort } from '../../data/files-port'
import { useViewerSource } from '../../data/viewer-source'
import type { FilesReadContentResponse } from '@shared/ipc/files'
import type { FilesPort } from '../../data/files-port'
import type { FileOpenMode } from '../../data/file-open-mode'


const PATH = '/repo/a.ts'
const REF_ID = `file:${PATH}`

const EXPECT: Record<FileOpenMode, string> = {
  panel: 'panel',
  stage: 'center',
  'edge-bottom': 'edge:bottom',
  'edge-left': 'edge:left',
  'edge-right': 'edge:right',
  float: 'float:new',
}

beforeEach(() => {
  resetContentKinds()
  registerContentKind({
    id: 'file',
    singleton: false,
    title: (ref) => ({ text: ref.key }),
    icon: () => 'File',
    render: () => null,
  })
  useWorkbenchStore.getState().reset()
  useStageStore.setState({ ...initialStageState })
  act(() => useFileOpenMode.setState({ mode: 'panel' }))
})

const wb = () => useWorkbenchStore.getState()

describe('档 → 区域的翻译只有一份', () => {
  it('六档逐格对得上;`float` 那一档交回的是哨位(窗号要到落点那一刻才铸得出来)', () => {
    for (const mode of FILE_OPEN_MODES) {
      expect(regionOfFileOpenMode(mode)).toBe(EXPECT[mode])
    }
  })
})

describe('五档解灰:每一档都真的落到那儿', () => {
  it.each(['edge-bottom', 'edge-left', 'edge-right'] as const)(
    '%s → 那条边那棵树,而且顺手把架子展开(动作意图是「让它看得见」)',
    (mode) => {
      act(() => useFileOpenMode.setState({ mode }))
      act(() => useStageStore.getState().toggleShelfCollapsed(sideOf(mode)))
      expect(useStageStore.getState().shelves[sideOf(mode)].collapsed).toBe(true)

      act(() => openFileInCurrentTarget(PATH))

      const region = `edge:${sideOf(mode)}`
      expect(regionOfRefIn(wb().regions, REF_ID)).toBe(region)
      expect(tabsOf(region)).toEqual([REF_ID])
      expect(useStageStore.getState().shelves[sideOf(mode)].collapsed).toBe(false)
    },
  )

  it('把手藏着(shelfRail=hidden)的收起架子,开文件进去同样展开 —— 藏的是把手不是架子', () => {
    act(() => useFileOpenMode.setState({ mode: 'edge-right' }))
    act(() => useStageStore.getState().setShelfRail('hidden'))
    act(() => useStageStore.getState().toggleShelfCollapsed('right'))
    expect(useStageStore.getState().shelves.right.collapsed).toBe(true)

    act(() => openFileInCurrentTarget(PATH))

    expect(tabsOf('edge:right')).toEqual([REF_ID])
    expect(useStageStore.getState().shelves.right.collapsed).toBe(false)
    expect(useStageStore.getState().shelfRail).toBe('hidden')
  })

  it('开进一扇被别的窗盖着的浮窗 = 那扇窗置顶(露脸这句话对浮窗的读法)', () => {
    act(() => useFileOpenMode.setState({ mode: 'float' }))
    act(() => openFileInCurrentTarget(PATH))
    const region = regionOfRefIn(wb().regions, REF_ID)!
    const winId = region.slice('float:'.length)
    const other = nextFloatId()
    act(() => {
      useStageStore.getState().ensureFloatRect(other)
      wb().openRef({ kind: 'file', key: '/repo/b.ts' }, { region: floatRegion(other) })
      useStageStore.getState().revealRegion(floatRegion(other))
    })
    expect(useStageStore.getState().floatOrder.at(-1)).not.toBe(winId)

    act(() => openFileInCurrentTarget(PATH))
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe(region)
    expect(useStageStore.getState().floatOrder.at(-1)).toBe(winId)
  })

  it('float → 一扇**新窗**,而且它有身量(不给的话那扇窗一帧都不画)', () => {
    act(() => useFileOpenMode.setState({ mode: 'float' }))
    act(() => openFileInCurrentTarget(PATH))

    const region = regionOfRefIn(wb().regions, REF_ID)
    expect(region?.startsWith('float:')).toBe(true)
    expect(region).not.toBe('float:new')
    const winId = region!.slice('float:'.length)
    expect(useStageStore.getState().floats[winId]).toBeTruthy()
  })

  it('同一档连开两次同一个文件 = **还是那一扇窗**,不是两扇装着同一个文件的窗', () => {
    act(() => useFileOpenMode.setState({ mode: 'float' }))
    act(() => openFileInCurrentTarget(PATH))
    const first = regionOfRefIn(wb().regions, REF_ID)
    act(() => openFileInCurrentTarget(PATH))
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe(first)
    expect(Object.keys(wb().regions).filter((r) => r.startsWith('float:'))).toHaveLength(1)
  })
})

describe('打开先问它住在哪,最后才问设置(09-24)', () => {
  function moveToCenter(path: string) {
    act(() => wb().moveRef({ kind: 'file', key: path }, 'center'))
  }

  it('① 同一份文件已经开着(被拖进了主区)→ 点亮那一格,右架子不再插第二份', () => {
    act(() => useFileOpenMode.setState({ mode: 'edge-right' }))
    act(() => openFileInCurrentTarget(PATH))
    moveToCenter(PATH)
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe('center')

    act(() => openFileInCurrentTarget(PATH))

    expect(tabsOf('center').filter((id) => id === REF_ID)).toHaveLength(1)
    expect(wb().regions['edge:right']).toBeUndefined()
  })

  it('② 文件这一种住在主区 → 下一份文件也开在主区,而不是设置说的右架子', () => {
    act(() => useFileOpenMode.setState({ mode: 'edge-right' }))
    act(() => openFileInCurrentTarget(PATH))
    moveToCenter(PATH)

    act(() => openFileInCurrentTarget('/repo/b.ts'))

    expect(regionOfRefIn(wb().regions, 'file:/repo/b.ts')).toBe('center')
  })

  it('② 焦点叶优先:主区与右架子都住着文件,焦点在右架子 → 开在右架子', () => {
    act(() => useFileOpenMode.setState({ mode: 'edge-right' }))
    act(() => openFileInCurrentTarget(PATH))
    act(() => openFileInCurrentTarget('/repo/b.ts'))
    moveToCenter(PATH)
    const right = leavesOf(wb().regions['edge:right']!)[0]!
    act(() => wb().setFocusLeaf(right.id))

    act(() => openFileInCurrentTarget('/repo/c.ts'))

    expect(regionOfRefIn(wb().regions, 'file:/repo/c.ts')).toBe('edge:right')
  })

  it('③ 一个文件都没开着 → 才按设置那一档', () => {
    act(() => useFileOpenMode.setState({ mode: 'edge-right' }))
    act(() => openFileInCurrentTarget(PATH))
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe('edge:right')
  })

  it('浮窗那一档:第二份文件跟着第一份住进同一扇窗(一种内容一个落点)', () => {
    act(() => useFileOpenMode.setState({ mode: 'float' }))
    act(() => openFileInCurrentTarget(PATH))
    const region = regionOfRefIn(wb().regions, REF_ID)
    act(() => openFileInCurrentTarget('/repo/b.ts'))
    expect(regionOfRefIn(wb().regions, 'file:/repo/b.ts')).toBe(region)
  })
})

describe('换档即生效:手上那一份当场搬过去', () => {
  it('中央区 → 右侧钉:树里摘掉、插进那条边,实例一路留着', () => {
    act(() => useFileOpenMode.setState({ mode: 'stage' }))
    act(() => openFileInCurrentTarget(PATH))
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe('center')

    act(() => setFileOpenMode('edge-right'))
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe('edge:right')
    expect(useFileOpenMode.getState().mode).toBe('edge-right')
  })

  it('中央区 → 右侧钉,而右架子正收着:搬过去的同时把架子展开(不然搬过去等于搬没了)', () => {
    act(() => useFileOpenMode.setState({ mode: 'stage' }))
    act(() => openFileInCurrentTarget(PATH))
    act(() => useStageStore.getState().toggleShelfCollapsed('right'))
    expect(useStageStore.getState().shelves.right.collapsed).toBe(true)

    act(() => setFileOpenMode('edge-right'))
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe('edge:right')
    expect(useStageStore.getState().shelves.right.collapsed).toBe(false)
  })

  it('面板内 → 浮窗:分栏收起来,窗开出来', () => {
    act(() => openFileInCurrentTarget(PATH))
    expect(wb().panelPath).toBe(PATH)

    act(() => setFileOpenMode('float'))
    expect(wb().panelPath).toBeNull()
    expect(regionOfRefIn(wb().regions, REF_ID)?.startsWith('float:')).toBe(true)
  })
})

describe('落到第几行:写在读回来之后', () => {
  const BASELINE: FilesPort = {
    ready: async () => undefined,
    listDirectory: async () => ({ success: false, error: 'no files port in tests' }),
    stat: async () => ({ success: false, error: 'no files port in tests' }),
    readContent: async () => ({ success: false, error: 'no files port in tests' }),
    saveContent: async () => ({ success: true }),
    reveal: async () => ({ success: false, error: 'no files port in tests' }),
    list: async () => ({ success: true, files: [], entries: [] }),
  }

  beforeEach(() => useViewerSource.getState().reset())

  afterEach(() => {
    configureFilesPort(BASELINE)
    useViewerSource.getState().reset()
  })

  it('读还在飞的那一段 currentLine 一格不动;内容落定之后才落到那一行', async () => {
    let settle: ((response: FilesReadContentResponse) => void) | undefined
    configureFilesPort({
      ...BASELINE,
      readContent: () => new Promise<FilesReadContentResponse>((resolve) => { settle = resolve }),
    })
    act(() => useFileOpenMode.setState({ mode: 'stage' }))

    act(() => openFileInCurrentTarget(PATH, 7))
    expect(regionOfRefIn(wb().regions, REF_ID)).toBe('center')
    expect(useViewerSource.getState().instances[PATH]?.view.currentLine).toBe(0)

    await act(async () => { await flush() })
    expect(typeof settle).toBe('function')
    expect(useViewerSource.getState().instances[PATH]?.file).toBeNull()
    expect(useViewerSource.getState().instances[PATH]?.view.currentLine).toBe(0)

    await act(async () => {
      settle?.({ success: true, content: 'a\nb\nc\nd\ne\nf\ng\nh\n', size: 16 })
      await flush()
    })
    expect(useViewerSource.getState().instances[PATH]?.file?.kind).toBe('code')
    expect(useViewerSource.getState().instances[PATH]?.view.currentLine).toBe(7)
  })

  it('不给行号就一格都不写 —— 「打开」与「打开并跳到第 n 行」是两句话', async () => {
    act(() => useFileOpenMode.setState({ mode: 'stage' }))
    await act(async () => { openFileInCurrentTarget(PATH); await flush() })
    expect(useViewerSource.getState().instances[PATH]?.view.currentLine).toBe(0)
  })

  it('读失败也照落 —— 查看器画的是它自己那句人话,跳行在没有行的面上是恒等操作', async () => {
    act(() => useFileOpenMode.setState({ mode: 'stage' }))
    await act(async () => { openFileInCurrentTarget(PATH, 7); await flush() })
    expect(useViewerSource.getState().instances[PATH]?.file?.kind).toBe('error')
    expect(useViewerSource.getState().instances[PATH]?.view.currentLine).toBe(7)
  })
})

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function sideOf(mode: 'edge-bottom' | 'edge-left' | 'edge-right') {
  return mode.slice('edge-'.length) as 'bottom' | 'left' | 'right'
}

function tabsOf(region: string) {
  return leavesOf(wb().regions[region]).flatMap((leaf) => leaf.tabs.map(refId))
}
