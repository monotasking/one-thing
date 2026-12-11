import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MusicPanel } from '../MusicPanel'
import { enterSessionInWorkbench } from '../session-open'
import { FocusDispatchHarness } from '../../test/focus-harness'
import { configureMusicPort } from '../../data/music-port'
import type { MusicPort, MusicResourceEvent } from '../../data/music-port'
import { resetMusicSource } from '../../data/music-source'
import { musicPetActivity } from '../music/pet-activity'
import { useStageStore } from '../../stage/store'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'

vi.mock('../session-open', () => ({ enterSessionInWorkbench: vi.fn(() => null) }))


type ReadTable = Record<string, unknown>

interface FakeMusic {
  port: MusicPort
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
  queueLength: 3,
  currentIndex: 0,
}

const BRIEF_ON = { active: true, intent: '下雨天', programmeLength: 2, canResume: true, volume: 42 }
const BRIEF_OFF = { active: false, intent: '', programmeLength: 0, canResume: false }

function makeFake(table: ReadTable): FakeMusic {
  const fake: FakeMusic = {
    dos: [],
    listeners: [],
    table,
    outcome: { kind: 'ok', text: 'done' },
    port: undefined as unknown as MusicPort,
  }
  fake.port = {
    ready: async () => undefined,
    read: async (ref, name): Promise<ResourceReadView> => {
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

function tableWith(brief: unknown): ReadTable {
  return {
    'music:radio#brief': brief,
    'music:radio#programme': {
      entries: [
        { encryptedId: 'A1', title: '雨棚下 - 旧电扇' },
        { encryptedId: 'A2', title: '慢车 - 林间录音' },
      ],
      onDeck: '可惜没如果 - 林俊杰',
    },
    'music:player#nowPlaying': NOW_PLAYING,
    'music:player#lyrics': null,
    'music:radio#hostLog': { rows: [], absent: true, truncated: false },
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
const resizeCallbacks: Array<() => void> = []

class FakeResizeObserver {
  constructor(callback: () => void) {
    resizeCallbacks.push(callback)
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

async function mount(table: ReadTable = tableWith(BRIEF_ON)) {
  fake = makeFake(table)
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

async function type(words: string) {
  const input = await screen.findByTestId('music-host-input')
  await act(async () => {
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: words } })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return input
}

async function pressEnter() {
  const input = await screen.findByTestId('music-host-input')
  await act(async () => {
    fireEvent.submit(input.closest('form') as HTMLFormElement)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  resetMusicSource()
  panelWidth = 620
  resizeCallbacks.length = 0
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.testid === 'music-panel' ? panelWidth : 0
    },
  })
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
})

afterEach(() => {
  cleanup()
  configureMusicPort(undefined)
  resetMusicSource()
  vi.useRealTimers()
})

async function openTalk() {
  const pet = await screen.findByTestId('pet-button')
  await act(async () => {
    pet.focus()
    fireEvent.click(pet)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('跟黑豆说话(09-19 点黑豆开出一格输入框;09-27 起那一格是主持人抽屉的底栏,§16)', () => {
  it('控制栏里没有「说话」了', async () => {
    await mount()
    expect(screen.queryByTestId('music-talk')).toBeNull()
  })

  it('关着也有「说话」:占位问今晚想听什么', async () => {
    await mount(tableWith(BRIEF_OFF))
    await openTalk()
    expect(screen.getByTestId('music-host-input').getAttribute('placeholder')).toBe('想听什么？')
  })

  it('开着:占位是跟黑豆说点什么', async () => {
    await mount()
    await openTalk()
    expect(screen.getByTestId('music-host-input').getAttribute('placeholder')).toBe('和黑豆说点什么')
  })

  it('开着:回车发一次且只发一次(music:radio 上的 tell);抽屉不收 —— 记录流要看他回什么', async () => {
    await mount()
    await openTalk()
    await type('换个心情,别太吵')
    await pressEnter()
    expect(fake.dos).toEqual([{ ref: 'music:radio', op: 'tell', params: { text: '换个心情,别太吵' } }])
    expect(screen.getByTestId('music-host')).toBeTruthy()
    expect((screen.getByTestId('music-host-input') as HTMLInputElement).value).toBe('')
  })

  it('关着:说的那句话就是开台的意图 → do(music:radio, open)', async () => {
    await mount(tableWith(BRIEF_OFF))
    await openTalk()
    await type('下雨天,安静点的')
    await pressEnter()
    expect(fake.dos).toEqual([{ ref: 'music:radio', op: 'open', params: { intent: '下雨天,安静点的' } }])
  })

  it('空话不发,框还开着', async () => {
    await mount()
    await openTalk()
    await type('   ')
    await pressEnter()
    expect(fake.dos).toHaveLength(0)
    expect(screen.getByTestId('music-host-input')).toBeTruthy()
  })

  it('Esc:抽屉收起,一发都不发', async () => {
    await mount()
    await openTalk()
    const input = await type('算了')
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Escape' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('music-host')).toBeNull()
    expect(fake.dos).toHaveLength(0)
  })

  it('点开了不嘀咕:浮层开着还在头顶冒一句是两个人抢着说', async () => {
    await mount()
    await openTalk()
    expect(screen.queryByTestId('pet-bubble-text')).toBeNull()
  })

  it('「看他在做什么」退役:有他的会话也不往工作台里开,点黑豆只拉开抽屉', async () => {
    await mount(tableWith({ ...BRIEF_ON, hostSessionId: 'dj-session-1' }))
    await openTalk()
    expect(screen.getByTestId('music-host')).toBeTruthy()
    expect(screen.queryByTestId('pet-menu')).toBeNull()
    expect(screen.queryByTestId('pet-menu-session')).toBeNull()
    expect(enterSessionInWorkbench).not.toHaveBeenCalled()
  })

  it('发送失败:错话在唱片上方就地一行、抽屉底栏那一行也是它(后端原话),字还回框里', async () => {
    await mount()
    fake.outcome = { kind: 'denied', reason: '电台没开' }
    await openTalk()
    await type('慢一点')
    await pressEnter()
    expect((await screen.findByTestId('music-backend-error')).textContent).toBe('电台没开')
    expect(screen.getByTestId('music-host-talk-error').textContent).toBe('电台没开')
    expect((screen.getByTestId('music-host-input') as HTMLInputElement).value).toBe('慢一点')
  })

  it('打字时黑豆 listening;发出去之后 busy,他回了就回到该在的姿势', async () => {
    await mount()
    const pet = () => screen.getByTestId('pet-button')
    await openTalk()
    await type('慢一点')
    expect(pet().dataset.pose).toBe('listening')

    await pressEnter()
    expect(pet().dataset.pose).toBe('busy')

    await act(async () => {
      for (const listener of [...fake.listeners]) {
        listener({ ref: 'music:radio', event: 'hostReplied', payload: { text: '好。', say: '好。' } })
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(pet().dataset.pose).not.toBe('busy')
  })

  it('60s 没回也自己回到该在的姿势,无提示', async () => {
    vi.useFakeTimers()
    fake = makeFake(tableWith(BRIEF_ON))
    configureMusicPort(fake.port)
    render(
      <>
        <FocusDispatchHarness />
        <MusicPanel />
      </>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('pet-button'))
      await vi.advanceTimersByTimeAsync(0)
    })
    const input = screen.getByTestId('music-host-input')
    await act(async () => {
      fireEvent.change(input, { target: { value: '在吗' } })
      fireEvent.submit(input.closest('form') as HTMLFormElement)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByTestId('pet-button').dataset.pose).toBe('busy')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(screen.getByTestId('pet-button').dataset.pose).not.toBe('busy')
    expect(screen.queryByTestId('music-backend-error')).toBeNull()
  })
})

describe('musicPetActivity —— 等他回话那一行', () => {
  it('等着他回话 = busy,压过「电台关着」与「没歌」', () => {
    expect(musicPetActivity({ brief: BRIEF_OFF, awaitingHost: true })).toBe('busy')
    expect(musicPetActivity({ brief: BRIEF_ON, awaitingHost: true })).toBe('busy')
  })

  it('后端报错仍然赢过它:装作在翻唱片是撒谎', () => {
    expect(musicPetActivity({ brief: BRIEF_ON, awaitingHost: true, nowError: '播放器没起来' })).toBe('fault')
  })

  it('没在等他的时候这一行不存在(原来那几行逐字不变)', () => {
    expect(musicPetActivity({ brief: BRIEF_OFF })).toBe('off')
    expect(musicPetActivity({ brief: BRIEF_ON, nowPlaying: { ...NOW_PLAYING } })).toMatchObject({ kind: 'rhythm' })
  })
})
