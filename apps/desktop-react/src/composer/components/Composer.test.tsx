import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createFileToken } from '@shared/prompts/prompt-references'
import type { FilesListRequest } from '@shared/ipc/files'
import { Composer } from './Composer'
import { focusTree } from '../../focus/registry'
import { FocusDispatchHarness } from '../../test/focus-harness'
import { composerStoreFor, resetComposerStore } from '../store'
import type { ComposerState } from '../types'
import { pickDrawer } from '../types'
import { composerDraftKeys, readComposerDraft, saveComposerDraft } from '../drafts'
import { configureComposerSink } from '../sink'
import { ASK_DEMO_SPEC } from '../data'
import { configureInteractionPort, type InteractionPort } from '../../data/interaction-port'
import type { InteractionRequest } from '@shared/ipc/interaction'
import { useStageStore } from '../../stage/store'
import { useChatSource } from '../../data/chat-source'
import { useCommandsSource } from '../../data/commands-source'
import { configureCommandsPort } from '../../data/commands-port'
import { configureSkillsPort } from '../../data/skills-port'
import { useSkillsSource } from '../../data/skills-source'
import {
  FILE_MENTION_DEBOUNCE_MS,
  useFileMentionsSource,
} from '../../data/file-mentions-source'
import { configureFilesPort } from '../../data/files-port'
import { configureProviderSettingsPort } from '../../data/provider-settings-port'
import { fakeProviderPort } from '../../providers/__tests__/fake-port'
import { useProviderSettings } from '../../providers/store'
import type { OpenRouterModel } from '@shared/ipc/providers'
import { prefsQuery, providersQuery, useModelsSource } from '../../data/models-source'
import { configureModelsPort } from '../../data/models-port'
import { catalogKey, catalogQuery } from '../../providers/catalog-query'
import { acpOptionsQuery, configureAcpOptionsPort } from '../../data/acp-options-source'
import { acpAgentsQuery, configureAcpAgentsPort, resetAcpAgentsSource } from '../../data/acp-agents-source'
import type { ACPAgentState } from '@shared/ipc/acp'
import {
  configureAcpSessionStatePort,
  resetAcpSessionStateSource,
} from '../../data/acp-session-state-source'
import type { AcpSessionState } from '@shared/contracts/acp'
import type { ACPSessionOption } from '@shared/ipc/acp'
import { openRouterModel, providerModelPrefs } from '../../data/__fixtures__/models'

const handed: ({ kind: 'text'; text: string; attachments: number } | { kind: 'notice'; notice: string })[] = []

let aborts = 0

const handedTo: string[] = []
const handedFiles: (readonly File[])[] = []

let hasSession = true
let starts = 0
let answerStart: () => Promise<string | undefined> = async () => 'created-1'

const fileAsks: FilesListRequest[] = []
const REPO_FILES = ['/repo/src/model-capability.ts', '/repo/src/codex.ts']

beforeEach(() => {
  configureInteractionPort({
    getPending: async () => ({ success: true, pending: [] }),
    respond: async () => ({ success: true }),
    onEvent: () => () => {},
    onReconnect: () => () => {},
  })
  useStageStore.setState({ locale: 'zh' })
  resetComposerStore()
  handed.length = 0
  handedTo.length = 0
  handedFiles.length = 0
  aborts = 0
  hasSession = true
  starts = 0
  answerStart = async () => 'created-1'
  configureComposerSink({
    send: (text, attachments, sessionId, _segments, files) => {
      if (!hasSession) return false
      handed.push({ kind: 'text', text, attachments })
      handedTo.push(sessionId)
      handedFiles.push(files ?? [])
      return true
    },
    notice: (notice) => void handed.push({ kind: 'notice', notice }),
    abort: () => void (aborts += 1),
    startSession: async () => {
      starts += 1
      const id = await answerStart()
      if (id) hasSession = true
      return id
    },
  })
  useChatSource.setState({ activeMessageId: undefined })

  fileAsks.length = 0
  useFileMentionsSource.getState().reset()
  configureFilesPort({
    ready: async () => undefined,
    listDirectory: async () => ({ success: false, error: 'not used here' }),
    stat: async () => ({ success: false, error: 'not used here' }),
    readContent: async () => ({ success: false, error: 'not used here' }),
    saveContent: async () => ({ success: true }),
    reveal: async () => ({ success: false, error: 'not used here' }),
    list: async (request) => {
      fileAsks.push(request)
      return {
        success: true,
        files: REPO_FILES,
        entries: REPO_FILES.map((path) => ({ path, type: 'file' as const })),
      }
    },
  })
  useCommandsSource.getState().reset()
  useModelsSource.getState().reset()
  catalogQuery.reset()
  providersQuery.patch([{ id: 'xai', name: 'xAI' }])
  prefsQuery.get('default').patch({
    prefs: {
      defaultProvider: '',
      configs: { xai: providerModelPrefs({ selectedModels: ['grok-4'] }) },
    },
    custom: [],
  })
  catalogQuery.get(catalogKey('xai')).patch([openRouterModel('grok-4', 500_000)])
})

afterEach(() => {
  configureInteractionPort(undefined)
  vi.useRealTimers()
  configureComposerSink(undefined)
  configureFilesPort(undefined)
  useFileMentionsSource.getState().reset()
  useCommandsSource.getState().reset()
  act(() => {
    useModelsSource.getState().reset()
    catalogQuery.reset()
  })
  focusTree.reset()
  rendered = undefined
  shown = ''
})

let shown = ''
const state = () => composerStoreFor(shown).getState()
const setState = (partial: Partial<ComposerState>) => composerStoreFor(shown).setState(partial)
const ownerOf = (sessionId: string) => `session:${sessionId || 'new'}`

let rendered: ReturnType<typeof render> | undefined

const tree = (sessionId: string) => (
  <>
    <FocusDispatchHarness />
    <Composer sessionId={sessionId} owner={ownerOf(sessionId)} />
  </>
)

function renderComposer(sessionId = '') {
  shown = sessionId
  const view = render(tree(sessionId))
  rendered = view
  act(() => {
    focusTree.activateScope('composer')
  })
  return view
}

function switchTo(id: string): void {
  shown = id
  act(() => void rendered!.rerender(tree(id)))
}

function panel(): HTMLElement {
  return document.querySelector('[data-focus-scope="composer"]') as HTMLElement
}

const modelPill = () => screen.getByRole('button', { name: /选择模型/ })
const inputBox = () => screen.getByRole('textbox', { name: /说点什么|再按一次/ })

async function settleMentions() {
  await act(async () => {
    vi.advanceTimersByTime(FILE_MENTION_DEBOUNCE_MS)
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function settleWithoutClock() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function type(el: HTMLElement, text: string) {
  el.textContent = text
  const node = el.firstChild
  if (node) {
    const range = document.createRange()
    range.setStart(node, text.length)
    range.collapse(true)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
  }
  fireEvent.input(el)
}

describe('W5-c:这块面板的两格 prop', () => {
  it('作用域根登记的 owner 就是这一格的 refId', () => {
    renderComposer('s-1')
    const registered = focusTree.dump().nodes.find((node) => node.scope === 'composer')
    expect(registered?.owner).toBe('session:s-1')
  })

  it('两块面板并排:一块开抽屉,另一块一个字不动', () => {
    renderComposer('A')
    fireEvent.click(modelPill())
    expect(composerStoreFor('A').getState().drawerKind).toBe('model')
    expect(composerStoreFor('B').getState().drawerKind).toBeNull()
  })
})

describe('抽屉:一个槽,后来者顶替先来者', () => {
  it('打出 @ 就开文件抽屉;模型抽屉正开着时被它直接顶掉', async () => {
    vi.useFakeTimers()
    renderComposer()
    fireEvent.click(modelPill())
    expect(screen.getByTestId('model-picker-menu')).toBeTruthy()

    type(inputBox(), '看看 @model')
    expect(state().drawerKind).toEqual(pickDrawer('@'))
    expect(screen.queryByTestId('model-picker-menu')).toBeNull()
    expect(screen.getByText('引用文件')).toBeTruthy()

    await settleMentions()
    expect(screen.getByText('/repo/src/model-capability.ts')).toBeTruthy()
  })

  it('Esc 收抽屉(并 preventDefault:外层只在 !defaultPrevented 时才轮到它)', () => {
    renderComposer()
    fireEvent.click(modelPill())
    expect(state().drawerKind).toBe('model')

    const consumed = !fireEvent.keyDown(window, { key: 'Escape' })
    expect(consumed).toBe(true)
    expect(state().drawerKind).toBeNull()
  })

  it('点 composer 外面:模型抽屉一律关,选没选都关', () => {
    renderComposer()
    fireEvent.click(modelPill())
    fireEvent.pointerDown(document.body)
    expect(state().drawerKind).toBeNull()
  })

  it('点选择器面板之外(哪怕还在 composer 里)也当场收起', () => {
    renderComposer()
    fireEvent.click(modelPill())
    expect(state().drawerKind).toBe('model')
    fireEvent.pointerDown(screen.getByTestId('composer-panel'))
    expect(state().drawerKind).toBeNull()
  })

  it('点选择器面板内部不收起', () => {
    renderComposer()
    fireEvent.click(modelPill())
    fireEvent.pointerDown(screen.getByTestId('model-picker-menu'))
    expect(state().drawerKind).toBe('model')
  })

  it('抽屉一开焦点就在模型行(开它的那一下手已经离开键盘了)', () => {
    renderComposer()
    fireEvent.click(modelPill())
    expect(document.activeElement).toBe(screen.getByTestId('model-row-grok-4'))
  })

  it('选一个模型:pill 换名,抽屉收起', () => {
    renderComposer()
    fireEvent.click(modelPill())
    fireEvent.click(screen.getByTestId('model-row-grok-4'))
    expect(state().drawerKind).toBeNull()
    expect(useModelsSource.getState().pending).toEqual({ provider: 'xai', model: 'grok-4' })
    expect(modelPill().textContent).toContain('grok-4')
  })

  it('焦点动过一次(抽屉重渲)之后,点第一行选到的仍然是第一个模型', () => {
    renderComposer()
    fireEvent.click(modelPill())
    act(() => {
      focusTree.activateScope('composer')
    })
    act(() => {
      focusTree.activateScope('drawer')
    })
    fireEvent.click(screen.getByTestId('model-row-grok-4'))
    expect(useModelsSource.getState().pending).toEqual({ provider: 'xai', model: 'grok-4' })
  })

  it('一个模型都还没有:药丸写「选择模型」,不拿目录第一条去顶', () => {
    providersQuery.patch([])
    prefsQuery.get('default').patch({ prefs: { defaultProvider: '', configs: {} }, custom: [] })
    renderComposer()
    expect(modelPill().textContent).toContain('选择模型')
  })

  it('命令抽屉里的 /ask-demo 是 dev 扳机:选中即把本体变成问卷', () => {
    renderComposer()
    type(inputBox(), '/ask')
    fireEvent.mouseDown(screen.getByText('/ask-demo'))
    expect(state().mode).toBe('ask')
    expect(state().drawerKind).toBeNull()
  })
})

describe('真实 ask_user 表单', () => {
  const req: InteractionRequest = {
    id: 'live-ask', sessionId: 'ask-session', toolCallId: 'ask-call', origin: 'host-tool',
    createdAt: Date.now(), deadlineAt: Date.now() + 60_000,
    questions: [
      { id: 'q1', question: '选一个方案', header: '方案', options: [{ label: '甲方案' }, { label: '乙方案' }], allowFreeText: false },
      { id: 'q2', question: '补充说明', header: '说明', options: [], allowFreeText: true },
    ],
  }

  it('挂载恢复真实问题,输入自由文本可直接提交,没有额外聊天消息', async () => {
    const respond = vi.fn<InteractionPort['respond']>().mockResolvedValue({ success: true })
    configureInteractionPort({ getPending: async () => ({ success: true, pending: [req] }), respond,
      onEvent: () => () => {}, onReconnect: () => () => {},
    })
    renderComposer(req.sessionId)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('选一个方案')).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: /就在这行写/ })).toBeNull()
    fireEvent.click(screen.getByText('甲方案'))
    fireEvent.click(screen.getByLabelText('下一题'))
    const free = screen.getByRole('textbox', { name: /就在这行写/ })
    free.textContent = '按我的补充执行'
    fireEvent.input(free)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '提交 2/2' })) })
    expect(respond).toHaveBeenCalledExactlyOnceWith({ sessionId: req.sessionId, interactionId: req.id, toolCallId: req.toolCallId,
      answers: { q1: { selected: ['甲方案'] }, q2: { selected: [], freeText: '按我的补充执行' } },
    })
    expect(handed).toEqual([])
    expect(state().mode).toBe('write')
  })
})

describe('@ 引用:候选是真的,插进去的是 token', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('首开不去抖:`@` 敲下去那一拍当场发一次', async () => {
    renderComposer()
    type(inputBox(), '看看 @m')
    await settleWithoutClock()
    expect(fileAsks, '刚切到 files 的那一拍不该再等 120ms').toHaveLength(1)
    expect(fileAsks[0]).toEqual({ query: 'm', limit: 50 })
  })

  it('首开之后照旧去抖 120ms:窗口里连打几下只发一次,发的就是最后那个词', async () => {
    renderComposer()
    const box = inputBox()

    type(box, '看看 @m')
    await settleWithoutClock()
    expect(fileAsks, '首开那一发').toHaveLength(1)

    type(box, '看看 @mo')
    type(box, '看看 @mod')
    await settleWithoutClock()
    expect(fileAsks, '去抖窗口里一发都不该再发出去').toHaveLength(1)

    await settleMentions()
    expect(fileAsks).toHaveLength(2)
    expect(fileAsks[1]).toEqual({ query: 'mod', limit: 50 })
  })

  it('抽屉一收就把候选散掉 —— 它是「此刻在匹配什么」,不是缓存', async () => {
    renderComposer()
    type(inputBox(), '看看 @mod')
    await settleMentions()
    expect(useFileMentionsSource.getState().mentions).toHaveLength(2)

    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(state().drawerKind).toBeNull()
    expect(useFileMentionsSource.getState().mentions).toEqual([])
  })

  it('已到手的那批里再收一次 —— 多打两个字,列表当场收窄,不等下一次往返', async () => {
    renderComposer()
    const box = inputBox()
    type(box, '看看 @')
    await settleMentions()
    expect(screen.getByText('/repo/src/model-capability.ts')).toBeTruthy()
    expect(screen.getByText('/repo/src/codex.ts')).toBeTruthy()

    type(box, '看看 @codex')
    expect(screen.queryByText('/repo/src/model-capability.ts')).toBeNull()
    expect(screen.getByText('/repo/src/codex.ts')).toBeTruthy()
  })

  it('选中一条:chip 上写路径,交出去的那句话里是 `@<绝对路径>`', async () => {
    renderComposer()
    const box = inputBox()
    type(box, '看看 @model')
    await settleMentions()

    const refocus = vi.spyOn(box, 'focus')
    fireEvent.mouseDown(screen.getByText('/repo/src/model-capability.ts'))
    expect(state().drawerKind).toBeNull()
    expect(box.textContent).toContain('model-capability.ts')
    expect(box.textContent).not.toContain('@/repo/src/model-capability.ts')
    expect(refocus).toHaveBeenCalled()
    refocus.mockRestore()

    act(() => screen.getByTestId('composer-send').focus())
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(handed.at(-1)).toEqual({
      kind: 'text',
      attachments: 0,
      text: '看看 <ref type="file" path="/repo/src/model-capability.ts"/>',
    })
    expect(document.activeElement).toBe(box)
  })

  it('选中的是目录:chip 与交出去的那条路径都带尾斜杠(文件不带)', async () => {
    configureFilesPort({
      ready: async () => undefined,
      listDirectory: async () => ({ success: false, error: 'not used here' }),
      stat: async () => ({ success: false, error: 'not used here' }),
      readContent: async () => ({ success: false, error: 'not used here' }),
      saveContent: async () => ({ success: true }),
      reveal: async () => ({ success: false, error: 'not used here' }),
      list: async () => ({
        success: true,
        files: ['/repo/src/lib', '/repo/src/lib.ts'],
        entries: [
          { path: '/repo/src/lib', type: 'directory' as const },
          { path: '/repo/src/lib.ts', type: 'file' as const },
        ],
      }),
    })
    renderComposer()
    const box = inputBox()
    type(box, '看看 @lib')
    await settleMentions()

    fireEvent.mouseDown(screen.getByText('/repo/src/lib'))
    expect(box.textContent).toContain('lib/')
    expect(box.querySelector('[data-token]')?.getAttribute('data-token')).toBe(
      createFileToken('/repo/src/lib/'),
    )

    act(() => screen.getByTestId('composer-send').focus())
    fireEvent.click(screen.getByTestId('composer-send'))
    expect(handed.at(-1)).toMatchObject({ text: '看看 <ref type="dir" path="/repo/src/lib/"/>' })
  })

  it('选中的是文件:尾巴上一个斜杠都不许多', async () => {
    renderComposer()
    const box = inputBox()
    type(box, '看看 @codex')
    await settleMentions()

    fireEvent.mouseDown(screen.getByText('/repo/src/codex.ts'))
    expect(box.querySelector('[data-token]')?.getAttribute('data-token')).toBe(
      createFileToken('/repo/src/codex.ts'),
    )
    expect(box.textContent).toContain('codex.ts')
    expect(box.textContent?.endsWith('/')).toBe(false)
  })
})

describe('/ 命令:选中只插文本,执行在按下发送的那一刻', () => {
  const send = () => screen.getByTestId('composer-send')

  it('抽屉里列的是 core 注册表那七条,不是壳编的', () => {
    renderComposer()
    type(inputBox(), '/c')
    expect(screen.getByText('/cd')).toBeTruthy()
    expect(screen.getByText('/compact')).toBeTruthy()
    expect(screen.queryByText('/review')).toBeNull()
  })

  it('选中 /cd:只把命令徽插进框里(参数是选完之后才打的),不执行', () => {
    renderComposer()
    const box = inputBox()
    type(box, '/cd')
    const row = screen.getAllByText('/cd').find((el) => el.closest('button'))
    fireEvent.mouseDown(row as HTMLElement)
    expect(box.querySelector('[data-arg-ghost]')?.textContent).toBe('<path>')
    expect(box.textContent?.trim()).toBe('/cd <path>')
    expect(handed).toHaveLength(0)
  })

  it('/new + 回车:走建会话的唯一编排点,一条消息都不发', async () => {
    renderComposer()
    const box = inputBox()
    type(box, '/new')

    await act(async () => void fireEvent.click(send()))

    expect(starts).toBe(1)
    expect(handed).toHaveLength(0)
    expect(box.textContent).toBe('')
  })

  it('/goal 那一类壳不执行:原样当一条消息发出去,不报错也不吞掉', async () => {
    renderComposer()
    const box = inputBox()
    type(box, '/goal 把徽标那处改了')

    await act(async () => void fireEvent.click(send()))

    expect(starts).toBe(0)
    expect(handed).toEqual([{ kind: 'text', text: '/goal 把徽标那处改了', attachments: 0 }])
  })

  it('句中的斜杠不是命令 —— 「看看 /new 那条」照常是一句话', () => {
    renderComposer()
    type(inputBox(), '看看 /new 那条')
    fireEvent.click(send())
    expect(starts).toBe(0)
    expect(handed).toEqual([{ kind: 'text', text: '看看 /new 那条', attachments: 0 }])
  })


  it('一行三格:名 · 说明 · 用法 —— usage 从此上屏,不再只在报错里出现', () => {
    renderComposer()
    type(inputBox(), '/cd')
    const row = screen.getAllByText('/cd').find((el) => el.closest('button'))?.closest('button')
    expect(row?.textContent).toContain('/cd <path>')
    expect(row?.textContent).toContain('Change the working directory')
  })

  it('用法与命令名一样时不画 —— 同一个词一行里不写两遍', () => {
    renderComposer()
    type(inputBox(), '/compact')
    const row = screen
      .getAllByText('/compact')
      .find((el) => el.closest('button'))
      ?.closest('button')
    expect(row?.textContent?.match(/\/compact/g) ?? []).toHaveLength(1)
  })

  it('按说明也找得到 —— 「directory」打进去,`/cd` 在列(它名字里没这几个字母)', () => {
    renderComposer()
    type(inputBox(), '/directory')
    expect(screen.getAllByText('/cd').some((el) => el.closest('button'))).toBe(true)
  })
})

describe('/ 命令抽屉:命令 / 技能 / 插件三个组头', () => {
  beforeEach(async () => {
    useSkillsSource.getState().reset()
    configureSkillsPort({
      ready: async () => undefined,
      getAll: async () => ({
        success: true,
        skills: [
          {
            id: 'user/writing',
            name: 'writing',
            description: '把一段话改得更像人说的',
            source: 'user',
            path: '/s/SKILL.md',
            directoryPath: '/s',
            enabled: true,
            instructions: '',
          },
        ],
      }),
    })
    configureCommandsPort({
      ready: async () => undefined,
      listPluginCommands: async () => ({
        success: true,
        commands: [{ id: 'note', name: '/note', description: '记一条', usage: '/note <文字>' }],
      }),
      executePluginCommand: async () => ({ success: false }),
      compactContext: async () => ({ success: false }),
    })
  })

  afterEach(() => {
    configureSkillsPort(undefined)
    useSkillsSource.getState().reset()
  })

  async function openCommands(word = '/') {
    renderComposer()
    type(inputBox(), word)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  it('三个组头各出现恰好一次,顺序是 命令 → 技能 → 插件', async () => {
    await openCommands()
    const heads = Array.from(document.querySelectorAll('[data-testid="composer-panel"] div'))
      .map((el) => el.textContent)
      .filter((text) => text === '命令' || text === '技能' || text === '插件')
    expect(heads).toEqual(['命令', '技能', '插件'])
  })

  it('技能那一行是 `/skill:<名字>`,选中只插文本(展开在引擎那头)', async () => {
    await openCommands()
    const row = screen.getByText('/skill:writing')
    fireEvent.mouseDown(row)
    const box = inputBox()
    expect(box.textContent).toContain('writing')
    expect(box.querySelector('[data-arg-ghost]')?.textContent).toBe('[说明]')
    expect(handed).toHaveLength(0)
  })

  it('发出去的就是 `/skill:… …` 那句话本身 —— 壳一个字都不执行', async () => {
    await openCommands()
    fireEvent.mouseDown(screen.getByText('/skill:writing'))
    const box = inputBox()
    type(box, '/skill:writing 改一下这段')
    await act(async () => void fireEvent.click(screen.getByTestId('composer-send')))
    expect(handed).toEqual([
      { kind: 'text', text: '/skill:writing 改一下这段', attachments: 0 },
    ])
  })

  it('分组不改键盘走位:↓ 一格一格走过三组,↵ 落在键盘那一行', async () => {
    await openCommands()
    const box = inputBox()
    const flat = Array.from(
      document.querySelectorAll('[data-testid="composer-panel"] button'),
    ).filter((el) => el.className.includes('pickRow'))
    const at = flat.findIndex((el) => el.textContent?.startsWith('/skill:writing'))
    expect(at).toBeGreaterThan(0)
    for (let i = 0; i < at; i += 1) fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(box.textContent).toContain('writing')
  })
})

describe('@ 候选:正在找 / 旧候选留屏 / 无匹配 / 出错', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('刚敲下 @、一发还没回来:画「正在找…」,**不**说「无匹配」', () => {
    renderComposer()
    type(inputBox(), '看看 @')
    expect(screen.getByText('正在找…')).toBeTruthy()
    expect(screen.queryByText('无匹配')).toBeNull()
  })

  it('回来了、真的一条都没有:这时才说「无匹配」', async () => {
    configureFilesPort({
      ready: async () => undefined,
      listDirectory: async () => ({ success: false, error: 'x' }),
      stat: async () => ({ success: false, error: 'x' }),
      readContent: async () => ({ success: false, error: 'x' }),
      saveContent: async () => ({ success: true }),
      reveal: async () => ({ success: false, error: 'x' }),
      list: async () => ({ success: true, files: [], entries: [] }),
    })
    renderComposer()
    type(inputBox(), '看看 @zzz')
    await settleMentions()
    expect(screen.getByText('无匹配')).toBeTruthy()
    expect(screen.queryByText('正在找…')).toBeNull()
  })

  it('手上有旧候选时再打字:旧候选**留在屏上**,不闪一下「正在找…」', async () => {
    renderComposer()
    const box = inputBox()
    type(box, '看看 @')
    await settleMentions()
    expect(screen.getByText('/repo/src/codex.ts')).toBeTruthy()

    type(box, '看看 @c')
    expect(screen.queryByText('正在找…')).toBeNull()
    expect(screen.getByText('/repo/src/codex.ts')).toBeTruthy()
  })

  it('这一发失败:旧候选留屏,错误与它并陈(律②:错误不抹掉旧答案)', async () => {
    renderComposer()
    const box = inputBox()
    type(box, '看看 @')
    await settleMentions()

    configureFilesPort({
      ready: async () => undefined,
      listDirectory: async () => ({ success: false, error: 'x' }),
      stat: async () => ({ success: false, error: 'x' }),
      readContent: async () => ({ success: false, error: 'x' }),
      saveContent: async () => ({ success: true }),
      reveal: async () => ({ success: false, error: 'x' }),
      list: async () => ({ success: false, error: '后端说不成', files: [] }),
    })
    type(box, '看看 @co')
    await settleMentions()
    expect(screen.getByText('/repo/src/codex.ts')).toBeTruthy()
    expect(screen.getByText('这一发没找成,先看上一批')).toBeTruthy()
  })
})

describe('@ 候选:后端挑好排好的那一批(S4-b 笔 9)', () => {
  const realSearch = useFileMentionsSource.getState().search
  beforeEach(() => {
    vi.useFakeTimers()
    useFileMentionsSource.setState({ search: async () => undefined })
  })
  afterEach(() => {
    useFileMentionsSource.setState({ search: realSearch })
  })

  it('不再按「标签里含这个词」收窄(拼音挑中的照列),命中的字照后端给的区间高亮', async () => {
    renderComposer()
    type(inputBox(), '看看 @wjgl')
    act(() => {
      useFileMentionsSource.setState({
        status: 'ready',
        query: 'wjgl',
        ranked: true,
        mentions: [{ path: '/w/docs/文件管理.md', label: 'docs/文件管理.md', type: 'file', ranges: [{ start: 5, end: 9 }] }],
      })
    })
    await settleWithoutClock()
    const row = screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === 'docs/文件管理.md')
    expect(Array.from(row.querySelectorAll('mark')).map((mark) => mark.textContent)).toEqual(['文件管理'])
  })

  it('一条都没有、后端说得出为什么:抽屉里说那一句(这条会话没有工作目录),不说「无匹配」', async () => {
    renderComposer()
    type(inputBox(), '看看 @a')
    act(() => {
      useFileMentionsSource.setState({ status: 'ready', query: 'a', ranked: true, mentions: [], note: 'composer.fileNoWorkdir' })
    })
    await settleWithoutClock()
    expect(screen.getByText('这条会话没有工作目录')).toBeTruthy()
    expect(screen.queryByText('无匹配')).toBeNull()
  })
})

describe('状态条:执行完不消失,只换成绿点', () => {
  const spec = {
    name: '/review',
    prompt: '把三处读取点改成同一个判据。',
    steps: [
      { label: '读取', detail: 'model-capability.ts' },
      { label: '测试', detail: 'providers 套件' },
    ],
  }

  it('开一次执行:条出现、状态抽屉跟着开;点条收起,条还在', () => {
    renderComposer()
    act(() => state().beginStatus(spec))
    const bar = screen.getByLabelText('执行状态')
    expect(bar.textContent).toContain('正在执行 /review')
    expect(screen.getByText(spec.prompt)).toBeTruthy()

    fireEvent.click(bar)
    expect(state().drawerKind).toBeNull()
    expect(screen.getByLabelText('执行状态')).toBeTruthy()
  })

  it('走到最后一步就自己落定成完成:条改念「执行完成」', () => {
    renderComposer()
    act(() => state().beginStatus(spec))
    act(() => state().tickStatus())
    expect(state().status?.stepIdx).toBe(1)
    act(() => state().tickStatus())
    expect(state().status?.running).toBe(false)
    expect(screen.getByLabelText('执行状态').textContent).toContain('执行完成 · /review · 2 步')
  })
})

describe('ask 形态:本体的另一副样子', () => {
  const openDemo = () => act(() => state().openAsk(ASK_DEMO_SPEC))

  it('变形即问卷在场;Esc 整单拒绝,回落 write 并在流里留一条', () => {
    renderComposer()
    openDemo()
    expect(screen.getByText(ASK_DEMO_SPEC.questions[0].q)).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(state().mode).toBe('write')
    expect(handed.at(-1)).toEqual({ kind: 'notice', notice: 'ask-rejected' })
  })

  it('题上带链接:一颗「打开链接」+ 域名;点了交给客户端自己开', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    renderComposer()
    act(() => state().openAsk({
      questions: [{
        tag: 'agent', q: '请在浏览器里打开 https://login.example.test/x ,在那边完成之后点「已完成」。', multi: false,
        opts: [{ l: '已完成', d: '' }, { l: '取消', d: '' }],
        link: { url: 'https://login.example.test/x', host: 'login.example.test' },
      }],
    }))
    expect(screen.getByText('login.example.test')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '打开链接' }))
    expect(open).toHaveBeenCalledWith('https://login.example.test/x', '_blank', 'noopener')
    open.mockRestore()
  })

  it('「拒绝」挂 ui/Button 的 danger 档(危险语义回填,不是 ghost)', () => {
    renderComposer()
    openDemo()
    const reject = screen.getByRole('button', { name: '拒绝回答' })
    expect(reject.className).toMatch(/danger/)
    expect(reject.className).not.toMatch(/ghost/)
    expect(reject.className).toMatch(/askReject/)
  })

  it('单选再点即取消;没答全时提交按钮不亮', () => {
    renderComposer()
    openDemo()
    const first = ASK_DEMO_SPEC.questions[0].opts[0].l
    fireEvent.click(screen.getByText(first))
    expect(state().askAnswers[0]).toBe(first)
    fireEvent.click(screen.getByText(first))
    expect(state().askAnswers[0]).toBeNull()
    expect(screen.getByRole('button', { name: /提交 0\/3/ }).hasAttribute('disabled')).toBe(true)
  })

  it('三题答满才亮提交;交出去的是一条合并消息,本体回落 write', () => {
    renderComposer()
    openDemo()
    fireEvent.click(screen.getByText(ASK_DEMO_SPEC.questions[0].opts[0].l))
    fireEvent.click(screen.getByLabelText('下一题'))
    fireEvent.click(screen.getByText(ASK_DEMO_SPEC.questions[1].opts[0].l))
    fireEvent.click(screen.getByText(ASK_DEMO_SPEC.questions[1].opts[2].l))
    fireEvent.click(screen.getByLabelText('下一题'))
    fireEvent.click(screen.getByText(ASK_DEMO_SPEC.questions[2].opts[1].l))

    const submit = screen.getByRole('button', { name: /提交 3\/3/ })
    expect(submit.hasAttribute('disabled')).toBe(false)
    fireEvent.click(submit)

    expect(state().mode).toBe('write')
    expect(handed.at(-1)).toEqual({
      kind: 'text',
      attachments: 0,
      text: [
        `徽标: ${ASK_DEMO_SPEC.questions[0].opts[0].l}`,
        `验证: ${ASK_DEMO_SPEC.questions[1].opts[0].l}、${ASK_DEMO_SPEC.questions[1].opts[2].l}`,
        `提交: ${ASK_DEMO_SPEC.questions[2].opts[1].l}`,
      ].join('\n'),
    })
  })

  it('「其他」就在行里写,回车即答;点记号即取消,不新开任何输入框', () => {
    renderComposer()
    openDemo()
    const free = screen.getAllByRole('textbox', { name: /就在这行写/ })[0]
    free.textContent = '两处都先别动'
    fireEvent.keyDown(free, { key: 'Enter' })
    expect(state().askAnswers[0]).toBe('两处都先别动')

    fireEvent.click(screen.getByRole('button', { name: '其他' }))
    expect(state().askAnswers[0]).toBeNull()
  })

  it('← → 翻题,但焦点在输入面里时不抢(写字的人按方向键是在移光标)', () => {
    renderComposer()
    openDemo()
    fireEvent.keyDown(panel(), { key: 'ArrowRight' })
    expect(state().askIdx).toBe(1)

    const free = screen.getAllByRole('textbox', { name: /就在这行写/ })[0]
    free.focus()
    fireEvent.keyDown(free, { key: 'ArrowRight' })
    expect(state().askIdx).toBe(1)
  })
})

describe('拍立得附件', () => {
  const drop = (name: string) => new File(['x'], name, { type: 'text/plain' })

  const attach = (container: HTMLElement, names: string[]) => {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: names.map(drop) } })
  }

  it('粘贴文件保留真实文件并阻止文件名作为正文插入,回车发送这些文件', () => {
    renderComposer()
    const box = screen.getByTestId('composer-input')
    type(box, '看看附件')
    const files = [drop('报告.txt'), drop('notes.md')]
    const unhandled = fireEvent.paste(box, {
      clipboardData: {
        files,
        items: files.map((file) => ({ kind: 'file', getAsFile: () => file })),
        getData: () => '报告.txt\nnotes.md',
      },
    })
    expect(unhandled).toBe(false)
    expect(box.textContent).toBe('看看附件')
    expect(state().attachments.map((attachment) => attachment.name)).toEqual(['报告.txt', 'notes.md'])
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(handedFiles).toEqual([files])
    expect(handed.at(-1)).toEqual({ kind: 'text', text: '看看附件', attachments: 2 })
  })

  it('剪贴板只通过 items 提供图片时也作为附件接收', () => {
    renderComposer()
    const image = new File(['pixels'], 'screenshot.png', { type: 'image/png' })
    fireEvent.paste(screen.getByTestId('composer-input'), {
      clipboardData: {
        files: [],
        items: [
          { kind: 'string', getAsFile: () => null },
          { kind: 'file', getAsFile: () => null },
          { kind: 'file', getAsFile: () => image },
        ],
      },
    })
    expect(state().attachments).toHaveLength(1)
    expect(state().attachments[0].file).toBe(image)
  })

  it('普通文本粘贴交给输入框,不生成附件', () => {
    renderComposer()
    const unhandled = fireEvent.paste(screen.getByTestId('composer-input'), {
      clipboardData: {
        files: [],
        items: [{ kind: 'string', getAsFile: () => null }],
        getData: () => '普通文本',
      },
    })
    expect(unhandled).toBe(true)
    expect(state().attachments).toEqual([])
  })

  it('拖进输入框的文件保留内容,可直接点击发送', () => {
    renderComposer()
    const file = drop('dragged.txt')
    fireEvent.drop(screen.getByTestId('composer-input'), { dataTransfer: { files: [file] } })
    expect(state().attachments[0].file).toBe(file)
    fireEvent.click(screen.getByLabelText('发送'))
    expect(handedFiles).toEqual([[file]])
    expect(handed.at(-1)).toEqual({ kind: 'text', text: '', attachments: 1 })
    expect(state().attachments).toEqual([])
  })

  it('📎 进来几张就有几张卡,计数徽念总数;删一张其余就位', () => {
    const { container } = renderComposer()
    attach(container, ['a.log', 'b.png'])
    const stack = screen.getByLabelText('附件')
    expect(within(stack).getAllByLabelText('移除附件')).toHaveLength(2)
    expect(within(stack).getByText('2')).toBeTruthy()

    fireEvent.click(within(stack).getAllByLabelText('移除附件')[0])
    expect(state().attachments).toHaveLength(1)
    expect(within(screen.getByLabelText('附件')).getByText('1')).toBeTruthy()
  })

  it('离开摞带 200ms 宽限,再进即取消(卡缝与删卡的瞬间出界不塌摞)', () => {
    vi.useFakeTimers()
    const { container } = renderComposer()
    attach(container, ['a.log'])
    const stack = screen.getByLabelText('附件')

    fireEvent.mouseEnter(stack)
    expect(state().attOpen).toBe(true)

    fireEvent.mouseLeave(stack)
    act(() => vi.advanceTimersByTime(120))
    expect(state().attOpen).toBe(true)

    fireEvent.mouseEnter(stack)
    act(() => vi.advanceTimersByTime(400))
    expect(state().attOpen).toBe(true)

    fireEvent.mouseLeave(stack)
    act(() => vi.advanceTimersByTime(200))
    expect(state().attOpen).toBe(false)
  })
})

describe('发送', () => {
  it('空话不发;有话就交出去,附件随消息一起离开,输入框清空', () => {
    const { container } = renderComposer()
    const box = screen.getByRole('textbox', { name: /说点什么/ })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.click(screen.getByLabelText('发送'))
    expect(handed).toHaveLength(0)

    fireEvent.change(input, { target: { files: [new File(['x'], 'a.log')] } })
    type(box, '把徽标那处也改了')
    fireEvent.click(screen.getByLabelText('发送'))
    expect(handed.at(-1)).toEqual({
      kind: 'text',
      text: '把徽标那处也改了',
      attachments: 1,
    })
    expect(state().attachments).toHaveLength(0)
    expect(box.textContent).toBe('')
  })

  it.each([
    ['标准问法 isComposing', { isComposing: true }],
    ['老实现 keyCode 229', { keyCode: 229 }],
  ])('组字确认的那一下回车不发送(%s),随后的真回车发且只发一条', (_label, composing) => {
    renderComposer()
    const box = screen.getByRole('textbox', { name: /说点什么/ })
    type(box, 'hi')

    fireEvent.keyDown(box, { key: 'Enter', ...composing })
    expect(handed, '组字期间的回车属于输入法,不该交出去').toHaveLength(0)

    fireEvent.keyDown(box, { key: 'Enter' })
    expect(handed).toEqual([{ kind: 'text', text: 'hi', attachments: 0 }])
  })

  it('组字期间上下键归输入法,不去翻抽屉的选中项', async () => {
    vi.useFakeTimers()
    renderComposer()
    const box = screen.getByRole('textbox', { name: /说点什么/ })
    type(box, '看看 @')
    expect(state().drawerKind).toEqual(pickDrawer('@'))
    await settleMentions()
    const before = state().pickIndex

    fireEvent.keyDown(box, { key: 'ArrowDown', isComposing: true })
    expect(state().pickIndex).toBe(before)

    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(state().pickIndex).not.toBe(before)
  })
})

describe('模型面板只列当前服务商的模型,并标出当前项', () => {
  const roster = [{ id: 'deepseek', name: 'DeepSeek' }, { id: 'xai', name: 'Grok' }]

  function stageModels() {
    providersQuery.patch(roster)
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'xai',
        configs: {
          deepseek: providerModelPrefs({ model: 'deepseek-v4-flash', selectedModels: ['deepseek-v4-flash'] }),
          xai: providerModelPrefs({ model: 'grok-4.6', selectedModels: ['grok-4.5', 'grok-4.6'] }),
        },
      },
      custom: [],
    })
    catalogQuery.get(catalogKey('deepseek')).patch([openRouterModel('deepseek-v4-flash', 1_000_000)])
    catalogQuery.get(catalogKey('xai')).patch([openRouterModel('grok-4.5', 500_000), openRouterModel('grok-4.6', 500_000)])
  }

  it('当前模型那一行带 data-current,其它服务商的模型不在面板里', () => {
    stageModels()
    renderComposer()
    fireEvent.click(modelPill())
    expect(screen.getByTestId('model-row-grok-4.6').dataset.current).toBe('true')
    expect(screen.getByTestId('model-row-grok-4.5').dataset.current).toBeUndefined()
    expect(screen.queryByTestId('model-row-deepseek-v4-flash')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('model-row-grok-4.6'))
  })

  it('目录读数刷新不会把当前项挪走', () => {
    stageModels()
    renderComposer()
    fireEvent.click(modelPill())
    act(() => catalogQuery.get(catalogKey('xai')).patch([
      openRouterModel('grok-4.5', 1_000_000), openRouterModel('grok-4.6', 1_000_000),
    ]))
    expect(screen.getByTestId('model-row-grok-4.6').dataset.current).toBe('true')
  })

  it('More providers 只换列表,不切 provider;选了模型才切过去', () => {
    stageModels()
    renderComposer()
    fireEvent.click(modelPill())
    fireEvent.click(screen.getByTestId('model-more-providers'))
    fireEvent.click(screen.getByTestId('provider-option-deepseek'))
    expect(state().drawerKind).toBe('model')
    expect(screen.queryByTestId('providers-pop')).toBeNull()
    expect(useModelsSource.getState().pending).toBeNull()
    expect(screen.getByTestId('model-row-deepseek-v4-flash')).toBeTruthy()
    expect(screen.queryByTestId('model-row-grok-4.6')).toBeNull()
    expect(screen.getByTestId('model-row-deepseek-v4-flash').dataset.current).toBeUndefined()
    fireEvent.click(screen.getByTestId('model-row-deepseek-v4-flash'))
    expect(state().drawerKind).toBeNull()
    expect(useModelsSource.getState().pending).toEqual({ provider: 'deepseek', model: 'deepseek-v4-flash' })
  })

  it('名册晚到时仍按当前 provider/model 标出当前项', () => {
    stageModels()
    providersQuery.patch([])
    renderComposer()
    fireEvent.click(modelPill())
    act(() => providersQuery.patch(roster))
    expect(screen.getByTestId('model-row-grok-4.6').dataset.current).toBe('true')
  })
})

describe('抽屉列表封顶之后:选中项要滚进视野', () => {
  it('↑↓ 换选中项时,对那一行调 scrollIntoView({ block: "nearest" })', async () => {
    const original = Element.prototype.scrollIntoView
    const targets: HTMLElement[] = []
    const opts: (ScrollIntoViewOptions | boolean | undefined)[] = []
    const scrollIntoView = vi.fn(function (
      this: HTMLElement,
      arg?: ScrollIntoViewOptions | boolean,
    ) {
      targets.push(this)
      opts.push(arg)
    })
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      vi.useFakeTimers()
      renderComposer()
      const box = inputBox()
      type(box, '看看 @')
      await settleMentions()

      scrollIntoView.mockClear()
      targets.length = 0
      opts.length = 0
      fireEvent.keyDown(box, { key: 'ArrowDown' })
      expect(state().pickIndex).toBe(1)

      expect(scrollIntoView).toHaveBeenCalled()
      expect(opts.at(-1)).toMatchObject({ block: 'nearest' })

      const target = targets.at(-1)
      expect(target?.className ?? '').toMatch(/pickSel/)
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })
})

describe('抽屉候选:hover 不许影响 select', () => {
  it('鼠标经过第二条,选中位一格不动', async () => {
    vi.useFakeTimers()
    renderComposer()
    const box = inputBox()
    type(box, '看看 @')
    await settleMentions()

    expect(state().pickIndex).toBe(0)
    const rows = screen.getAllByRole('button').filter((el) => /pickRow/.test(el.className))
    expect(rows.length).toBeGreaterThan(1)
    act(() => void fireEvent.mouseEnter(rows[1]))
    expect(state().pickIndex).toBe(0)
    expect(rows[0].className).toMatch(/pickSel/)
    expect(rows[1].className).not.toMatch(/pickSel/)
  })

  it('滚入视野之后补来的那发合成 mouseenter,同样拽不走选中位', async () => {
    vi.useFakeTimers()
    renderComposer()
    const box = inputBox()
    type(box, '看看 @')
    await settleMentions()

    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(state().pickIndex).toBe(1)
    const rows = screen.getAllByRole('button').filter((el) => /pickRow/.test(el.className))
    act(() => void fireEvent.mouseEnter(rows[0]))
    expect(state().pickIndex).toBe(1)
  })
})

describe('发送键的两副面孔:闲时发送,忙时停止', () => {
  const busy = () => act(() => useChatSource.setState({ activeMessageId: 'a1' }))
  const sendBtn = () => screen.getByTestId('composer-send')

  it('闲时:aria-label 是发送,data-mode 说的也是 send', () => {
    renderComposer()
    expect(sendBtn().getAttribute('data-mode')).toBe('send')
    expect(sendBtn().getAttribute('aria-label')).toBe('发送')
  })

  it('忙时同一颗按钮换脸:label 变「停止生成」,点它是交出一次 abort 而不是发消息', () => {
    renderComposer()
    const box = screen.getByRole('textbox', { name: /说点什么/ })
    type(box, '这句话不该在这时候被发出去')
    busy()

    expect(sendBtn().getAttribute('data-mode')).toBe('stop')
    expect(sendBtn().getAttribute('aria-label')).toBe('停止生成')

    fireEvent.click(sendBtn())
    expect(aborts).toBe(1)
    expect(handed).toHaveLength(0)
    expect(box.textContent).toBe('这句话不该在这时候被发出去')
  })

  it('Esc 停止是两段式(08-31 拍板对齐 Vue):第一下只预备并换占位话,窗口内第二下才停', () => {
    renderComposer()
    const box = screen.getByRole('textbox', { name: /说点什么/ })
    box.focus()
    busy()

    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(aborts).toBe(0)
    expect(box.getAttribute('data-placeholder')).toBe('再按一次 Esc 停止生成')

    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(aborts).toBe(1)
    expect(box.getAttribute('data-placeholder')).toBe('说点什么…( @ 文件 · / 命令 )')
  })

  it('预备窗口过期后再按 Esc 只是重新预备;引擎收尾也拆预备', () => {
    vi.useFakeTimers()
    try {
      renderComposer()
      const box = screen.getByRole('textbox', { name: /说点什么/ })
      box.focus()
      busy()

      act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
      act(() => void vi.advanceTimersByTime(2100))
      act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
      expect(aborts).toBe(0)
      act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
      expect(aborts).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('抽屉开着时 Esc 先收抽屉 —— 看得见的那层先退,这一下不会顺手停掉一轮', () => {
    renderComposer()
    fireEvent.click(modelPill())
    expect(state().drawerKind).toBe('model')
    busy()

    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(state().drawerKind).toBeNull()
    expect(aborts).toBe(0)
  })

  it('这块面不是当前时 Esc 不停 —— 别处按 Esc 退层不该顺手掐掉后台那一轮', () => {
    renderComposer()
    busy()
    const elsewhere = document.createElement('div')
    elsewhere.tabIndex = -1
    document.body.append(elsewhere)
    act(() => {
      const root = focusTree.register('root', null)
      root.setRoot(elsewhere)
      root.activate('programmatic')
    })

    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    act(() => void fireEvent.keyDown(window, { key: 'Escape' }))
    expect(aborts).toBe(0)
  })
})

describe('首开草稿态:没有会话时发送 = 先建一条,再把这句话发进去', () => {
  const sendBtn = () => screen.getByLabelText('发送')
  const box = () => screen.getByRole('textbox', { name: /说点什么/ })

  it('只有粘贴文件也会建会话,文件交给刚建的会话', async () => {
    hasSession = false
    renderComposer()
    const file = new File(['first attachment'], 'first.txt', { type: 'text/plain' })
    fireEvent.paste(box(), { clipboardData: { files: [file] } })

    await act(async () => void fireEvent.keyDown(box(), { key: 'Enter' }))

    expect(starts).toBe(1)
    expect(handedTo).toEqual(['created-1'])
    expect(handedFiles).toEqual([[file]])
    expect(handed).toEqual([{ kind: 'text', text: '', attachments: 1 }])
    expect(state().attachments).toEqual([])
  })

  it('仅文件的首条消息建会话失败,保留附件供再次发送', async () => {
    hasSession = false
    answerStart = async () => undefined
    renderComposer()
    const file = new File(['keep me'], 'retry.txt')
    fireEvent.paste(box(), { clipboardData: { files: [file] } })

    await act(async () => void fireEvent.click(sendBtn()))

    expect(starts).toBe(1)
    expect(handed).toEqual([])
    expect(state().attachments[0].file).toBe(file)
  })

  it('恰好建一条会话,原话发进去,输入框清空', async () => {
    hasSession = false
    renderComposer()
    type(box(), '先建一条会话再说')

    await act(async () => void fireEvent.click(sendBtn()))

    expect(starts).toBe(1)
    expect(handed).toEqual([{ kind: 'text', text: '先建一条会话再说', attachments: 0 }])
    expect(box().textContent).toBe('')
    expect(handedTo).toEqual(['created-1'])
  })

  it('空话不建会话 —— 「开始一段对话」的前提是真有一句话要说', async () => {
    hasSession = false
    renderComposer()

    await act(async () => void fireEvent.click(sendBtn()))

    expect(starts).toBe(0)
    expect(handed).toHaveLength(0)
  })

  it('建会话在飞时第二下当没按:不建第二条、不双发,话还在框里', async () => {
    hasSession = false
    let release: (id: string | undefined) => void = () => undefined
    answerStart = () =>
      new Promise((resolve) => {
        release = resolve
      })
    renderComposer()
    type(box(), 'hi')

    fireEvent.click(sendBtn())
    fireEvent.click(sendBtn())
    expect(starts).toBe(1)
    expect(box().textContent, '被忽略的那一下无损:话没被清掉').toBe('hi')

    await act(async () => {
      release('created-1')
      await Promise.resolve()
    })

    expect(starts).toBe(1)
    expect(handed).toEqual([{ kind: 'text', text: 'hi', attachments: 0 }])
    expect(box().textContent).toBe('')

    type(box(), '第二句')
    await act(async () => void fireEvent.click(sendBtn()))
    expect(starts).toBe(1)
    expect(handed).toHaveLength(2)
  })

  it('建不成:话留在框里,这一层不再加第二条提示(编排点已经说过了)', async () => {
    hasSession = false
    answerStart = async () => undefined
    renderComposer()
    type(box(), '这句话不能丢')

    await act(async () => void fireEvent.click(sendBtn()))

    expect(starts).toBe(1)
    expect(handed).toHaveLength(0)
    expect(box().textContent).toBe('这句话不能丢')
  })
})

describe('律③:切模型在飞时,药丸自报忙、抽屉不接第二下', () => {
  const SESSION = 's1'
  const updates: string[] = []
  let land: (value: { success: boolean }) => void = () => undefined

  const pill = () => screen.getAllByRole('button').find((b) => b.hasAttribute('aria-expanded'))!
  const row = () =>
    screen
      .getAllByRole('button')
      .find((b) => !b.hasAttribute('aria-expanded') && (b.textContent ?? '').includes('grok-4'))!

  beforeEach(() => {
    updates.length = 0
    configureModelsPort({
      ready: async () => undefined,
      listProviders: async () => ({ success: true, providers: [] }),
      readProviderSettings: async () => ({ success: false, error: '这组用例不走取数口' }),
      readSettings: async () => ({ success: true, settings: {} as never }),
      updateSessionModel: async (_sessionId, _provider, model) => {
        updates.push(model)
        return new Promise((resolve) => {
          land = resolve
        })
      },
    })
  })

  afterEach(async () => {
    await act(async () => {
      land({ success: true })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    configureModelsPort(undefined)
  })

  it('在飞时药丸 aria-busy,而且它自己不被禁用', async () => {
    renderComposer(SESSION)
    fireEvent.click(pill())
    await act(async () => void fireEvent.click(row()))

    expect(updates).toEqual(['grok-4'])
    expect(pill().getAttribute('aria-busy')).toBe('true')
    expect(pill().hasAttribute('disabled')).toBe(false)

    await act(async () => land({ success: true }))
    expect(pill().getAttribute('aria-busy')).toBe('false')
  })

  it('在飞时抽屉的第二下**不发**(闸在 commit,不在 store)', async () => {
    renderComposer(SESSION)
    fireEvent.click(pill())
    await act(async () => void fireEvent.click(row()))
    expect(updates).toEqual(['grok-4'])
    expect(state().drawerKind).toBeNull()

    fireEvent.click(pill())
    await act(async () => void fireEvent.click(row()))
    expect(updates).toEqual(['grok-4'])
    expect(state().drawerKind).toBe('model')
  })
})

describe('选中即默认', () => {
  const pill = () => screen.getAllByRole('button').find((b) => b.hasAttribute('aria-expanded'))!
  const rowOf = (text: string) =>
    screen
      .getAllByRole('button')
      .find((b) => !b.hasAttribute('aria-expanded') && (b.textContent ?? '').includes(text))!

  afterEach(() => {
    configureProviderSettingsPort(undefined)
    act(() => {
      useProviderSettings.getState().reset()
    })
  })

  it('点一行:这个空间的默认那一对当场写成它', async () => {
    const writes: {
      provider?: string
      providers?: Record<string, { model?: string; selectedModels?: string[] }>
    }[] = []
    const space = {
      provider: 'xai',
      providers: { xai: { model: 'grok-4', selectedModels: ['grok-4', 'grok-4-fast'] } },
      customProviders: [],
    }
    configureProviderSettingsPort(
      fakeProviderPort({
        readSettings: async () => ({ success: true, settings: { ai: {} } as never }),
        readProviderSettings: async () => ({ success: true, ai: space as never }),
        writeProviderSettings: async (request) => {
          writes.push(request.ai as never)
          return { success: true, ai: request.ai }
        },
      }),
    )
    providersQuery.patch([{ id: 'xai', name: 'xAI' }])
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'xai',
        configs: {
          xai: providerModelPrefs({ selectedModels: ['grok-4', 'grok-4-fast'], model: 'grok-4' }),
        },
      },
      custom: [],
    })

    renderComposer()
    fireEvent.click(pill())
    await act(async () => {
      fireEvent.click(rowOf('grok-4-fast'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(writes).toHaveLength(1)
    expect(writes[0].provider).toBe('xai')
    expect(writes[0].providers?.xai.model).toBe('grok-4-fast')
    expect(writes[0].providers?.xai.selectedModels).toEqual(['grok-4', 'grok-4-fast'])
  })
})

describe('庚:模型选择器带思考档位', () => {
  const pill = () => screen.getAllByRole('button').find((b) => b.hasAttribute('aria-expanded'))!
  const effortRow = () => screen.getByTestId('model-effort-row')
  const ladder = () => screen.queryByTestId('effort-pop')
  const rungs = () =>
    screen.queryAllByTestId(/^effort-rung-/).map((r) => (r.textContent ?? '').trim())
  const openEffort = () => {
    if (!screen.queryByTestId('effort-pop')) fireEvent.click(effortRow())
  }

  function stage(
    modelId: string,
    caps: Partial<OpenRouterModel>,
    stored: { thinking?: Record<string, boolean>; thinkingEffort?: Record<string, never> } = {},
  ): void {
    providersQuery.patch([{ id: 'xai', name: 'xAI' }])
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'xai',
        configs: {
          xai: providerModelPrefs({
            selectedModels: [modelId],
            model: modelId,
            ...stored,
          }),
        },
      },
      custom: [],
    })
    catalogQuery.reset()
    catalogQuery.get(catalogKey('xai')).patch([openRouterModel(modelId, 200_000, caps)])
  }

  const THINKS_4 = {
    thinkingLevels: ['low', 'medium', 'high', 'max'],
    thinkingToggleable: true,
    thinkingDefaultOn: false,
    thinkingDefaultLevel: 'high',
  } as Partial<OpenRouterModel>

  afterEach(() => {
    configureProviderSettingsPort(undefined)
    act(() => {
      useProviderSettings.getState().reset()
    })
  })


  it('deepseek 那一形(两档 + 可关)→ 关 / 高 / 最大', () => {
    stage('deepseek-v4-pro', {
      thinkingLevels: ['high', 'max'],
      thinkingToggleable: true,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'high',
    })
    renderComposer()
    fireEvent.click(pill())
    openEffort()
    expect(rungs()).toEqual(['off', 'high', 'max'])
  })

  it('gpt-5 那一形(不可关)→ 阶梯上**没有**「关」,为什么没有收进「思考」旁的「?」', () => {
    stage('gpt-5', {
      thinkingLevels: ['minimal', 'low', 'medium', 'high'],
      thinkingToggleable: false,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'medium',
    })
    renderComposer()
    fireEvent.click(pill())
    openEffort()
    expect(rungs().some((text) => text.startsWith('off'))).toBe(false)
    expect(rungs()).toHaveLength(4)
  })

  it('kimi k3 那一形(一档 + 可关)→ 关 / 最大', () => {
    stage('kimi-k3', {
      thinkingLevels: ['max'],
      thinkingToggleable: true,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'max',
    })
    renderComposer()
    fireEvent.click(pill())
    openEffort()
    expect(rungs()).toEqual(['off', 'max'])
  })

  it('qwen3.5 那一形(能开关但一档都没有)→ 只有开 / 关', () => {
    stage('qwen3.5-max', {
      thinkingLevels: [],
      thinkingToggleable: true,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'high',
    })
    renderComposer()
    fireEvent.click(pill())
    openEffort()
    expect(rungs()).toEqual(['off', 'on'])
  })

  it('不思考的型 → 一句实话,一个控件都不画', () => {
    stage('deepseek-chat', { thinkingLevels: null })
    renderComposer()
    fireEvent.click(pill())
    expect(ladder()).toBeNull()
    expect(effortRow().textContent).toContain('不支持思考')
    expect(effortRow().hasAttribute('disabled')).toBe(true)
  })


  it('点一档:两张表一起写(只写档不写开关,发送链会当没设过)', async () => {
    const writes: { thinkingByModel?: unknown; thinkingEffortByModel?: unknown }[] = []
    configureProviderSettingsPort(
      fakeProviderPort({
        readSettings: async () => ({
          success: true,
          settings: { ai: { providers: { xai: { model: 'grok-4', selectedModels: ['grok-4'] } } } } as never,
        }),
        readProviderSettings: async () => ({
          success: true,
          ai: {
            provider: 'xai',
            providers: { xai: { model: 'grok-4', selectedModels: ['grok-4'] } },
            customProviders: [],
          } as never,
        }),
        writeProviderSettings: async (request) => {
          writes.push((request.ai?.providers?.xai ?? {}) as never)
          return { success: true, ai: request.ai }
        },
      }),
    )
    stage('grok-4', THINKS_4)
    renderComposer()
    fireEvent.click(pill())
    openEffort()

    await act(async () => {
      fireEvent.click(screen.getByTestId('effort-rung-high'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(writes).toHaveLength(1)
    expect(writes[0].thinkingByModel).toEqual({ 'grok-4': true })
    expect(writes[0].thinkingEffortByModel).toEqual({ 'grok-4': 'high' })
    expect(state().drawerKind).toBeNull()
  })

  it('点「关」:只写开关那一张表,不给它钉一个档', async () => {
    const writes: { thinkingByModel?: unknown; thinkingEffortByModel?: unknown }[] = []
    configureProviderSettingsPort(
      fakeProviderPort({
        readSettings: async () => ({
          success: true,
          settings: { ai: { providers: { xai: { model: 'grok-4', selectedModels: ['grok-4'] } } } } as never,
        }),
        readProviderSettings: async () => ({
          success: true,
          ai: {
            provider: 'xai',
            providers: { xai: { model: 'grok-4', selectedModels: ['grok-4'] } },
            customProviders: [],
          } as never,
        }),
        writeProviderSettings: async (request) => {
          writes.push((request.ai?.providers?.xai ?? {}) as never)
          return { success: true, ai: request.ai }
        },
      }),
    )
    stage('grok-4', THINKS_4, { thinking: { 'grok-4': true } })
    renderComposer()
    fireEvent.click(pill())
    openEffort()

    await act(async () => {
      fireEvent.click(screen.getByTestId('effort-rung-off'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(writes[0].thinkingByModel).toEqual({ 'grok-4': false })
    expect(writes[0].thinkingEffortByModel).toBeUndefined()
  })


  it('思考档位面板浮在主面板外侧,主面板里的模型列表保持原样', () => {
    stage('grok-4', THINKS_4)
    renderComposer()
    fireEvent.click(pill())
    openEffort()
    const panel = document.querySelector('[class*="modelPanel"]') as HTMLElement
    const pop = screen.getByTestId('effort-pop')
    expect(panel.contains(pop)).toBe(false)
    expect(screen.getByTestId('model-row-grok-4')).toBeTruthy()
  })

  it('ACP agent:右栏换成 agent 自述的选项,改一格原样交回', async () => {
    providersQuery.patch([{ id: 'acp', name: 'ACP' }])
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'acp',
        configs: { acp: providerModelPrefs({ selectedModels: ['claude-code'], model: 'claude-code' }) },
      },
      custom: [],
    })
    catalogQuery.reset()
    catalogQuery.get(catalogKey('acp')).patch([])
    acpOptionsQuery.reset()
    const requests: unknown[] = []
    const writes: unknown[] = []
    let model = 'opus'
    const options = () => [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        currentValue: model,
        choices: [
          { value: 'opus', name: 'Opus' },
          { value: 'sonnet', name: 'Sonnet' },
        ],
      },
    ]
    configureAcpOptionsPort({
      sessionOptions: async (request) => {
        requests.push(request)
        return { success: true, options: options(), live: false }
      },
      setSessionOption: async (request) => {
        writes.push(request)
        model = request.value
        return { success: true, options: options(), live: false }
      },
    })

    renderComposer()
    fireEvent.click(pill())
    await act(async () => {
      await Promise.resolve()
    })
    const card = await screen.findByTestId('agent-options-card')
    expect(screen.queryByTestId('model-detail-card')).toBeNull()
    expect(requests).toEqual([{ agentId: 'claude-code' }])
    expect(within(card).getByText('发出第一条消息后生效')).toBeTruthy()

    fireEvent.click(within(card).getByRole('combobox', { name: 'Model' }))
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Sonnet/ }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(writes).toEqual([{ agentId: 'claude-code', optionId: 'model', value: 'sonnet' }])
    expect(within(card).getByRole('combobox', { name: 'Model' }).textContent).toContain('Sonnet')
    configureAcpOptionsPort(undefined)
  })

  it('ACP agent:真指针按下 Model / Mode 的选项,抽屉不关、值原样交回', async () => {
    providersQuery.patch([{ id: 'acp', name: 'ACP' }])
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'acp',
        configs: { acp: providerModelPrefs({ selectedModels: ['claude-code'], model: 'claude-code' }) },
      },
      custom: [],
    })
    catalogQuery.reset()
    catalogQuery.get(catalogKey('acp')).patch([])
    acpOptionsQuery.reset()
    const writes: unknown[] = []
    const current: Record<string, string> = { mode: 'default', model: 'fable' }
    const options = () => [
      {
        id: 'mode',
        name: 'Mode',
        category: 'mode',
        currentValue: current.mode,
        choices: [
          { value: 'default', name: 'Default' },
          { value: 'plan', name: 'Plan' },
        ],
      },
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        currentValue: current.model,
        choices: [
          { value: 'fable', name: 'Fable 5.1' },
          { value: 'opus', name: 'Opus 5.5' },
        ],
      },
    ]
    configureAcpOptionsPort({
      sessionOptions: async () => ({ success: true, options: options(), live: false }),
      setSessionOption: async (request) => {
        writes.push(request)
        current[request.optionId] = request.value
        return { success: true, options: options(), live: false }
      },
    })
    const press = (el: Element) => {
      fireEvent.pointerDown(el)
      fireEvent.pointerUp(el)
      fireEvent.click(el)
    }
    const settle = async () => {
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
    }

    try {
      renderComposer()
      press(pill())
      await settle()
      let card = await screen.findByTestId('agent-options-card')

      press(within(card).getByRole('combobox', { name: 'Model' }))
      const modelList = screen.getByRole('listbox')
      expect(card.contains(modelList)).toBe(false)
      press(within(modelList).getByRole('option', { name: /Opus 5\.5/ }))
      await settle()

      expect(screen.getByTestId('agent-options-card')).toBeTruthy()
      expect(state().drawerKind).toBe('model')
      expect(writes).toEqual([{ agentId: 'claude-code', optionId: 'model', value: 'opus' }])
      card = screen.getByTestId('agent-options-card')
      expect(within(card).getByRole('combobox', { name: 'Model' }).textContent).toContain('Opus 5.5')

      press(within(card).getByRole('combobox', { name: 'Mode' }))
      press(within(screen.getByRole('listbox')).getByRole('option', { name: /Plan/ }))
      await settle()

      expect(screen.getByTestId('agent-options-card')).toBeTruthy()
      expect(state().drawerKind).toBe('model')
      expect(writes).toEqual([
        { agentId: 'claude-code', optionId: 'model', value: 'opus' },
        { agentId: 'claude-code', optionId: 'mode', value: 'plan' },
      ])
    } finally {
      configureAcpOptionsPort(undefined)
    }
  })

  function stageAgentSession(): void {
    providersQuery.patch([
      { id: 'deepseek', name: 'DeepSeek' },
      { id: 'acp', name: 'ACP' },
    ])
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'acp',
        configs: {
          deepseek: providerModelPrefs({ model: 'deepseek-flash', selectedModels: ['deepseek-flash'] }),
          acp: providerModelPrefs({ selectedModels: ['pi'], model: 'pi' }),
        },
      },
      custom: [],
    })
    catalogQuery.reset()
    catalogQuery.get(catalogKey('deepseek')).patch([openRouterModel('deepseek-flash', 1_000_000)])
    catalogQuery.get(catalogKey('acp')).patch([])
    const pi = {
      config: { id: 'pi', name: 'Pi', enabled: true, command: 'pi' },
      status: 'disconnected',
      sessionCount: 0,
      activePromptCount: 0,
      source: 'builtin',
      detect: { installed: true, checkedAt: 1 },
    } as unknown as ACPAgentState
    resetAcpAgentsSource()
    acpAgentsQuery.reset()
    configureAcpAgentsPort({
      ready: async () => undefined,
      getAgents: async () => ({ success: true, agents: [pi] }),
      onAgentState: () => () => {},
    } as unknown as Parameters<typeof configureAcpAgentsPort>[0])
  }

  it('agent 会话:左栏顶上一句「离开 pi」、右卡写名字 + 一句「改的是它自己的模型」,键盘序不多一格', async () => {
    stageAgentSession()
    acpOptionsQuery.reset()
    configureAcpOptionsPort({
      sessionOptions: async () => ({
        success: true,
        live: false,
        options: [
          {
            id: 'model',
            name: 'Model',
            category: 'model',
            currentValue: 'opus',
            choices: [
              { value: 'opus', name: 'Opus' },
              { value: 'sonnet', name: 'Sonnet' },
            ],
          },
        ],
      }),
      setSessionOption: async () => ({ success: true, options: [], live: false }),
    })
    try {
      renderComposer()
      fireEvent.click(pill())
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      const card = await screen.findByTestId('agent-options-card')
      expect(within(card).getByText('Pi')).toBeTruthy()
      expect(within(card).queryByText('pi')).toBeNull()
      expect(card.querySelector('[data-agent-option="model"] [role="combobox"]')).toBeTruthy()
      expect(within(card).getByTestId('agent-model-note').textContent).toBe('这里改的是 Pi 自己用哪个模型')

      const note = screen.getByTestId('picker-leave-agent-note')
      expect(note.textContent).toBe('选下面的模型 = 这条会话改用模型服务,不再由 Pi 处理')
      expect(note.tagName).toBe('DIV')
      expect(note.hasAttribute('tabindex')).toBe(false)
      expect(note.getAttribute('role')).toBeNull()
      const firstRow = screen.getAllByRole('button').find((b) => /pickRow/.test(b.className))!
      expect(note.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      const rowButtons = screen.getAllByRole('button').filter((b) => /pickRow/.test(b.className))
      expect(rowButtons).toHaveLength(2)
      const selected = () => rowButtons.find((b) => /pickSel/.test(b.className))?.textContent ?? ''
      expect(selected()).toContain('Pi')
      const input = screen.getByLabelText('搜索模型或服务商…')
      fireEvent.keyDown(input, { key: 'ArrowUp' })
      expect(selected()).toContain('deepseek-flash')
      fireEvent.keyDown(input, { key: 'ArrowUp' })
      expect(selected()).toContain('deepseek-flash')
    } finally {
      configureAcpOptionsPort(undefined)
      configureAcpAgentsPort(undefined)
      resetAcpAgentsSource()
      acpAgentsQuery.reset()
    }
  })

  it('agent 选项读不到:左栏那一句照旧在,右卡没有 model 那一格也就没有那一句', async () => {
    stageAgentSession()
    acpOptionsQuery.reset()
    configureAcpOptionsPort({
      sessionOptions: async () => ({ success: false, error: 'boom' }),
      setSessionOption: async () => ({ success: false, error: 'boom' }),
    } as unknown as Parameters<typeof configureAcpOptionsPort>[0])
    try {
      renderComposer()
      fireEvent.click(pill())
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      const card = await screen.findByTestId('agent-options-card')
      expect(within(card).getByText('Pi')).toBeTruthy()
      expect(within(card).queryByTestId('agent-model-note')).toBeNull()
      expect(screen.getByTestId('picker-leave-agent-note').textContent).toContain('Pi')
    } finally {
      configureAcpOptionsPort(undefined)
      configureAcpAgentsPort(undefined)
      resetAcpAgentsSource()
      acpAgentsQuery.reset()
    }
  })

  it('普通模型会话:两句都不出现', async () => {
    stage('grok-4', THINKS_4)
    renderComposer()
    fireEvent.click(pill())
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByTestId('model-picker-menu')).toBeTruthy()
    expect(screen.queryByTestId('picker-leave-agent-note')).toBeNull()
    expect(screen.queryByTestId('agent-model-note')).toBeNull()
  })


  async function pillText(
    caps: Partial<OpenRouterModel>,
    stored: { thinking?: Record<string, boolean>; thinkingEffort?: Record<string, never> } = {},
  ): Promise<string> {
    stage('m-1', caps, stored)
    renderComposer()
    await act(async () => {
      await Promise.resolve()
    })
    return pill().textContent ?? ''
  }

  it('不思考的型:药丸只写名,不留一个孤零零的间隔点', async () => {
    expect(await pillText({ thinkingLevels: null })).toBe('m-1')
  })

  it('明确关掉:写原语 off', async () => {
    expect(await pillText(THINKS_4, { thinking: { 'm-1': false } })).toContain('off')
  })

  it('明确开着并钉了档:写那一档', async () => {
    expect(
      await pillText(THINKS_4, {
        thinking: { 'm-1': true },
        thinkingEffort: { 'm-1': 'max' } as never,
      }),
    ).toContain('max')
  })

  it('不可关、没设过:写 profile 的缺省档(那一发真的会这么跑)', async () => {
    expect(
      await pillText({
        thinkingLevels: ['low', 'medium', 'high'],
        thinkingToggleable: false,
        thinkingDefaultOn: true,
        thinkingDefaultLevel: 'medium',
      }),
    ).toContain('medium')
  })

  it('可关、没设过、服务端缺省不想:写原语 off', async () => {
    expect(await pillText(THINKS_4)).toContain('off')
  })

  it('能开关但一档都没有、开着:写「开」', async () => {
    expect(
      await pillText(
        {
          thinkingLevels: [],
          thinkingToggleable: true,
          thinkingDefaultOn: true,
          thinkingDefaultLevel: 'high',
        },
        { thinking: { 'm-1': true } },
      ),
    ).toContain('on')
  })


  async function pillFaces(
    caps: Partial<OpenRouterModel>,
    stored: { thinking?: Record<string, boolean>; thinkingEffort?: Record<string, never> } = {},
  ): Promise<{ label: string; text: string }> {
    stage('m-1', caps, stored)
    renderComposer()
    await act(async () => {
      await Promise.resolve()
    })
    const el = pill()
    return { label: el.getAttribute('aria-label') ?? '', text: el.textContent ?? '' }
  }

  it('有档的型:无障碍名把那一档也念出来,而且念的就是屏幕上那个词', async () => {
    const { label, text } = await pillFaces(THINKS_4, {
      thinking: { 'm-1': true },
      thinkingEffort: { 'm-1': 'max' } as never,
    })
    expect(label).toBe('选择模型:m-1,思考 max')
    expect(text).toContain('max')
    expect(label).toContain('max')
  })

  it('不思考的型:仍是旧名 —— 不念一个「思考 无」出来', async () => {
    const { label, text } = await pillFaces({ thinkingLevels: null })
    expect(label).toBe('选择模型:m-1')
    expect(text).toBe('m-1')
  })
})


describe('模型面板的能力提示', () => {
  function stageCaps() {
    providersQuery.patch([{ id: 'xai', name: 'xAI' }])
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'xai',
        configs: {
          xai: providerModelPrefs({
            selectedModels: ['m-full', 'm-novision', 'm-image', 'm-embed'],
            model: 'm-full',
          }),
        },
      },
      custom: [],
    })
    catalogQuery.reset()
    catalogQuery.get(catalogKey('xai')).patch([
      openRouterModel('m-full', 200_000, {
        architecture: { modality: '', input_modalities: ['text', 'image', 'pdf'], output_modalities: ['text'], tokenizer: '' },
        supported_parameters: ['tools', 'reasoning'],
      } as Partial<OpenRouterModel>),
      openRouterModel('m-novision', 200_000, {
        architecture: { modality: '', input_modalities: ['text'], output_modalities: ['text'], tokenizer: '' },
        supported_parameters: ['tools', 'reasoning'],
      } as Partial<OpenRouterModel>),
      openRouterModel('m-image', 200_000, {
        architecture: { modality: '', input_modalities: ['text'], output_modalities: ['image'], tokenizer: '' },
        supported_parameters: [],
      } as Partial<OpenRouterModel>),
      openRouterModel('m-embed', 200_000, {
        architecture: { modality: '', input_modalities: ['text'], output_modalities: ['embeddings'], tokenizer: '' },
        supported_parameters: [],
      } as Partial<OpenRouterModel>),
    ])
  }

  it('普通模型写它不具备的能力;图像与嵌入模型写它具备的能力', () => {
    stageCaps()
    renderComposer()
    fireEvent.click(screen.getAllByRole('button').find((b) => b.hasAttribute('aria-expanded'))!)
    expect(within(screen.getByTestId('model-row-m-full')).queryByText(/无法看图|不支持文件/)).toBeNull()
    const noVision = screen.getByTestId('model-row-m-novision')
    expect(within(noVision).getByText('无法看图')).toBeTruthy()
    expect(within(noVision).getByText('不支持文件')).toBeTruthy()
    expect(within(screen.getByTestId('model-row-m-image')).getByText('图像生成')).toBeTruthy()
    expect(within(screen.getByTestId('model-row-m-embed')).getByText('向量嵌入')).toBeTruthy()
  })
})

describe('B2:一条会话一份草稿', () => {

  it('A 打字 → 切 B 是空的 → B 打字 → 回 A 仍是 A 的稿', () => {
    renderComposer('A')
    act(() => type(inputBox(), 'A 的稿'))

    switchTo('B')
    expect(inputBox().textContent).toBe('')

    act(() => type(inputBox(), 'B 的稿'))
    switchTo('A')
    expect(inputBox().textContent).toBe('A 的稿')

    switchTo('B')
    expect(inputBox().textContent).toBe('B 的稿')
  })

  it('打一行字就落进 sessionStorage(热更 / 整页重载之后靠它铺回来)', () => {
    renderComposer('A')
    act(() => type(inputBox(), '打到一半'))
    expect(JSON.parse(sessionStorage.getItem('onething.composer-drafts') ?? 'null')).toEqual({
      v: 1,
      drafts: { A: '打到一半' },
    })
  })

  it('@ 引用是真节点:切走再回来,它仍旧是一枚 chip,交出去的仍是那截 token', async () => {
    vi.useFakeTimers()
    renderComposer('A')
    const box = inputBox()
    act(() => type(box, '@model'))
    await settleMentions()
    const first = screen.getAllByRole('button').find((b) => (b.textContent ?? '').includes('model-capability'))
    expect(first).toBeTruthy()
    await act(async () => void fireEvent.mouseDown(first as HTMLElement))

    const chips = () => box.querySelectorAll('[data-token]')
    expect(chips()).toHaveLength(1)
    const token = chips()[0]?.getAttribute('data-token') ?? ''
    expect(token).toBe(createFileToken(REPO_FILES[0]))

    switchTo('B')
    expect(chips()).toHaveLength(0)
    switchTo('A')
    expect(chips()).toHaveLength(1)
    expect(chips()[0]?.getAttribute('data-token')).toBe(token)
  })

  it('附件与那只摞的开合跟着会话走', () => {
    renderComposer('A')
    act(() => {
      setState({
        attachments: [{ id: 'a1', name: 'a.png' }],
        attOpen: true,
      })
    })
    switchTo('B')
    expect(state().attachments).toEqual([])
    expect(state().attOpen).toBe(false)
    switchTo('A')
    expect(state().attachments.map((a) => a.id)).toEqual(['a1'])
    expect(state().attOpen).toBe(true)
  })

  it('打完又清空的那条会话,切走时不在表里留空壳', () => {
    renderComposer('A')
    act(() => type(inputBox(), '写了又删'))
    act(() => type(inputBox(), ''))
    switchTo('B')
    expect(composerDraftKeys()).toEqual([])
    expect(readComposerDraft('A').html).toBe('')
  })

  it('恢复草稿后光标落在末尾(接着写,不是从头改)', () => {
    renderComposer('A')
    act(() => type(inputBox(), '前半句'))
    switchTo('B')
    switchTo('A')
    const box = inputBox()
    const sel = window.getSelection()
    expect(sel?.anchorNode).toBe(box)
    expect(sel?.anchorOffset).toBe(box.childNodes.length)
    expect(sel?.isCollapsed).toBe(true)
  })

  it('StrictMode 模拟卸载重挂:带附件的稿恢复后附件还在(真机:空白页切走再切回,字在、附件丢)', () => {
    saveComposerDraft('', { html: '<p>稿</p>', attachments: [{ id: 'a1', name: 'a.png' }], attOpen: false })
    rendered?.unmount()
    shown = ''
    rendered = render(
      <StrictMode>
        <FocusDispatchHarness />
        <Composer sessionId="" owner="session:new" />
      </StrictMode>,
    )
    /*
     * 病灶:模拟卸载那句 cleanup 存完稿顺手清了 store,而重挂时恢复 effect 因
     * `prev === sessionId` 提前返回 —— 清了就没有人把附件写回去。存稿不该清 store。
     */
    expect(composerStoreFor('').getState().attachments.map((a) => a.id)).toEqual(['a1'])
  })
})

describe('A2-c:agent 会话的药丸 / 思考档 / 模式粒 / 命令抽屉', () => {
  const stateCalls: unknown[] = []
  let push: ((state: AcpSessionState) => void) | undefined
  let answer: AcpSessionState | null = null

  const option = (
    id: string,
    category: string | undefined,
    currentValue: string,
    choices: [string, string][],
    type?: 'select' | 'boolean',
  ): ACPSessionOption => ({
    id,
    name: id[0]!.toUpperCase() + id.slice(1),
    ...(category ? { category } : {}),
    ...(type ? { type } : {}),
    currentValue,
    choices: choices.map(([value, name]) => ({ value, name })),
  })

  const stateOf = (partial: Partial<AcpSessionState>): AcpSessionState => ({
    localSessionId: 's-agent',
    agentId: 'fake',
    configOptions: [],
    commands: [],
    notices: [],
    process: { status: 'connected' },
    ...partial,
  })

  beforeEach(() => {
    stateCalls.length = 0
    push = undefined
    answer = null
    resetAcpSessionStateSource()
    configureAcpSessionStatePort({
      ready: async () => undefined,
      sessionState: async (request) => {
        stateCalls.push(request)
        return answer
      },
      onSessionState: (callback) => {
        push = callback
        return () => {
          push = undefined
        }
      },
    })
    acpOptionsQuery.reset()
    configureAcpOptionsPort({
      sessionOptions: async () => ({ success: true, options: answer?.configOptions ?? [], live: true }),
      setSessionOption: async () => ({ success: true, options: answer?.configOptions ?? [], live: true }),
    })
  })

  afterEach(() => {
    configureAcpSessionStatePort(undefined)
    configureAcpOptionsPort(undefined)
    act(() => resetAcpSessionStateSource())
  })

  function selectAgent() {
    providersQuery.patch([{ id: 'acp', name: 'ACP' }])
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'acp',
        configs: { acp: providerModelPrefs({ selectedModels: ['fake'], model: 'fake' }) },
      },
      custom: [],
    })
    catalogQuery.get(catalogKey('acp')).patch([])
  }

  async function settle() {
    await act(async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
    })
  }

  const modelPill = () => screen.getByTestId('composer-model-pill')

  it('model / thought_level / mode 三格各自认领:药丸写模型名 · 档名,旁边一粒模式', async () => {
    selectAgent()
    answer = stateOf({
      configOptions: [
        option('mode', 'mode', 'plan', [['default', 'Default'], ['plan', 'Plan']]),
        option('model', 'model', 'beta', [['alpha', 'Alpha'], ['beta', 'Beta']]),
        option('effort', 'thought_level', 'high', [['low', 'Low'], ['high', 'High']]),
        option('fast', 'model_config', 'false', [['true', 'On'], ['false', 'Off']], 'boolean'),
      ],
    })
    renderComposer('s-agent')
    await settle()
    expect(stateCalls).toEqual([{ sessionId: 's-agent', agentId: 'fake' }])
    expect(modelPill().textContent).toContain('Beta')
    expect(modelPill().textContent).toContain('High')
    expect(modelPill().getAttribute('aria-label')).toBe('选择模型:Beta,思考 High')
    const mode = screen.getByTestId('composer-mode-pill')
    expect(mode.textContent).toBe('Plan')
    expect(mode.getAttribute('data-mode-settable')).toBe('true')

    fireEvent.click(modelPill())
    await settle()
    const card = await screen.findByTestId('agent-options-card')
    const order = Array.from(card.querySelectorAll('[data-agent-option]')).map((el) =>
      el.getAttribute('data-agent-option'),
    )
    expect(order).toEqual(['mode', 'model', 'effort', 'fast'])
    expect(within(card).getByRole('radiogroup', { name: 'Effort' })).toBeTruthy()
    expect(within(card).getByRole('switch', { name: 'Fast' })).toBeTruthy()
  })

  it('agent 推来新的一帧:药丸就地换名(整张替换,不等重拉)', async () => {
    selectAgent()
    answer = stateOf({ configOptions: [option('model', 'model', 'alpha', [['alpha', 'Alpha'], ['beta', 'Beta']])] })
    renderComposer('s-agent')
    await settle()
    expect(modelPill().textContent).toContain('Alpha')
    act(() =>
      push?.(stateOf({ configOptions: [option('model', 'model', 'beta', [['alpha', 'Alpha'], ['beta', 'Beta']])] })),
    )
    expect(modelPill().textContent).toContain('Beta')
    expect(stateCalls).toHaveLength(1)
  })

  it('没报 thought_level:档位那半截不画;只报了 modes:模式粒只读', async () => {
    selectAgent()
    answer = stateOf({
      configOptions: [option('model', 'model', 'alpha', [['alpha', 'Alpha']])],
      modes: { current: 'ask', available: [{ id: 'ask', name: 'Ask' }, { id: 'code', name: 'Code' }] },
    })
    renderComposer('s-agent')
    await settle()
    expect(modelPill().textContent).toBe('Alpha')
    expect(modelPill().getAttribute('aria-label')).toBe('选择模型:Alpha')
    const mode = screen.getByTestId('composer-mode-pill')
    expect(mode.textContent).toBe('Ask')
    expect(mode.getAttribute('data-mode-settable')).toBe('false')
    fireEvent.click(mode)
    await settle()
    expect(await screen.findByTestId('agent-mode-readonly')).toBeTruthy()
  })

  it('非 agent 会话一格不动:没有模式粒、药丸写模型 id、一发会话状态都不问', async () => {
    prefsQuery.get('default').patch({
      prefs: {
        defaultProvider: 'xai',
        configs: { xai: providerModelPrefs({ selectedModels: ['grok-4'], model: 'grok-4' }) },
      },
      custom: [],
    })
    renderComposer('s-plain')
    await settle()
    expect(screen.queryByTestId('composer-mode-pill')).toBeNull()
    expect(modelPill().textContent).toBe('grok-4')
    expect(stateCalls).toEqual([])
  })

  it('命令抽屉并入 agent 推来的命令;选中落 `/name` 记号 + inputHint 占位,发出去原样', async () => {
    selectAgent()
    answer = stateOf({
      commands: [
        { name: 'review', description: 'Review the diff', inputHint: 'path' },
        { name: 'compact', description: 'agent 自己的压缩' },
      ],
    })
    renderComposer('s-agent')
    await settle()
    type(inputBox(), '/')
    await settle()
    const heads = Array.from(document.querySelectorAll('[data-testid="composer-panel"] div'))
      .map((el) => el.textContent)
      .filter((text) => text === 'Agent 命令')
    expect(heads).toEqual(['Agent 命令'])
    expect(screen.getByText('/review')).toBeTruthy()
    expect(screen.queryByText('agent 自己的压缩')).toBeNull()
    expect(screen.getByText('/compact')).toBeTruthy()

    fireEvent.mouseDown(screen.getByText('/review'))
    const box = inputBox()
    expect(box.textContent).toContain('/review')
    expect(box.querySelector('[data-arg-ghost]')?.textContent).toBe('path')
    expect(handed).toHaveLength(0)
  })
})
