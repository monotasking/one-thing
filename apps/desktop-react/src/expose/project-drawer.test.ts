import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 项目抽屉那一份账(10-25 方案一「抽屉开没开、停在哪一页,每条会话各记各的(本机)」):没记过的会话开着停在看板;
 * 开 / 收 / 翻页各一只动作;Esc 两段;账按最近一次动它裁;落盘的那一份认不出就当没记过;打开抽屉的那一下把焦点
 * 送进它(排在提交之后)。
 */

const activate = vi.hoisted(() => vi.fn())
vi.mock('../focus/after-commit', () => ({ activateScopeAfterCommit: activate }))

const cards = vi.hoisted(() => new Map<string, { kind: string }>())
vi.mock('../data/sessions-sidebar', () => ({ sessionSidebar: () => ({ store: { getState: () => ({ cards }) } }) }))

const drawer = await import('./project-drawer')
const { DEFAULT_DRAWER, KEEP, escapeProjectDrawer, focusProjectDrawer, projectDrawerFocusIntent, useProjectDrawerStore } = drawer

const view = (id: string) => useProjectDrawerStore.getState().bySession[id] ?? DEFAULT_DRAWER

beforeEach(() => {
  useProjectDrawerStore.setState({ bySession: {} })
  activate.mockReset()
})

describe('一条会话一份', () => {
  it('没记过:开着、停在看板', () => {
    expect(view('p1')).toEqual({ open: true, thread: null })
  })

  it('编程会话没记过:收着;第一下开关是打开', () => {
    cards.set('c1', { kind: 'coding' })
    expect(escapeProjectDrawer('c1')).toBe(false)
    useProjectDrawerStore.getState().toggle('c1')
    expect(view('c1')).toMatchObject({ open: true, thread: null })
  })

  it('翻到线程(收着就先开)、翻回看板、收起之后再开回到上次那一页', () => {
    const st = useProjectDrawerStore.getState()
    st.close('p1')
    expect(view('p1')).toMatchObject({ open: false, thread: null })
    st.showThread('p1', 't3')
    expect(view('p1')).toMatchObject({ open: true, thread: 't3' })
    st.toggle('p1')
    expect(view('p1')).toMatchObject({ open: false, thread: 't3' })
    st.toggle('p1')
    expect(view('p1')).toMatchObject({ open: true, thread: 't3' })
    st.showBoard('p1')
    expect(view('p1')).toMatchObject({ open: true, thread: null })
  })

  it('两条会话各记各的', () => {
    const st = useProjectDrawerStore.getState()
    st.showThread('p1', 't1')
    st.close('p2')
    expect(view('p1')).toMatchObject({ open: true, thread: 't1' })
    expect(view('p2')).toMatchObject({ open: false, thread: null })
  })

  it(`账上只留最近 ${KEEP} 条`, () => {
    const now = vi.spyOn(Date, 'now')
    const st = useProjectDrawerStore.getState()
    for (let i = 0; i <= KEEP; i += 1) {
      now.mockReturnValue(1_000 + i)
      st.close(`p${i}`)
    }
    const ids = Object.keys(useProjectDrawerStore.getState().bySession)
    expect(ids).toHaveLength(KEEP)
    expect(ids).not.toContain('p0')
    expect(ids).toContain(`p${KEEP}`)
    now.mockRestore()
  })
})

describe('Esc 两段', () => {
  it('线程页 → 看板(焦点落在刚才那一行)→ 收起 → 不再认', () => {
    useProjectDrawerStore.getState().showThread('p1', 't3')
    expect(escapeProjectDrawer('p1')).toBe(true)
    expect(view('p1')).toMatchObject({ open: true, thread: null })
    expect(projectDrawerFocusIntent('p1')).toEqual({ row: 't3' })
    expect(activate).toHaveBeenCalledWith('projectDrawer', { owner: 'p1' })
    expect(escapeProjectDrawer('p1')).toBe(true)
    expect(view('p1')).toMatchObject({ open: false })
    expect(escapeProjectDrawer('p1')).toBe(false)
  })
})

describe('焦点意图', () => {
  it('按会话记,没记过是 auto;送的那一下点名这条会话的抽屉', () => {
    expect(projectDrawerFocusIntent('p9')).toBe('auto')
    focusProjectDrawer('p9', 'reply')
    expect(projectDrawerFocusIntent('p9')).toBe('reply')
    expect(activate).toHaveBeenLastCalledWith('projectDrawer', { owner: 'p9' })
  })
})

describe('落盘那一份', () => {
  it('认不出的格当没记过,认得出的原样收下', async () => {
    localStorage.setItem(
      'onething.project-drawer',
      JSON.stringify({
        state: {
          bySession: {
            good: { open: false, thread: 't1', at: 5 },
            badOpen: { open: 'yes', thread: null },
            badThread: { open: true, thread: 3 },
            junk: 'x',
          },
        },
        version: 1,
      }),
    )
    await useProjectDrawerStore.persist.rehydrate()
    const saved = useProjectDrawerStore.getState().bySession
    expect(Object.keys(saved)).toEqual(['good'])
    expect(saved.good).toMatchObject({ open: false, thread: 't1' })
    localStorage.removeItem('onething.project-drawer')
  })
})
