import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MusicPanel } from '../MusicPanel'
import { FocusDispatchHarness } from '../../test/focus-harness'
import { configureMusicPort } from '../../data/music-port'
import type { MusicPort, MusicResourceEvent } from '../../data/music-port'
import { resetMusicSource } from '../../data/music-source'
import { angleForSide, deckGeometry, needleAt } from '../music/record-geometry'
import { useStageStore } from '../../stage/store'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'


type ReadTable = Record<string, unknown>

interface FakeMusic {
  port: MusicPort
  reads: Array<{ ref: string; name: string }>
  dos: Array<{ ref: string; op: string; params: Record<string, unknown> | undefined }>
  listeners: Array<(event: MusicResourceEvent) => void>
  table: ReadTable
  outcome: ResourceOutcomeView
  hold?: { release: () => void }
}

const NOW_PLAYING = {
  playing: true,
  status: 'playing' as const,
  title: '可惜没如果 - 林俊杰',
  position: 61,
  duration: 298,
  progress: '1:01 / 4:58',
  queueLength: 3,
  currentIndex: 0,
}

const BRIEF_ON = {
  active: true,
  intent: '下雨天,安静的中文民谣',
  programmeLength: 2,
  canResume: true,
  volume: 42,
}

const BRIEF_OFF = { active: false, intent: '', programmeLength: 0, canResume: false }

function makeFake(table: ReadTable): FakeMusic {
  const fake: FakeMusic = {
    reads: [],
    dos: [],
    listeners: [],
    table,
    outcome: { kind: 'ok', text: 'done' },
    port: undefined as unknown as MusicPort,
  }
  fake.port = {
    ready: async () => undefined,
    read: async (ref, name): Promise<ResourceReadView> => {
      fake.reads.push({ ref, name })
      const key = `${ref}#${name}`
      if (!(key in fake.table)) return { kind: 'denied', reason: `no ${key}` }
      return { kind: 'ok', value: fake.table[key] }
    },
    do: async (ref, op, params): Promise<ResourceOutcomeView> => {
      fake.dos.push({ ref, op, params })
      if (fake.hold) {
        await new Promise<void>((resolve) => {
          fake.hold = { release: resolve }
        })
      }
      return fake.outcome
    },
    onResourceEvent: (_prefix, callback) => {
      fake.listeners.push(callback)
      return () => {
        const at = fake.listeners.indexOf(callback)
        if (at >= 0) fake.listeners.splice(at, 1)
      }
    },
  }
  return fake
}

function fullTable(): ReadTable {
  return {
    'music:radio#brief': BRIEF_ON,
    'music:radio#programme': {
      entries: [
        { encryptedId: 'a', title: '第一首', note: '点歌' },
        { encryptedId: 'b', title: '第二首' },
      ],
      onDeck: '可惜没如果 - 林俊杰',
    },
    'music:player#nowPlaying': NOW_PLAYING,
    'music:player#lyrics': null,
    'music:provider#state': {
      setupStage: 'ready',
      configured: true,
      loggedIn: true,
      playerBackend: 'ncm',
      source: 'daily',
    },
  }
}

let fake: FakeMusic

let panelWidth = 620
const deckWidth = () => panelWidth - 24
const deckHeight = () => (panelWidth >= 900 ? 380 : 300)
const resizeCallbacks: Array<() => void> = []

class FakeResizeObserver {
  constructor(callback: () => void) {
    resizeCallbacks.push(callback)
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

async function resizePanel(width: number) {
  panelWidth = width
  await act(async () => {
    for (const callback of [...resizeCallbacks]) callback()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
}

async function openPlaylist() {
  const button = await screen.findByTestId('music-playlist-toggle')
  await act(async () => {
    button.focus()
    fireEvent.click(button)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function pokePet() {
  const pet = await screen.findByTestId('pet-button')
  await act(async () => {
    pet.focus()
    fireEvent.click(pet)
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

async function mount(table: ReadTable = fullTable(), prepare?: (fake: FakeMusic) => void) {
  fake = makeFake(table)
  prepare?.(fake)
  configureMusicPort(fake.port)
  const view = render(
    <>
      
      <FocusDispatchHarness />
      <MusicPanel />
    </>,
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return view
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  resetMusicSource()
  panelWidth = 620
  resizeCallbacks.length = 0
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset.testid === 'music-panel') return panelWidth
      if (this.dataset.testid === 'music-deck') return deckWidth()
      return 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.testid === 'music-deck' ? deckHeight() : 0
    },
  })
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
})

afterEach(() => {
  cleanup()
  resetMusicSource()
  configureMusicPort(undefined)
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
})

describe('首载:五条读数,五个地址', () => {
  it('问的是自述里那五条,一条不多一条不少', async () => {
    await mount()
    await waitFor(() => expect(fake.reads.length).toBeGreaterThanOrEqual(5))
    expect(fake.reads.map((r) => `${r.ref}#${r.name}`).sort()).toEqual([
      'music:player#lyrics',
      'music:player#nowPlaying',
      'music:provider#state',
      'music:radio#brief',
      'music:radio#programme',
    ])
  })

  it('读回来的东西上了屏', async () => {
    await mount()
    await waitFor(() => expect(screen.getByTestId('music-now-title').textContent).toBe('可惜没如果'))
    expect(screen.queryByTestId('music-programme')).toBeNull()
    await openPlaylist()
    expect(screen.getByText('第一首')).toBeTruthy()
    expect(screen.getByTestId('music-programme')).toBeTruthy()
  })
})

describe('每颗钮发出去的是那一条 do', () => {
  const TABLE: Array<[string, string, string, Record<string, unknown>]> = [
    ['music-play', 'music:player', 'pause', {}],
    ['music-next', 'music:player', 'next', {}],
    ['music-like', 'music:player', 'like', {}],
  ]

  for (const [testId, ref, op, params] of TABLE) {
    it(`${testId} → do(${ref}, ${op})`, async () => {
      await mount()
      await screen.findByTestId(testId)
      await act(async () => {
        fireEvent.click(screen.getByTestId(testId))
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(fake.dos).toEqual([{ ref, op, params }])
    })
  }

  it('关台住在抽屉的檐上,只有一颗 → do(music:radio, radioStop)', async () => {
    await mount()
    await openPlaylist()
    await act(async () => {
      fireEvent.click(await screen.findByTestId('music-radio-close'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([{ ref: 'music:radio', op: 'radioStop', params: {} }])
  })

  it('点歌带着歌名', async () => {
    await mount()
    await openPlaylist()
    const input = await screen.findByTestId('music-song')
    fireEvent.change(input, { target: { value: '晴天 周杰伦' } })
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-request'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([
      { ref: 'music:radio', op: 'request', params: { song: '晴天 周杰伦' } },
    ])
  })
})

describe('就地更新(律①)', () => {
  it('按了暂停,`do` 还没回来,那颗钮已经变成「播放」', async () => {
    await mount()
    await screen.findByTestId('music-play')
    expect(screen.getByTestId('music-play').getAttribute('aria-label')).toBe('暂停')

    fake.hold = { release: () => undefined }
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-play'))
    })
    expect(screen.getByTestId('music-play').getAttribute('aria-label')).toBe('播放')
    await act(async () => {
      fake.hold?.release()
      fake.hold = undefined
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  })
})

describe('事件到了要重拉', () => {
  it('nowPlayingChanged 一到,nowPlaying 那一格重问一次;标签上换成新歌名', async () => {
    await mount()
    await waitFor(() => expect(fake.reads.length).toBeGreaterThanOrEqual(5))
    const before = fake.reads.filter((r) => r.name === 'nowPlaying').length

    fake.table['music:player#nowPlaying'] = { ...NOW_PLAYING, title: '晴天 - 周杰伦' }
    await act(async () => {
      for (const listener of [...fake.listeners]) {
        listener({ ref: 'music:player', event: 'nowPlayingChanged', payload: {} })
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    await waitFor(() =>
      expect(fake.reads.filter((r) => r.name === 'nowPlaying').length).toBeGreaterThan(before),
    )
    await waitFor(() => expect(screen.getByTestId('music-now-title').textContent).toBe('晴天'))
  })
})

describe('歌词三态(09-18 报障:「歌曲开始播放了,然后显示没歌词,歌词过了一会出来了」)', () => {
  const lines = [{ at: 12, text: '第一句' }, { at: 40, text: '第二句' }]

  it('手上那份歌词是上一首的 → 「正在取歌词」,不说「没有」;lyricsChanged 一到 → 这一首的行上屏', async () => {
    const table = fullTable()
    table['music:player#lyrics'] = { title: '上一首 - 谁', lines: [] }
    await mount(table)
    expect(screen.getByTestId('music-lyrics-loading').textContent).toBe('正在加载歌词')
    expect(screen.queryByTestId('music-lyrics-empty')).toBeNull()

    fake.table['music:player#lyrics'] = { title: NOW_PLAYING.title, lines }
    await act(async () => {
      for (const listener of [...fake.listeners]) {
        listener({ ref: 'music:player', event: 'lyricsChanged', payload: { title: NOW_PLAYING.title, lineCount: 2 } })
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await screen.findByText('第二句')
    expect(screen.queryByTestId('music-lyrics-loading')).toBeNull()
  })

  it('这一首的、没有行 → 「这首没有歌词。」;这一首的、failed → 「歌词没取到。」', async () => {
    const empty = fullTable()
    empty['music:player#lyrics'] = { title: NOW_PLAYING.title, lines: [] }
    await mount(empty)
    expect(screen.getByTestId('music-lyrics-empty').textContent).toBe('暂无歌词')
    cleanup()
    resetMusicSource()

    const failed = fullTable()
    failed['music:player#lyrics'] = { title: NOW_PLAYING.title, lines: [], failed: true }
    await mount(failed)
    expect(screen.getByTestId('music-lyrics-failed').textContent).toBe('歌词加载失败')
  })
})

describe('没有下一首、DJ 在补歌单:交给黑豆(09-18 用户:「这个状态交给 pet 啊」)', () => {
  const refillingTable = (): ReadTable => ({
    ...fullTable(),
    'music:radio#brief': { ...BRIEF_ON, djWorking: true },
    'music:radio#programme': { entries: [], onDeck: NOW_PLAYING.title },
  })

  it('在放着最后一首、节目单空 → 黑豆在翻(busy),面板上没有一行字', async () => {
    await mount(refillingTable())
    await waitFor(() => expect(screen.getByTestId('pet-rig').dataset.pose).toBe('busy'))
    expect(screen.queryByTestId('music-backend-error')).toBeNull()
    expect(screen.queryByTestId('pet-bubble-text')).toBeNull()
  })

  it('从有歌排着变成空了 → 他嘀咕一句(刚进这一态)', async () => {
    await mount()
    expect(screen.queryByTestId('pet-bubble-text')).toBeNull()
    fake.table['music:radio#brief'] = { ...BRIEF_ON, djWorking: true }
    fake.table['music:radio#programme'] = { entries: [], onDeck: NOW_PLAYING.title }
    await act(async () => {
      for (const listener of [...fake.listeners]) {
        listener({ ref: 'music:radio', event: 'radioOpened', payload: { intent: 'x' } })
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(screen.getByTestId('pet-bubble-text').textContent).not.toBe(''))
  })

  it('这时按 ⏭:照样发出去(记口味),回执 ok,不出错话;黑豆嘀咕一句', async () => {
    await mount(refillingTable())
    fake.outcome = { kind: 'ok', text: '下一首还没排好:DJ 正在补节目单,这首先放着' }
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-next'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([{ ref: 'music:player', op: 'next', params: {} }])
    expect(screen.queryByTestId('music-backend-error')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('pet-bubble-text').textContent).not.toBe(''))
  })
})

describe('错误就地一行', () => {
  it('do 回 failed,唱片上方多一行原话,零 Toast', async () => {
    await mount()
    await screen.findByTestId('music-play')
    fake.outcome = { kind: 'failed', error: { name: 'MusicCommandFailedError', message: '播放器没起来' } }
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-play'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const line = await screen.findByTestId('music-backend-error')
    expect(line.textContent).toBe('播放器没起来')
  })

  it('failed 之后乐观补丁回滚 —— 屏幕上不留一张后端没认下的牌', async () => {
    await mount()
    await screen.findByTestId('music-play')
    fake.outcome = { kind: 'denied', reason: '不行' }
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-play'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByTestId('music-play').getAttribute('aria-label')).toBe('暂停')
  })
})

describe('关着 / 没歌:唱片与那一行照样在,只换里面的字', () => {
  const offTable = (): ReadTable => ({
    ...fullTable(),
    'music:radio#brief': BRIEF_OFF,
    'music:radio#programme': { entries: [] },
    'music:player#nowPlaying': {
      playing: false,
      status: 'stopped',
      position: 0,
      queueLength: 0,
      currentIndex: 0,
    },
  })

  it('从没放过(09-19):标签「黑豆电台 · 关着」、问话 + 四枚心情块;时间 0:00;除了音量与播放列表都按不了', async () => {
    await mount(offTable())
    expect(screen.getByTestId('music-label').textContent).toContain('黑豆电台')
    expect(screen.getByTestId('music-label').textContent).toContain('未开启')
    expect(screen.getByTestId('music-invite').textContent).toContain('想听什么？')
    expect(screen.getAllByRole('button').filter((b) => b.dataset.testid?.startsWith('music-mood-'))).toHaveLength(4)
    const clocks = screen.getByTestId('music-row').textContent ?? ''
    expect(clocks.match(/0:00/g)?.length).toBe(2)
    expect((screen.getByTestId('music-play') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('music-next') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('music-like') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('music-playlist-toggle')).not.toHaveProperty('disabled', true)
    expect(screen.getByTestId('music-volume').getAttribute('aria-disabled')).not.toBe('true')
  })

  it('上次放到一半(09-19「播放状态找上次播放的状态」):画那一首、停在那一秒;⏯ = 接着放(radioResume),⏭ ♥ 按不了', async () => {
    await mount({
      ...offTable(),
      'music:radio#brief': { ...BRIEF_OFF, canResume: true, lastPlayed: { title: '柔软 - 房东的猫', position: 102, durationS: 195 } },
    })
    expect(screen.getByTestId('music-now-title').textContent).toBe('柔软')
    const row = screen.getByTestId('music-row').textContent ?? ''
    expect(row).toContain('1:42')
    expect(row).toContain('3:15')
    const play = screen.getByTestId('music-play') as HTMLButtonElement
    expect(play.disabled).toBe(false)
    expect(play.getAttribute('aria-label')).toBe('继续播放')
    expect((screen.getByTestId('music-next') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('music-like') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByTestId('music-lyrics-loading')).toBeNull()
    await act(async () => {
      fireEvent.click(play)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([{ ref: 'music:radio', op: 'radioResume', params: {} }])
  })

  it('音量杆:松手 → do(music:player, volume, {level})', async () => {
    await mount()
    const slider = screen.getByTestId('music-volume')
    await act(async () => {
      fireEvent.keyDown(slider, { key: 'ArrowRight' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos.some((d) => d.op === 'volume')).toBe(true)
  })

  it('关着:按一枚心情块 = 以那一整句意图开台(块上只印两个字)', async () => {
    await mount(offTable())
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-mood-rain'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([{ ref: 'music:radio', op: 'open', params: { intent: '下雨天,安静点的' } }])
  })

  it('电台开着但播放器没在跑:⏯ 走 radio-resume', async () => {
    const table = fullTable()
    table['music:player#nowPlaying'] = {
      playing: false,
      status: 'stopped',
      position: 0,
      queueLength: 0,
      currentIndex: 0,
    }
    await mount(table)
    const play = await screen.findByTestId('music-play')
    expect(play.getAttribute('aria-label')).toBe('播放')
    await act(async () => {
      fireEvent.click(play)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([{ ref: 'music:radio', op: 'radioResume', params: {} }])
  })

  it('电台关着但播放器自己在放:⏯ 只听播放器的(暂停,不是开台)', async () => {
    const table = fullTable()
    table['music:radio#brief'] = BRIEF_OFF
    await mount(table)
    expect(screen.getByTestId('music-play').getAttribute('aria-label')).toBe('暂停')
    expect(screen.queryByTestId('music-side')).toBeNull()
  })

  it('四种状态下唱片面与那一行都是同一对节点(零重挂)', async () => {
    await mount()
    const deck = screen.getByTestId('music-deck')
    const row = screen.getByTestId('music-row')
    fake.table['music:player#nowPlaying'] = {
      playing: false,
      status: 'stopped',
      position: 0,
      queueLength: 0,
      currentIndex: 0,
    }
    fake.table['music:radio#brief'] = BRIEF_OFF
    await act(async () => {
      for (const listener of [...fake.listeners]) listener({ ref: 'music:radio', event: 'radioClosed', payload: {} })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(screen.getByTestId('music-play').getAttribute('aria-label')).toBe('开启电台'))
    expect(screen.getByTestId('music-deck')).toBe(deck)
    expect(screen.getByTestId('music-row')).toBe(row)
  })
})

describe('拆卸', () => {
  it('resetMusicSource(HMR dispose 走的那一口)真的退订', async () => {
    await mount()
    await waitFor(() => expect(fake.listeners.length).toBe(1))
    act(() => {
      resetMusicSource()
    })
    expect(fake.listeners.length).toBe(0)
  })
})

describe('按钮那一行:操作不许有两个意思', () => {
  it('电台开着时 ⏭ 说出后端真做的事', async () => {
    await mount()
    expect((await screen.findByTestId('music-next')).getAttribute('aria-label')).toBe('跳过')
  })

  it('♥ 一次性:成功后停用并改名「已收藏到网易云」', async () => {
    await mount()
    await act(async () => {
      fireEvent.click(await screen.findByTestId('music-like'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const like = screen.getByTestId('music-like')
    expect(like.getAttribute('aria-label')).toBe('已收藏')
    expect((like as HTMLButtonElement).disabled).toBe(true)
  })

  it('串联单「⋯」开的菜单:拿掉 → programmeAction remove,行当场消失', async () => {
    await mount()
    await openPlaylist()
    fireEvent.click(await screen.findByTestId('music-entry-more:a'))
    fake.hold = { release: () => undefined }
    await act(async () => {
      fireEvent.click(await screen.findByText('移除'))
    })
    expect(fake.dos).toEqual([
      { ref: 'music:radio', op: 'programmeAction', params: { action: { encryptedId: 'a', kind: 'remove' } } },
    ])
    expect(screen.getByTestId('music-programme').textContent).not.toContain('第一首')
    await act(async () => {
      fake.hold?.release()
      fake.hold = undefined
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  })

  it('右键一行开的是同一张菜单;第一行「提到下一首」停用', async () => {
    await mount()
    await openPlaylist()
    const row = (await screen.findByText('第一首')).closest('li')
    expect(row).toBeTruthy()
    fireEvent.contextMenu(row as HTMLElement)
    const promote = await screen.findByText('下一首播放')
    expect((promote.closest('button') as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('串联单:拖拽换序', () => {
  const ROW_H = 40
  const rect = (top: number, height: number): DOMRect =>
    ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 100,
      width: 100,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect

  const rowsOf = (list: Element) => Array.from(list.querySelectorAll<HTMLElement>('[data-list-reorder-item]'))

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-list-reorder')) return rect(0, ROW_H * rowsOf(this).length)
      if (this.hasAttribute('data-list-reorder-item')) {
        const list = this.closest('[data-list-reorder]')
        const at = list ? rowsOf(list).indexOf(this) : -1
        return rect(at < 0 ? 0 : at * ROW_H, ROW_H)
      }
      return rect(0, 0)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const pointer = (type: string, y: number) =>
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: y })

  async function dragDown(entryId: string) {
    const handle = await screen.findByTestId(`music-entry-drag:${entryId}`)
    await act(async () => {
      handle.dispatchEvent(pointer('pointerdown', 10))
      handle.dispatchEvent(pointer('pointermove', 60))
      handle.dispatchEvent(pointer('pointerup', 60))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }

  async function release() {
    await act(async () => {
      fake.hold?.release()
      fake.hold = undefined
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }

  const titles = () =>
    Array.from(screen.getByTestId('music-programme').querySelectorAll('li')).map((li) =>
      li.getAttribute('data-music-entry'),
    )

  it('拖完发的是 move,`toIndex` 是最终位置;行当场就换了(乐观补丁)', async () => {
    await mount()
    await openPlaylist()
    fake.hold = { release: () => undefined }
    await dragDown('a')
    expect(fake.dos).toEqual([
      { ref: 'music:radio', op: 'programmeAction', params: { action: { kind: 'move', encryptedId: 'a', toIndex: 1 } } },
    ])
    expect(titles()).toEqual(['b', 'a'])
    await release()
  })

  it('后端不认就回滚 —— 屏幕上不留一张后端没认下的牌', async () => {
    await mount()
    await openPlaylist()
    fake.hold = { release: () => undefined }
    await dragDown('a')
    expect(titles()).toEqual(['b', 'a'])
    fake.outcome = { kind: 'failed', error: { name: 'MusicCommandFailedError', message: '挪不动' } }
    await release()
    expect(titles()).toEqual(['a', 'b'])
    expect((await screen.findByTestId('music-programme-error')).textContent).toBe('挪不动')
  })

  it('抽屉两档都拖得动(sheet 与 side 装的是同一件)', async () => {
    panelWidth = 360
    await mount()
    await openPlaylist()
    expect(screen.getByTestId('music-playlist').getAttribute('data-form')).toBe('sheet')
    await dragDown('a')
    expect(fake.dos).toHaveLength(1)

    await resizePanel(620)
    expect(screen.getByTestId('music-playlist').getAttribute('data-form')).toBe('side')
    fake.dos.length = 0
    await dragDown('a')
    expect(fake.dos).toEqual([
      { ref: 'music:radio', op: 'programmeAction', params: { action: { kind: 'move', encryptedId: 'a', toIndex: 1 } } },
    ])
  })

  it('键盘那条路同样落在这块面上:把手上按 ↓ 也发一条 move', async () => {
    await mount()
    await openPlaylist()
    await act(async () => {
      fireEvent.keyDown(await screen.findByTestId('music-entry-drag:a'), { key: 'ArrowDown' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([
      { ref: 'music:radio', op: 'programmeAction', params: { action: { kind: 'move', encryptedId: 'a', toIndex: 1 } } },
    ])
  })
})

describe('唱臂:这一圈里 = 跳到这一秒,后面那一圈 = 放那首', () => {
  const pointer = (type: string, x: number, y: number) =>
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: x, clientY: y })
  const at = (p: number) => {
    const g = deckGeometry(deckWidth(), deckHeight(), false)
    return needleAt(g, angleForSide(g, p))
  }
  const TOTAL = 298 + 210 + 210

  it('在这一圈里松手 → 一条 seek 到那一秒;拖动期间一发都不发', async () => {
    await mount()
    const grab = await screen.findByTestId('music-arm')
    const target = at(0.2)
    await act(async () => {
      grab.dispatchEvent(pointer('pointerdown', target.x, target.y))
      window.dispatchEvent(pointer('pointermove', target.x, target.y))
    })
    expect(fake.dos).toEqual([])
    await act(async () => {
      window.dispatchEvent(pointer('pointerup', target.x, target.y))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([{ ref: 'music:player', op: 'seek', params: { position: Math.round(0.2 * TOTAL) } }])
  })

  it('拖到最后那一圈松手 → 放那首:先提到第一位,再换歌', async () => {
    await mount()
    const grab = await screen.findByTestId('music-arm')
    const target = at(0.95)
    await act(async () => {
      grab.dispatchEvent(pointer('pointerdown', target.x, target.y))
      window.dispatchEvent(pointer('pointermove', target.x, target.y))
      window.dispatchEvent(pointer('pointerup', target.x, target.y))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() =>
      expect(fake.dos).toEqual([
        { ref: 'music:radio', op: 'programmeAction', params: { action: { kind: 'promote', encryptedId: 'b' } } },
        { ref: 'music:player', op: 'next', params: {} },
      ]),
    )
  })

  it('指针被系统收走 = 这一下不算,什么都不发', async () => {
    await mount()
    const grab = await screen.findByTestId('music-arm')
    const target = at(0.3)
    await act(async () => {
      grab.dispatchEvent(pointer('pointerdown', target.x, target.y))
      window.dispatchEvent(pointer('pointermove', target.x, target.y))
      window.dispatchEvent(pointer('pointercancel', target.x, target.y))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([])
  })

  it('点歌词里的一句 → seek 到那一句', async () => {
    const table = fullTable()
    table['music:player#lyrics'] = { title: NOW_PLAYING.title, lines: [{ at: 12, text: '第一句' }, { at: 40, text: '第二句' }] }
    await mount(table)
    await act(async () => {
      fireEvent.click(await screen.findByText('第二句'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos).toEqual([{ ref: 'music:player', op: 'seek', params: { position: 40 } }])
  })

  it('♥ 成功 → 黑豆冒爱心', async () => {
    await mount()
    await act(async () => {
      fireEvent.click(await screen.findByTestId('music-like'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(screen.getByTestId('pet-rig').dataset.oneShot).toBe('love'))
  })

  it('♥ 被拒 → 黑豆不冒爱心', async () => {
    await mount()
    fake.outcome = { kind: 'denied', reason: '没登录' }
    await act(async () => {
      fireEvent.click(await screen.findByTestId('music-like'))
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(screen.getByTestId('pet-rig').dataset.oneShot).toBeUndefined()
  })
})

describe('v8 整面:一块唱片 + 一行按钮', () => {
  const esc = () => fireEvent.keyDown(window, { key: 'Escape' })

  it('没有歌词钮;歌词一直在唱片旁边;宽面板只是 data-wide', async () => {
    await mount()
    expect(screen.queryByTestId('music-lyrics-toggle')).toBeNull()
    expect(screen.getByTestId('music-lyrics')).toBeTruthy()
    expect(screen.getByTestId('music-deck').dataset.wide).toBeUndefined()
    await resizePanel(1040)
    await waitFor(() => expect(screen.getByTestId('music-deck').dataset.wide).toBe('true'))
    expect(screen.getByTestId('music-lyrics')).toBeTruthy()
  })

  it('标签上印着歌名与歌手,还有这是第几面第几首', async () => {
    const table = fullTable()
    table['music:radio#brief'] = {
      ...BRIEF_ON,
      recent: [
        { title: NOW_PLAYING.title, at: '2026-09-18T12:10:00Z' },
        { title: '慢车 - 林间录音', at: '2026-09-18T12:05:00Z' },
      ],
    }
    await mount(table)
    expect(screen.getByTestId('music-now-title').textContent).toBe('可惜没如果')
    expect(screen.getByTestId('music-label').textContent).toContain('林俊杰')
    expect(screen.getByTestId('music-side').textContent).toBe('A 面 · 2 / 4')
  })

  it('抽屉:那颗钮开 / 关,关掉时焦点结构性地回到它身上', async () => {
    await mount()
    const button = await screen.findByTestId('music-playlist-toggle')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('music-playlist')).toBeNull()

    await openPlaylist()
    expect(screen.getByTestId('music-playlist')).toBeTruthy()
    expect(screen.getByTestId('music-playlist-toggle').getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(screen.getByTestId('music-playlist-close'))

    await act(async () => {
      fireEvent.click(screen.getByTestId('music-playlist-close'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('music-playlist')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('music-playlist-toggle'))
  })

  it('抽屉:点遮罩也关', async () => {
    await mount()
    await openPlaylist()
    await act(async () => {
      fireEvent.mouseDown(screen.getByTestId('music-playlist-scrim'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('music-playlist')).toBeNull()
  })

  it('抽屉两档:< 560 从底下升起,≥ 560 从右边滑出', async () => {
    panelWidth = 360
    await mount()
    await openPlaylist()
    expect(screen.getByTestId('music-playlist').getAttribute('data-form')).toBe('sheet')
    await resizePanel(620)
    expect(screen.getByTestId('music-playlist').getAttribute('data-form')).toBe('side')
    expect(screen.getByTestId('music-playlist-toggle').getAttribute('aria-expanded')).toBe('true')
  })

  it('Esc:点黑豆拉开主持人抽屉,焦点落在输入框、Esc 收起;播放列表抽屉开着先关抽屉;都没有不拦', async () => {
    await mount()
    await pokePet()
    expect(document.activeElement).toBe(screen.getByTestId('music-host-input'))
    await act(async () => {
      esc()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.queryByTestId('music-host')).toBeNull()
    expect(screen.queryByTestId('pet-menu')).toBeNull()

    await openPlaylist()
    await act(async () => {
      esc()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('music-playlist')).toBeNull()

    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => {
      window.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(false)
  })

  it('抽屉里:这一面在哪首之后结束画一条「翻面以后」;「放过的」默认收起,展开有喜欢 / 跳过', async () => {
    const table = fullTable()
    table['music:radio#brief'] = {
      ...BRIEF_ON,
      recent: [
        { title: NOW_PLAYING.title, at: '2026-09-18T12:20:00Z' },
        { title: '三 - 丙', at: '2026-09-18T12:15:00Z', durationS: 200, verdict: 'skip' },
        { title: '二 - 乙', at: '2026-09-18T12:10:00Z', durationS: 190, verdict: 'love' },
        { title: '一 - 甲', at: '2026-09-18T12:05:00Z' },
      ],
    }
    await mount(table)
    await openPlaylist()
    const line = await screen.findByTestId('music-flip-line')
    expect(line.nextElementSibling?.getAttribute('data-music-entry')).toBe('b')
    expect(screen.queryByTestId('music-history')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-history-toggle'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const history = screen.getByTestId('music-history')
    expect(history.querySelectorAll('li')).toHaveLength(3)
    expect(history.textContent).toContain('已跳过')
    expect(history.textContent).toContain('♥ 已收藏')
    expect(history.textContent).not.toContain('可惜没如果')
  })

  it('没歌:「播放列表」钮还在(歌单要够得着)', async () => {
    const table = fullTable()
    table['music:player#nowPlaying'] = {
      playing: false,
      status: 'stopped',
      position: 0,
      queueLength: 0,
      currentIndex: 0,
    }
    await mount(table)
    const toggle = await screen.findByTestId('music-playlist-toggle')
    await act(async () => {
      fireEvent.click(toggle)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByTestId('music-playlist')).toBeTruthy()
  })
})

describe('⏯:屏幕按人的意图走,后端追上来', () => {
  const label = () => screen.getByTestId('music-play').getAttribute('aria-label')
  const PAUSED_NOW = { ...NOW_PLAYING, playing: false, status: 'paused' as const }

  async function clickPlay() {
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-play'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
  async function pushNowPlayingChanged() {
    await act(async () => {
      for (const listener of [...fake.listeners]) listener({ ref: 'music:player', event: 'nowPlayingChanged', payload: {} } as never)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
  async function release() {
    await act(async () => {
      const held = fake.hold
      fake.hold = undefined
      held?.release()
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }

  it('暂停在路上时,一份「还在放」的旧读数到了:屏幕不跳回去,钮也不被按住', async () => {
    await mount()
    fake.hold = { release: () => undefined }
    await clickPlay()
    expect(label()).toBe('播放')
    expect((screen.getByTestId('music-play') as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByTestId('music-status-pill').dataset.kind).toBe('paused')

    await pushNowPlayingChanged()
    expect(label()).toBe('播放')
    expect(screen.getByTestId('music-status-pill').dataset.kind).toBe('paused')

    fake.table['music:player#nowPlaying'] = PAUSED_NOW
    await release()
    expect(label()).toBe('播放')
    expect(fake.dos.filter((d) => d.op === 'pause' || d.op === 'resume').map((d) => d.op)).toEqual(['pause'])
  })

  it('连点三下(暂停 / 播放 / 暂停):同一时刻只有一发在路上,最后停在最后那一下', async () => {
    await mount()
    fake.hold = { release: () => undefined }
    await clickPlay()
    await clickPlay()
    await clickPlay()
    expect(label()).toBe('播放')
    expect(fake.dos.filter((d) => d.op === 'pause' || d.op === 'resume')).toHaveLength(1)

    fake.table['music:player#nowPlaying'] = PAUSED_NOW
    await release()
    expect(fake.dos.filter((d) => d.op === 'pause' || d.op === 'resume').map((d) => d.op)).toEqual(['pause'])
    expect(label()).toBe('播放')
  })

  it('连点两下(暂停 / 播放):第一发回来之后补发一发播放,屏幕全程是最后那一下', async () => {
    await mount()
    fake.hold = { release: () => undefined }
    await clickPlay()
    await clickPlay()
    expect(label()).toBe('暂停')
    fake.table['music:player#nowPlaying'] = NOW_PLAYING
    await release()
    expect(fake.dos.filter((d) => d.op === 'pause' || d.op === 'resume').map((d) => d.op)).toEqual(['pause', 'resume'])
    expect(label()).toBe('暂停')
    await pushNowPlayingChanged()
    expect(label()).toBe('暂停')
    expect(screen.queryByTestId('music-backend-error')).toBeNull()
  })

  it('后端不认:屏幕回到播放器上一次的样子,错话就地一行', async () => {
    await mount()
    fake.outcome = { kind: 'failed', error: { message: '当前无播放进程' } } as ResourceOutcomeView
    await clickPlay()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(label()).toBe('暂停')
    expect(screen.getByTestId('music-backend-error').textContent).toBe('当前无播放进程')
  })

  it('后端说照做了、确认之后的读数却还在放:照读数画,并说一句「播放器没有照做」', async () => {
    await mount()
    await clickPlay()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(label()).toBe('暂停')
    expect(screen.getByTestId('music-backend-error').textContent).toBe('操作未生效，已恢复为当前播放状态。')
    fake.table['music:player#nowPlaying'] = PAUSED_NOW
    await clickPlay()
    expect(screen.queryByTestId('music-backend-error')).toBeNull()
  })
})

describe('主持人抽屉(§16:点黑豆 = 拉开;他的记录流 / 状态牌 / 说话)', () => {
  const HOST_LOG = {
    rows: [
      { kind: 'nudge', id: 'n1', at: 1, text: '叫他补歌单 · 22:10' },
      { kind: 'you', id: 'y1', at: 2, text: '来点周杰伦' },
      { kind: 'card', id: 'c1', at: 3, verb: 'search', label: '搜「周杰伦」', detail: '3 首,选了 Live 版', songs: ['晴天 (Live)', '七里香'] },
      { kind: 'card', id: 'c2', at: 4, verb: 'skip', label: '跳过「借我」', detail: '版权灰了', failed: true },
      { kind: 'host', id: 'h1', at: 5, text: '给你挑了晴天。' },
    ],
    absent: false,
    truncated: false,
  }
  const withLog = (log: unknown = HOST_LOG, brief: unknown = BRIEF_ON): ReadTable => ({
    ...fullTable(),
    'music:radio#brief': brief,
    'music:radio#hostLog': log,
  })
  const esc = () => fireEvent.keyDown(window, { key: 'Escape' })
  const fire = async (event: string, payload: unknown = {}) => {
    await act(async () => {
      for (const listener of [...fake.listeners]) listener({ ref: 'music:radio', event, payload })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
  const hostReads = () => fake.reads.filter((r) => r.ref === 'music:radio' && r.name === 'hostLog').length

  it('点黑豆:抽屉开,黑豆那颗钮 aria-expanded;面板开着时不去读记录流,开抽屉才读', async () => {
    await mount(withLog())
    expect(hostReads()).toBe(0)
    expect(screen.getByTestId('pet-button').getAttribute('aria-expanded')).toBe('false')
    await pokePet()
    expect(screen.getByTestId('music-host')).toBeTruthy()
    expect(screen.getByTestId('music-host').getAttribute('role')).toBe('dialog')
    expect(screen.getByTestId('pet-button').getAttribute('aria-expanded')).toBe('true')
    expect(hostReads()).toBe(1)
    expect(screen.queryByTestId('pet-menu')).toBeNull()
    expect(screen.queryByTestId('pet-menu-session')).toBeNull()
  })

  it('Esc 关抽屉,焦点结构性地回到黑豆;两只抽屉同一时刻只开一只', async () => {
    await mount(withLog())
    await pokePet()
    await act(async () => {
      esc()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.queryByTestId('music-host')).toBeNull()
    expect(screen.queryByTestId('music-playlist')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('pet-button'))

    await openPlaylist()
    expect(screen.getByTestId('music-playlist')).toBeTruthy()
    await pokePet()
    expect(screen.queryByTestId('music-playlist')).toBeNull()
    expect(screen.getByTestId('music-host')).toBeTruthy()
    await openPlaylist()
    expect(screen.queryByTestId('music-host')).toBeNull()
    expect(screen.getByTestId('music-playlist')).toBeTruthy()
  })

  it('四种行各按各的形画:你说的 / 叫他干活的 / 找歌卡(红点 + 歌名)/ 他说的,最新在底', async () => {
    await mount(withLog())
    await pokePet()
    const rows = screen.getAllByTestId('music-host-row')
    expect(rows.map((row) => row.dataset.kind)).toEqual(['nudge', 'you', 'card', 'card', 'host'])
    expect(rows[0].textContent).toBe('叫他补歌单 · 22:10')
    expect(rows[1].textContent).toContain('来点周杰伦')
    expect(rows[2].textContent).toContain('搜「周杰伦」')
    expect(rows[2].textContent).toContain('3 首,选了 Live 版')
    expect(rows[2].textContent).toContain('晴天 (Live)')
    expect(rows[2].textContent).toContain('七里香')
    expect(rows[2].querySelector('button')).toBeNull()
    expect(rows[3].dataset.failed).toBe('true')
    expect(rows[3].querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('没办成')
    expect(rows[4].textContent).toContain('给你挑了晴天。')
    expect(screen.queryByTestId('music-host-empty')).toBeNull()
    expect(screen.queryByTestId('music-host-truncated')).toBeNull()
  })

  it('他在干活:底部一行活的「在搜…」+ 三个点;檐上与唱机里的状态牌都是后端那一句', async () => {
    const brief = { ...BRIEF_ON, host: { working: true, doing: { kind: 'search', label: '在搜「周杰伦」' } } }
    await mount(withLog(HOST_LOG, brief))
    expect(screen.getByTestId('music-host-status').textContent).toBe('在搜「周杰伦」')
    await pokePet()
    expect(screen.getByTestId('music-host-live').textContent).toContain('在搜「周杰伦」')
    expect(screen.getByTestId('music-host-status-drawer').textContent).toBe('在搜「周杰伦」')

    const doing = { kind: 'lyric', label: '在翻歌词' }
    fake.table['music:radio#brief'] = { ...BRIEF_ON, host: { working: true, doing } }
    await fire('hostActivity', { working: true, doing })
    expect(screen.getByTestId('music-host-status-drawer').textContent).toBe('在翻歌词')
    expect(screen.getByTestId('music-host-live').textContent).toContain('在翻歌词')
  })

  it('在干活但说不出在干什么 → 在挑歌;不干活了活的那一行就没了', async () => {
    await mount(withLog(HOST_LOG, { ...BRIEF_ON, djWorking: true }))
    await pokePet()
    expect(screen.getByTestId('music-host-live').textContent).toContain('在挑歌')
    fake.table['music:radio#brief'] = BRIEF_ON
    await fire('hostActivity', { working: false })
    await waitFor(() => expect(screen.queryByTestId('music-host-live')).toBeNull())
    expect(screen.getByTestId('music-host-status-drawer').textContent).toBe('在放')
  })

  it('没聊过(absent、零行)→ 空态那一句;关台时檐上是「睡着」,占位是开台的问法', async () => {
    await mount(withLog({ rows: [], absent: true, truncated: false }, BRIEF_OFF))
    await pokePet()
    expect(screen.getByTestId('music-host-empty').textContent).toBe('还没聊过。说一句，或者开台让他挑歌。')
    expect(screen.getByTestId('music-host-status-drawer').textContent).toBe('睡着')
    expect(screen.getByTestId('music-host-input').getAttribute('placeholder')).toBe('想听什么？')
  })

  it('超量:只交尾部时顶上一行灰字「更早的没有摆出来」', async () => {
    await mount(withLog({ ...HOST_LOG, truncated: true }))
    await pokePet()
    const truncated = screen.getByTestId('music-host-truncated')
    expect(truncated.textContent).toBe('更早的没有摆出来')
    const log = screen.getByTestId('music-host-log')
    expect(truncated.compareDocumentPosition(screen.getAllByTestId('music-host-row')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(log.contains(truncated)).toBe(true)
  })

  it('读失败:一行原话 + 重试;重试成功后行上屏,错话撤掉', async () => {
    const table = fullTable()
    await mount(table)
    await pokePet()
    expect(screen.getByTestId('music-host-log-error').textContent).toContain('no music:radio#hostLog')
    expect(screen.getByTestId('music-host-status-drawer').textContent).toBe('在放')

    fake.table['music:radio#hostLog'] = HOST_LOG
    await act(async () => {
      fireEvent.click(screen.getByTestId('music-host-log-retry'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(screen.getAllByTestId('music-host-row')).toHaveLength(5))
    expect(screen.queryByTestId('music-host-log-error')).toBeNull()
  })

  it('骨架只在首载画一次:重拉(hostLogChanged)期间旧行留在屏上、同一批节点', async () => {
    let release: (() => void) | undefined
    await mount(withLog(), (f) => {
      const read = f.port.read
      f.port.read = async (ref, name, query) => {
        if (name === 'hostLog' && release === undefined) {
          await new Promise<void>((resolve) => {
            release = resolve
          })
        }
        return read(ref, name, query)
      }
    })
    await pokePet()
    expect(screen.getByTestId('music-host-skeleton')).toBeTruthy()
    expect(screen.getByTestId('music-host-log').getAttribute('aria-busy')).toBe('true')
    expect(screen.getByTestId('music-host-send').hasAttribute('disabled')).toBe(true)
    expect(document.activeElement).toBe(screen.getByTestId('music-host-input'))
    await act(async () => {
      release?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('music-host-skeleton')).toBeNull()
    const first = screen.getAllByTestId('music-host-row')[0]

    fake.table['music:radio#hostLog'] = {
      ...HOST_LOG,
      rows: [...HOST_LOG.rows, { kind: 'host', id: 'h2', at: 6, text: '下一首是七里香。' }],
    }
    let sawSkeleton = false
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="music-host-skeleton"]')) sawSkeleton = true
    })
    observer.observe(document.body, { childList: true, subtree: true })
    await fire('hostLogChanged')
    await waitFor(() => expect(screen.getAllByTestId('music-host-row')).toHaveLength(6))
    observer.disconnect()
    expect(sawSkeleton).toBe(false)
    expect(screen.getAllByTestId('music-host-row')[0]).toBe(first)
  })

  it('说一句:开台时发 tell,输入框清空、你的回执垫在底下;后端那一行到了回执撤掉(不重复)', async () => {
    await mount(withLog())
    await pokePet()
    const input = screen.getByTestId('music-host-input') as HTMLInputElement
    await act(async () => {
      fireEvent.change(input, { target: { value: '换点安静的' } })
    })
    await act(async () => {
      fireEvent.submit(input.closest('form') as HTMLFormElement)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos.at(-1)).toEqual({ ref: 'music:radio', op: 'tell', params: { text: '换点安静的' } })
    expect(input.value).toBe('')
    expect(screen.getByTestId('music-host-echo').textContent).toContain('换点安静的')

    fake.table['music:radio#hostLog'] = {
      ...HOST_LOG,
      rows: [...HOST_LOG.rows, { kind: 'you', id: 'y2', at: 7, text: '换点安静的' }],
    }
    await fire('hostLogChanged')
    await waitFor(() => expect(screen.getAllByTestId('music-host-row')).toHaveLength(6))
    expect(screen.queryByTestId('music-host-echo')).toBeNull()
  })

  it('关台时说的那一句是开台的意图(open),不是 tell', async () => {
    await mount(withLog({ rows: [], absent: true, truncated: false }, BRIEF_OFF))
    await pokePet()
    const input = screen.getByTestId('music-host-input') as HTMLInputElement
    await act(async () => {
      fireEvent.change(input, { target: { value: '下雨天的民谣' } })
    })
    await act(async () => {
      fireEvent.submit(input.closest('form') as HTMLFormElement)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos.at(-1)).toEqual({ ref: 'music:radio', op: 'open', params: { intent: '下雨天的民谣' } })
  })
})
