import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeFeed } from '../../../data/next/__fixtures__/settings-fakes'
import { NextSkillsBackend, type NextSkillsDeps } from '../../../data/next/skills-next'
import { t } from '../../../i18n'
import { SkillsPanel } from '../SkillsPanel'

type SkillsClient = Awaited<ReturnType<NextSkillsDeps['skills']>>

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../../data/skill-switches-source', () => ({ skillSwitchesBackend: () => holder.backend }))
const notified = vi.hoisted(() => vi.fn())
vi.mock('../../../services/notify', () => ({ notify: notified }))

const card = (name: string, scope: 'onething' | 'user' | 'project' = 'user') => ({
  name, description: `${name} 的说明`, location: `/${scope}/${name}/SKILL.md`, scope, shadowed: false, license: null, compatibility: null, metadata: {}, allowedTools: null,
})

async function mount(names: readonly string[], disabled: string[] = [], own: readonly string[] = []) {
  const off = new Set(disabled)
  const calls: Array<{ names: string[]; enabled: boolean }> = []
  const control = { fail: false }
  const listing = () => ({ skills: [...own.map((name) => ({ ...card(name, 'onething'), disabled: off.has(name) })), ...names.map((name) => ({ ...card(name), shadowed: own.includes(name), disabled: off.has(name) })), { ...card('in-project', 'project'), disabled: false }], problems: [] })
  const skills = {
    queries: { list: async () => listing() },
    commands: {
      setEnabled: async (input: { names: string[]; enabled: boolean }) => {
        calls.push(input)
        if (control.fail) throw new Error('盘满了')
        for (const name of input.names) {
          if (input.enabled) off.delete(name)
          else off.add(name)
        }
        return listing()
      },
    },
  } as unknown as SkillsClient
  const feed = fakeFeed()
  holder.backend = new NextSkillsBackend({ skills: async () => skills, stream: () => feed.feed })
  await act(async () => void render(<SkillsPanel />))
  return { calls, control, off, feed }
}

const shownNames = () => screen.queryAllByTestId('skill-row').map((row) => row.getAttribute('data-skill-name'))
const switchOf = (name: string) => screen.getByRole('switch', { name: t('skills.toggleOf', { name }) })
const onNames = () => shownNames().filter((name) => switchOf(name!).getAttribute('aria-checked') === 'true')

afterEach(() => {
  cleanup()
  notified.mockClear()
  ;(holder.backend as NextSkillsBackend | undefined)?.close()
})

describe('SkillsPanel', () => {
  it('只列用户级的,按名字排;关着的开关是关的;点一下写回去', async () => {
    const { calls } = await mount(['lark-im', 'browser-use'], ['lark-im'])
    expect(shownNames()).toEqual(['browser-use', 'lark-im'])
    expect(onNames()).toEqual(['browser-use'])
    await act(async () => void fireEvent.click(switchOf('lark-im')))
    expect(calls).toEqual([{ names: ['lark-im'], enabled: true }])
    expect(onNames()).toEqual(['browser-use', 'lark-im'])
  })

  it('搜出来的一次全关,只动搜到的、还开着的那几只', async () => {
    const { calls } = await mount(['browser-use', 'lark-im', 'lark-doc', 'lark-base'], ['lark-doc'])
    fireEvent.change(screen.getByTestId('skills-search'), { target: { value: ' LARK ' } })
    expect(shownNames()).toEqual(['lark-base', 'lark-doc', 'lark-im'])
    await act(async () => void fireEvent.click(screen.getByTestId('skills-all-off')))
    expect(calls).toEqual([{ names: ['lark-base', 'lark-im'], enabled: false }])
    expect((screen.getByTestId('skills-all-off') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByTestId('skills-search'), { target: { value: '' } })
    expect(onNames()).toEqual(['browser-use'])
    fireEvent.change(screen.getByTestId('skills-search'), { target: { value: '没有这只' } })
    expect(screen.getByRole('status').textContent).toBe(t('skills.noMatch'))
  })

  it('没存上时开关弹回去并提示;别处改了设置跟着变', async () => {
    const { control, off, feed } = await mount(['browser-use'])
    control.fail = true
    await act(async () => void fireEvent.click(switchOf('browser-use')))
    expect(onNames()).toEqual(['browser-use'])
    expect(notified).toHaveBeenCalledWith(expect.objectContaining({ title: t('skills.saveFailed'), body: '盘满了' }))
    off.add('browser-use')
    act(() => feed.signal('settings.changed', { id: 'skills', keys: ['disabled'], spaceId: null }))
    await waitFor(() => expect(onNames()).toEqual([]))
  })

  it('onething 自己目录的和用户目录的分两组;同名的只留 onething 那只', async () => {
    await mount(['browser-use', 'weather'], [], ['weather'])
    expect(screen.getAllByTestId('skills-group').map((group) => [group.getAttribute('aria-label'), [...group.querySelectorAll('[data-skill-name]')].map((row) => row.getAttribute('data-skill-name'))])).toEqual([
      [t('skills.groupOwn'), ['weather']],
      [t('skills.groupUser'), ['browser-use']],
    ])
  })

  it('一只都没有时说没有', async () => {
    await mount([])
    expect(screen.getByText(t('skills.empty'))).toBeTruthy()
  })
})
