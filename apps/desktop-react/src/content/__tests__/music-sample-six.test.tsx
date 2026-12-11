import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MusicPanel } from '../MusicPanel'
import { ProgrammeSheet } from '../music/ProgrammeSheet'
import { FocusDispatchHarness } from '../../test/focus-harness'
import { configureMusicPort } from '../../data/music-port'
import type { MusicPort, MusicResourceEvent } from '../../data/music-port'
import { resetMusicSource, useMusicLive } from '../../data/music-source'
import { configurePetPort, resetPetSource } from '../../data/pet-source'
import type { ResourceEventFact, ResourcePort } from '../../data/resource-port'
import { useStageStore } from '../../stage/store'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'



type ReadTable = Record<string, unknown>

interface FakeMusic {
  port: MusicPort
  dos: Array<{ ref: string; op: string; params: Record<string, unknown> | undefined }>
  listeners: Array<(event: MusicResourceEvent) => void>
  table: ReadTable
  outcomes: Record<string, ResourceOutcomeView>
  held: Set<string>
}

function makeFake(table: ReadTable): FakeMusic {
  const fake: FakeMusic = {
    dos: [],
    listeners: [],
    table,
    outcomes: {},
    held: new Set(),
    port: undefined as unknown as MusicPort,
  }
  fake.port = {
    ready: async () => undefined,
    read: async (ref, name): Promise<ResourceReadView> => {
      const key = `${ref}#${name}`
      if (fake.held.has(key)) return new Promise<ResourceReadView>(() => undefined)
      if (!(key in fake.table)) return { kind: 'denied', reason: `no ${key}` }
      return { kind: 'ok', value: fake.table[key] }
    },
    do: async (ref, op, params): Promise<ResourceOutcomeView> => {
      fake.dos.push({ ref, op, params })
      return fake.outcomes[op] ?? { kind: 'ok', text: 'done' }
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

class FakePet implements ResourcePort {
  private listeners = new Set<(event: ResourceEventFact) => void>()
  ready = async (): Promise<void> => undefined
  read = async (_ref: string, name: string): Promise<ResourceReadView> =>
    name === 'current'
      ? { kind: 'ok', value: { pet: { id: 'heidou', name: '黑豆', rig: 'heidou-svg' }, speaking: false, utterances: [] } }
      : { kind: 'ok', value: { pets: [] } }
  do = async (): Promise<ResourceOutcomeView> => ({ kind: 'ok', text: 'done' })
  onResourceEvent = (_prefix: string, callback: (event: ResourceEventFact) => void): (() => void) => {
    this.listeners.add(callback)
    return () => this.listeners.delete(callback)
  }
  push(event: string, payload: unknown): void {
    for (const listener of this.listeners) listener({ ref: 'pet:current', event, payload })
  }
}

const NOW_PLAYING = {
  playing: true,
  status: 'playing' as const,
  title: '雨棚下 - 旧电扇',
  position: 61,
  duration: 200,
  queueLength: 3,
  currentIndex: 0,
}

const PROGRAMME = {
  entries: [
    { encryptedId: 'a', title: '凌晨便利店 - 霜降乐队', say: '接下来这一首,是他半夜写的。' },
    { encryptedId: 'b', title: '潮汐表 - 北岸电台' },
  ],
  onDeck: NOW_PLAYING.title,
}

const LYRICS = {
  title: NOW_PLAYING.title,
  lines: [
    { at: 0, text: '雨落在铁皮雨棚上' },
    { at: 20, text: '我们挤在同一块屋檐' },
    { at: 40, text: '公交车晚了十分钟' },
  ],
}

function fullTable(): ReadTable {
  return {
    'music:radio#brief': { active: true, intent: '下雨天', programmeLength: 2, canResume: true, volume: 40 },
    'music:radio#programme': PROGRAMME,
    'music:player#nowPlaying': NOW_PLAYING,
    'music:player#lyrics': LYRICS,
    'music:provider#state': { setupStage: 'ready', configured: true, loggedIn: true, playerBackend: 'mpv', source: 'daily' },
  }
}

let fake: FakeMusic
let pet: FakePet

function Live({ children }: { children: ReactNode }) {
  useMusicLive()
  return <>{children}</>
}

async function settle(ms = 0) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

async function mountSheet(table: ReadTable = fullTable(), props: Parameters<typeof ProgrammeSheet>[0] = {}) {
  fake = makeFake(table)
  configureMusicPort(fake.port)
  const view = render(
    <Live>
      <ProgrammeSheet {...props} />
    </Live>,
  )
  await settle()
  return view
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  resetMusicSource()
  resetPetSource()
  pet = new FakePet()
  configurePetPort(pet)
})

afterEach(() => {
  cleanup()
  resetMusicSource()
  resetPetSource()
  configureMusicPort(undefined)
  configurePetPort(undefined)
})


describe('§8.1 播放列表头上那一段', () => {
  it('有歌:画一行 —— 段头 +「正在播放」那一行', async () => {
    await mountSheet(fullTable(), { nowPlaying: NOW_PLAYING, position: 100 })
    const row = await screen.findByTestId('music-now-row')
    expect(row.textContent).toContain('雨棚下')
    expect(screen.getByText('正在播放')).toBeTruthy()
  })

  it('没歌:整段不画,连段头都没有(不留空段头)', async () => {
    await mountSheet(fullTable(), { nowPlaying: { ...NOW_PLAYING, title: undefined, playing: false } })
    expect(screen.queryByTestId('music-now-row')).toBeNull()
    expect(screen.queryByText('正在播放')).toBeNull()
  })

  it('那一行不可点:没有把手、没有 ⋯、也没有立即播放的三角', async () => {
    await mountSheet(fullTable(), { nowPlaying: NOW_PLAYING, position: 100 })
    const row = await screen.findByTestId('music-now-row')
    expect(row.querySelectorAll('button')).toHaveLength(0)
  })

  it('进度吃的是递进来的那个数(一半的时候占一半)', async () => {
    await mountSheet(fullTable(), { nowPlaying: NOW_PLAYING, position: 100 })
    const row = await screen.findByTestId('music-now-row')
    expect(screen.getByTestId('music-now-progress').style.width).toBe('50%')
    expect(row.contains(screen.getByTestId('music-now-progress'))).toBe(true)
  })

  it('抽屉里真的拿得到那一行 —— 音乐面把读数递到了节目单', async () => {
    fake = makeFake(fullTable())
    configureMusicPort(fake.port)
    render(
      <>
        <FocusDispatchHarness />
        <MusicPanel initialPlaylistOpen />
      </>,
    )
    await settle()
    expect(await screen.findByTestId('music-now-row')).toBeTruthy()
  })
})


describe('§8.2 色块上那颗三角', () => {
  it('发的是 promote + next 两条,走的是现成那两只做法', async () => {
    await mountSheet()
    const play = await screen.findByTestId('music-entry-play:a')
    await act(async () => {
      fireEvent.click(play)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos.map((d) => `${d.ref}:${d.op}`)).toEqual(['music:radio:programmeAction', 'music:player:next'])
    expect(fake.dos[0].params).toEqual({ action: { kind: 'promote', encryptedId: 'a' } })
  })

  it('连点两下只发一轮(在飞的时候第二下不算数)', async () => {
    await mountSheet()
    const play = await screen.findByTestId('music-entry-play:a')
    await act(async () => {
      fireEvent.click(play)
      fireEvent.click(play)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos.filter((d) => d.op === 'programmeAction')).toHaveLength(1)
    expect(fake.dos.filter((d) => d.op === 'next')).toHaveLength(1)
  })

  it('提到第一位没成就停在那儿 —— 不硬推 next(那会放到别的歌上去)', async () => {
    await mountSheet()
    fake.outcomes.programmeAction = { kind: 'failed', error: { name: 'MusicCommandFailedError', message: '排不动' } }
    const play = await screen.findByTestId('music-entry-play:a')
    await act(async () => {
      fireEvent.click(play)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(fake.dos.map((d) => d.op)).toEqual(['programmeAction'])
  })

  it('失败那句话留在那一行下面,三角回到可按', async () => {
    await mountSheet()
    fake.outcomes.programmeAction = { kind: 'failed', error: { name: 'MusicCommandFailedError', message: '排不动' } }
    const play = await screen.findByTestId('music-entry-play:a')
    await act(async () => {
      fireEvent.click(play)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const bad = await screen.findByTestId('music-entry-error')
    expect(bad.textContent).toContain('排不动')
    expect(bad.closest('li')?.getAttribute('data-music-entry')).toBe('a')
    expect((screen.getByTestId('music-entry-play:a') as HTMLButtonElement).disabled).toBe(false)
  })

  it('右键菜单里「提到下一首」照旧在(两条路不冲突)', async () => {
    await mountSheet()
    const row = document.querySelector('[data-music-entry="a"]') as HTMLElement
    fireEvent.contextMenu(row)
    expect(await screen.findByText('下一首播放')).toBeTruthy()
  })
})


describe('§8.3 主持人要先说话的那一首', () => {
  it('有 say 的那一行画记号,没有的那一行不画', async () => {
    await mountSheet()
    expect(await screen.findByTestId('music-entry-say:a')).toBeTruthy()
    expect(screen.queryByTestId('music-entry-say:b')).toBeNull()
  })

  it('记号说得出那句话,而且 Tab 到得了(提示只在悬停 / 聚焦时出现)', async () => {
    await mountSheet()
    const mark = await screen.findByTestId('music-entry-say:a')
    expect(mark.getAttribute('aria-label')).toContain('他半夜写的')
    expect(mark.getAttribute('tabindex')).toBe('0')
  })
})



describe('§8.8 均衡器在动效档「无」下停住', () => {
  const css = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'MusicPanel.module.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')

  it('两个来源一个结论:系统偏好与动效档「无」各有一条,都是 animation: none', () => {
    for (const selector of ['.eq[data-playing] i']) {
      const reduced = css.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g) ?? []
      expect(reduced.some((block) => block.includes(selector) && block.includes('animation: none'))).toBe(true)
      const tier = new RegExp(`:root\\[data-motion-tier='none'\\] ${selector.replace(/[.[\]]/g, '\\$&')} \\{[^}]*animation: none`)
      expect(tier.test(css)).toBe(true)
    }
  })

  it('时长与关键帧都是 token,不写字面量', () => {
    expect(css).toContain('animation: var(--kf-music-eq) var(--dur-music-eq)')
  })

  it('停住之后是三根**不等高**的条(等高会读成三个点)', () => {
    const tierBlock = css.slice(css.indexOf(":root[data-motion-tier='none'] .eq[data-playing] i"))
    expect(tierBlock).toContain('--music-eq-still-b')
    expect(tierBlock).toContain('--music-eq-still-c')
  })
})
