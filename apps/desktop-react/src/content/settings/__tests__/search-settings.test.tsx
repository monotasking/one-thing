import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SearchSettings, downloadRatio, modelHint, statusMessage } from '../SearchSettings'
import {
  configureSearchSettingsPort,
  type SearchSettingsPort,
} from '../../../data/search-settings-port'
import {
  semanticModelPhaseOf,
  semanticPhaseOf,
  semanticSearchQuery,
  semanticStatusPollMs,
  setSemanticSearchEnabledMutation,
  toSemanticSearchView,
  cancelSemanticModelMutation,
  downloadSemanticModelMutation,
  removeSemanticModelMutation,
  type SemanticPhase,
} from '../../../data/search-settings-source'
import { resetSearchCatalog } from '../../../data/search-catalog-source'
import { configureSearchPort } from '../../../data/search-port'
import { DEFAULT_SEMANTIC_MODEL_ID, type AppSettings } from '@shared/ipc/settings'
import type { SearchStatusResponse } from '@shared/ipc/search'
import { t } from '../../../i18n'
import { zh } from '../../../i18n/zh'
import { en } from '../../../i18n/en'


const BASE: AppSettings = {
  ai: {} as AppSettings['ai'],
  theme: 'dark',
  general: {} as AppSettings['general'],
  tools: {} as AppSettings['tools'],
  search: { semantic: { enabled: false, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
}

interface Fake extends SearchSettingsPort {
  settings: AppSettings
  saves: AppSettings[]
  modelCalls: string[]
  model?: NonNullable<SearchStatusResponse['model']>
}

function fakePort(settings: AppSettings): Fake {
  const answer = (op: string) => async () => {
    fake.modelCalls.push(op)
    return { success: true, ...(fake.model === undefined ? {} : { model: fake.model }) }
  }
  const fake: Fake = {
    settings,
    saves: [],
    modelCalls: [],
    ready: async () => undefined,
    readSettings: async () => ({ success: true, settings: fake.settings }),
    saveSettings: async (next) => {
      fake.saves.push(next)
      fake.settings = next
      return { success: true, settings: next }
    },
    downloadModel: answer('download'),
    cancelModelDownload: answer('cancel'),
    removeModel: answer('remove'),
    storage: async () => ({
      lexicalBytes: 0,
      walBytes: 0,
      modelBytes: 0,
      totalBytes: 0,
      measuredAt: 0,
    }),
  }
  return fake
}

function stubStatus(status: Partial<SearchStatusResponse>): void {
  configureSearchPort({
    ready: async () => undefined,
    query: async () => ({ success: true, results: [] }) as never,
    capabilities: async () => [],
    invoke: async () => ({ success: true }),
    status: async () => ({
      mode: 'owner',
      pending: 0,
      vectorExtension: 'loadable',
      vector: 'off',
      ...status,
    }),
    preview: async () => ({ success: true }),
  })
}

const reset = (): void => {
  semanticSearchQuery.reset()
  setSemanticSearchEnabledMutation.reset()
  downloadSemanticModelMutation.reset()
  cancelSemanticModelMutation.reset()
  removeSemanticModelMutation.reset()
  resetSearchCatalog()
}

beforeEach(reset)
afterEach(() => {
  configureSearchSettingsPort(undefined)
  configureSearchPort(undefined)
  reset()
})

describe('投影(纯函数)', () => {
  it('两格:开着没有、用哪个嵌入器', () => {
    expect(toSemanticSearchView({ search: { semantic: { enabled: true, modelId: 'fake' } } }))
      .toEqual({ enabled: true, modelId: 'fake' })
  })

  it('这一段压根不在(老 store)= 关着 + 缺省模型', () => {
    expect(toSemanticSearchView({})).toEqual({
      enabled: false,
      modelId: DEFAULT_SEMANTIC_MODEL_ID,
    })
  })
})

describe('八个态(纯函数)', () => {
  const on = { enabled: true, modelId: DEFAULT_SEMANTIC_MODEL_ID }
  const off = { enabled: false, modelId: DEFAULT_SEMANTIC_MODEL_ID }
  const status = (extra: Partial<SearchStatusResponse>): SearchStatusResponse =>
    ({ mode: 'owner', pending: 0, vectorExtension: 'loadable', ...extra })

  it('还没问到 = unknown(不许画成「未启用」)', () => {
    expect(semanticPhaseOf(undefined, status({ vector: 'off' }))).toBe('unknown')
    expect(semanticPhaseOf(off, undefined)).toBe('unknown')
  })

  it('装不上扩展 = unsupported,**与开关开没开无关**', () => {
    expect(semanticPhaseOf(off, status({ vectorExtension: 'missing' }))).toBe('unsupported')
    expect(semanticPhaseOf(on, status({ vectorExtension: 'missing', vector: 'ready' })))
      .toBe('unsupported')
  })

  it('关着 = disabled;开着按 `vector` 那一格分档', () => {
    expect(semanticPhaseOf(off, status({ vector: 'off' }))).toBe('disabled')
    expect(semanticPhaseOf(on, status({ vector: 'embedding' }))).toBe('embedding')
    expect(semanticPhaseOf(on, status({ vector: 'ready' }))).toBe('ready')
    expect(semanticPhaseOf(on, status({ vector: 'off', vectorError: '死因' }))).toBe('failed')
  })

  it('`vector === downloading` 并进 starting —— 下载二字只属于模型行', () => {
    expect(semanticPhaseOf(on, status({ vector: 'downloading' }))).toBe('starting')
  })

  it('开着但 `vector` **缺席** = starting(缺席的意思是「不知道」,不是 off)', () => {
    expect(semanticPhaseOf(on, status({}))).toBe('starting')
  })

  it('开着 + off 但没有死因 = starting;有死因才是 failed', () => {
    expect(semanticPhaseOf(on, status({ vector: 'off' }))).toBe('starting')
    expect(semanticPhaseOf(on, status({ vector: 'off', vectorError: '' }))).toBe('starting')
    expect(semanticPhaseOf(on, status({ vector: 'off', vectorError: 'fetch failed' }))).toBe('failed')
  })

  it('模型不是 ready 也不是「管不了」= needsModel,开关开着也一样', () => {
    const notReady = ['absent', 'downloading', 'failed'] as const
    for (const state of notReady) {
      const s = status({ vector: 'off', model: { id: 'm', state } })
      expect(semanticPhaseOf(off, s), state).toBe('needsModel')
      expect(semanticPhaseOf(on, s), state).toBe('needsModel')
    }
    expect(semanticPhaseOf(off, status({ vector: 'off' }))).toBe('disabled')
  })

  it('轮询三档:下模型 1s / 会动的 5s / 什么都不会动的不问', () => {
    const idle: SemanticPhase[] = ['disabled', 'unsupported', 'needsModel']
    for (const phase of idle) expect(semanticStatusPollMs(phase, 'absent')).toBeUndefined()
    for (const phase of idle) expect(semanticStatusPollMs(phase, 'unknown')).toBe(5000)
    const moving: SemanticPhase[] = ['unknown', 'starting', 'embedding', 'ready', 'failed']
    for (const phase of moving) expect(semanticStatusPollMs(phase, 'ready')).toBe(5000)
    for (const phase of [...idle, ...moving]) {
      expect(semanticStatusPollMs(phase, 'downloading')).toBe(1000)
    }
  })

  it('每个会说话的态都译过 zh / en;`disabled` **一个字都不说**', () => {
    const phases: SemanticPhase[] = [
      'unknown', 'unsupported', 'needsModel', 'starting', 'embedding', 'ready', 'failed',
    ]
    for (const phase of phases) {
      const message = statusMessage(phase, 'ready', undefined)
      expect(message, `${phase} 没话说`).toBeDefined()
      expect(zh[message!.key], `zh 缺 ${message!.key}`).toBeTruthy()
      expect(en[message!.key], `en 缺 ${message!.key}`).toBeTruthy()
    }
    expect(statusMessage('disabled', 'ready', undefined)).toBeUndefined()
    expect(statusMessage('unknown', 'unknown', undefined)).toBeUndefined()
    expect(statusMessage('unknown', 'ready', undefined)?.key).toBe('search.semanticStatusUnknown')
    expect(statusMessage('embedding', 'ready', undefined)?.vars).toBeUndefined()
    expect(statusMessage('embedding', 'ready', 0)?.vars).toBeUndefined()
    expect(statusMessage('embedding', 'ready', 7)?.vars).toEqual({ count: 7 })
  })

  it('failed:不认识的码只说原话,连原话都没有才说光秃秃那句', () => {
    const withReason = statusMessage('failed', 'ready', undefined, 'fetch failed')
    expect(withReason?.key).toBe('search.semanticStatusFailedReason')
    expect(withReason?.vars).toEqual({ reason: 'fetch failed' })
    expect(withReason?.detail).toBeUndefined()
    expect(zh[withReason!.key]).toContain('{reason}')
    expect(en[withReason!.key]).toContain('{reason}')

    expect(statusMessage('failed', 'ready', undefined)?.key).toBe('search.semanticStatusFailed')
    expect(statusMessage('failed', 'ready', undefined, '')?.key).toBe('search.semanticStatusFailed')
  })

  it('failed:三类认得出的原因各查一行,**句子里没有 {reason},原话进 Tooltip**', () => {
    const byKind = {
      network: 'search.semanticStatusFailedNetwork',
      runtime: 'search.semanticStatusFailedRuntime',
      model: 'search.semanticStatusFailedModel',
    } as const
    for (const [kind, key] of Object.entries(byKind)) {
      const message = statusMessage('failed', 'ready', undefined, '原话', kind as keyof typeof byKind)
      expect(message?.key).toBe(key)
      expect(message?.vars).toBeUndefined()
      expect(message?.detail).toBe('原话')
      expect(zh[key], key).not.toContain('{')
      expect(en[key], key).not.toContain('{')
    }
    const bare = statusMessage('failed', 'ready', undefined, undefined, 'network')
    expect(bare?.key).toBe('search.semanticStatusFailedNetwork')
    expect(bare?.detail).toBeUndefined()
    expect(statusMessage('failed', 'ready', undefined, '原话')?.key).toBe('search.semanticStatusFailedReason')
  })
})

describe('这一节(渲染)', () => {
  it('出厂档:开关关着、**状态行整行不画**、模型那一行不写 id', async () => {
    configureSearchSettingsPort(fakePort(structuredClone(BASE)))
    stubStatus({ vector: 'off' })
    render(<SearchSettings />)

    await waitFor(() => expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(false))
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByTestId('search-semantic-status')).toBeNull()
    expect(screen.getByTestId('search-semantic-model-row').textContent)
      .not.toContain(DEFAULT_SEMANTIC_MODEL_ID)
  })

  it('翻开开关:**写回时 modelId 跟着一起交**,而且中间那一段写的是「正在启动」不是「没跑起来」', async () => {
    const port = fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: false, modelId: 'fake' } },
    })
    configureSearchSettingsPort(port)
    stubStatus({ vector: 'off' })
    render(<SearchSettings />)
    await waitFor(() => expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(false))

    act(() => void fireEvent.click(screen.getByRole('switch')))
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('search-semantic-status').textContent)
      .toBe(t('search.semanticStatusStarting'))

    await waitFor(() => expect(port.saves.length).toBe(1))
    expect(port.saves[0]!.search?.semantic).toEqual({ enabled: true, modelId: 'fake' })
  })

  it('装不上扩展:开关**禁着而不是藏起来**,而模型那一行**整行不画**', async () => {
    configureSearchSettingsPort(fakePort(structuredClone(BASE)))
    stubStatus({
      vectorExtension: 'missing',
      vector: 'off',
      model: { id: DEFAULT_SEMANTIC_MODEL_ID, state: 'absent', totalBytes: 118_300_000 },
    })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByTestId('search-semantic-status').textContent)
        .toBe(t('search.semanticStatusUnsupported'))
    })
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true)
    expect(screen.queryByTestId('search-semantic-model-row')).toBeNull()
    expect(screen.queryByTestId('search-semantic-model-download')).toBeNull()
  })

  it('建索引中:读数带着还欠几条', async () => {
    configureSearchSettingsPort(fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: true, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
    }))
    stubStatus({ vector: 'embedding', vectorPending: 42 })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByTestId('search-semantic-status').textContent)
        .toBe(t('search.semanticStatusEmbeddingCount', { count: 42 }))
    })
  })

  it('没跑起来:屏上只有那句人话,**机器原话不上屏**(它挂在 Tooltip 上)', async () => {
    configureSearchSettingsPort(fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: true, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
    }))
    stubStatus({ vector: 'off', vectorError: 'fetch failed', vectorErrorKind: 'network' })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByTestId('search-semantic-status').textContent)
        .toBe(t('search.semanticStatusFailedNetwork'))
    })
    expect(screen.getByTestId('search-semantic-status').textContent).not.toContain('fetch failed')
  })

  it('模型 ready + 开着 + `vector === downloading`:状态行写「正在启动…」,一个「下载」都没有', async () => {
    configureSearchSettingsPort(fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: true, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
    }))
    stubStatus({
      vector: 'downloading',
      model: {
        id: DEFAULT_SEMANTIC_MODEL_ID,
        state: 'ready',
        loadedBytes: 118_300_000,
        totalBytes: 118_300_000,
      },
    })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByTestId('search-semantic-status').textContent)
        .toBe(t('search.semanticStatusStarting'))
    })
    expect(screen.getByTestId('search-semantic-row').textContent).not.toContain('下载')
    expect(screen.getByTestId('search-semantic-status').textContent).not.toContain('下载')
    expect(screen.getByTestId('search-semantic-model-row').textContent)
      .toContain(t('search.semanticModelReadySize', { size: '113 MB' }))
  })

  it('翻开关那一下连原因一起抹掉 —— 上一任的死因不许跟在「正在启动」后面', async () => {
    configureSearchSettingsPort(fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: false, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
    }))
    stubStatus({ vector: 'off', vectorError: '上一条 Worker 的死因', vectorErrorKind: 'runtime' })
    render(<SearchSettings />)
    await waitFor(() => expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(false))
    expect(screen.queryByTestId('search-semantic-status')).toBeNull()

    act(() => void fireEvent.click(screen.getByRole('switch')))
    expect(screen.getByTestId('search-semantic-status').textContent)
      .toBe(t('search.semanticStatusStarting'))
  })

  it('设置拉不到:错话与**旧值并陈**,开关那一行不抹掉', async () => {
    configureSearchSettingsPort({
      ready: async () => undefined,
      readSettings: async () => ({ success: false, error: '拉不到' }),
      saveSettings: async () => ({ success: true }),
      downloadModel: async () => ({ success: true }),
      cancelModelDownload: async () => ({ success: true }),
      removeModel: async () => ({ success: true }),
      storage: async () => ({
        lexicalBytes: 0, walBytes: 0, modelBytes: 0, totalBytes: 0, measuredAt: 0,
      }),
    })
    stubStatus({ vector: 'off' })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByText(/拉不到/)).toBeTruthy()
    })
    expect(screen.getByRole('switch')).toBeTruthy()
    expect(screen.queryByTestId('search-semantic-status')).toBeNull()
    expect(screen.getByTestId('search-semantic-model-row').textContent)
      .toBe(`${t('search.semanticModelLabel')}${t('search.semanticModelUnknown')}`)
  })

  it('设置没答案但模型行有答案:状态行照写「检查中…」', async () => {
    configureSearchSettingsPort({
      ready: async () => undefined,
      readSettings: async () => ({ success: false, error: '拉不到' }),
      saveSettings: async () => ({ success: true }),
      downloadModel: async () => ({ success: true }),
      cancelModelDownload: async () => ({ success: true }),
      removeModel: async () => ({ success: true }),
      storage: async () => ({
        lexicalBytes: 0, walBytes: 0, modelBytes: 0, totalBytes: 0, measuredAt: 0,
      }),
    })
    stubStatus({
      vector: 'off',
      model: { id: DEFAULT_SEMANTIC_MODEL_ID, state: 'ready', totalBytes: 118_300_000 },
    })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByTestId('search-semantic-status').textContent)
        .toBe(t('search.semanticStatusUnknown'))
    })
  })
})

describe('模型那一行', () => {
  const MODEL = (extra: Partial<NonNullable<SearchStatusResponse['model']>> = {}) => ({
    id: DEFAULT_SEMANTIC_MODEL_ID,
    state: 'absent' as const,
    ...extra,
  })

  it('五个态各说得出一句话,zh / en 两本都译过', () => {
    const cases: Array<[Parameters<typeof modelHint>[1], SearchStatusResponse['model']]> = [
      ['unknown', undefined],
      ['absent', MODEL({ totalBytes: 118_300_000 })],
      ['downloading', MODEL({ state: 'downloading', loadedBytes: 40_000_000, totalBytes: 118_300_000 })],
      ['ready', MODEL({ state: 'ready', loadedBytes: 118_300_000, totalBytes: 118_300_000 })],
      ['failed', MODEL({ state: 'failed', errorKind: 'network', error: 'fetch failed' })],
    ]
    for (const [phase, status] of cases) {
      const line = modelHint(t, phase, status)
      expect(line.text, `${phase} 没话说`).toBeTruthy()
      expect(line.text).not.toContain('{')
    }
    for (const key of [
      'search.semanticModelFailedNetwork',
      'search.semanticModelFailedRuntime',
      'search.semanticModelFailedFiles',
    ] as const) {
      expect(zh[key], key).not.toContain('{')
      expect(en[key], key).not.toContain('{')
    }
    const network = modelHint(t, 'failed', MODEL({ state: 'failed', errorKind: 'network', error: 'fetch failed' }))
    expect(network.text).toBe(t('search.semanticModelFailedNetwork'))
    expect(network.detail).toBe('fetch failed')
    const unknown = modelHint(t, 'failed', MODEL({ state: 'failed', error: '原话' }))
    expect(unknown.text).toBe(t('search.semanticModelFailedReason', { reason: '原话' }))
    expect(unknown.detail).toBeUndefined()
    expect(zh['search.semanticModelFailedReason']).toContain('{reason}')
    expect(en['search.semanticModelFailedReason']).toContain('{reason}')
    expect(modelHint(t, 'failed', MODEL({ state: 'failed' })).text)
      .toBe(t('search.semanticModelFailed'))
  })

  it('不知道总数就画「不知道进度」那一档,不画一条停在 0% 的槽', () => {
    expect(downloadRatio(undefined)).toBeUndefined()
    expect(downloadRatio(MODEL({ state: 'downloading', loadedBytes: 10 }))).toBeUndefined()
    expect(downloadRatio(MODEL({ state: 'downloading', loadedBytes: 10, totalBytes: 0 }))).toBeUndefined()
    expect(downloadRatio(MODEL({ state: 'downloading', loadedBytes: 25, totalBytes: 100 }))).toBe(0.25)
    expect(downloadRatio(MODEL({ state: 'downloading', loadedBytes: 120, totalBytes: 100 }))).toBe(1)
  })

  it('模型没下:开关**禁着**、状态行写「先下载模型」、说明句**不换**', async () => {
    configureSearchSettingsPort(fakePort(structuredClone(BASE)))
    stubStatus({ vector: 'off', model: MODEL({ totalBytes: 118_300_000 }) })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByTestId('search-semantic-status').textContent)
        .toBe(t('search.semanticStatusNeedsModel'))
    })
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('search-semantic-row').textContent)
      .toContain(t('search.semanticHint'))
    expect(screen.getByTestId('search-semantic-model-download')).toBeTruthy()
  })

  it('开着但模型没下(老用户那一形):开关照样关得掉,状态行说「先下载模型」而不是死因', async () => {
    configureSearchSettingsPort(fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: true, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
    }))
    stubStatus({
      vector: 'off',
      vectorErrorKind: 'model',
      vectorError: 'embedding model files are not downloaded',
      model: MODEL(),
    })
    render(<SearchSettings />)

    await waitFor(() => {
      expect(screen.getByTestId('search-semantic-model-download')).toBeTruthy()
    })
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(false)
    expect(screen.getByTestId('search-semantic-status').textContent)
      .toBe(t('search.semanticStatusNeedsModel'))
  })

  it('开着 + 模型正在下载:状态行不叫人「重新下载」,进度由模型行一处说', async () => {
    configureSearchSettingsPort(fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: true, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
    }))
    stubStatus({
      vector: 'off',
      vectorErrorKind: 'model',
      vectorError: 'embedding model files are not downloaded',
      model: MODEL({ state: 'downloading', loadedBytes: 40_000_000, totalBytes: 118_300_000 }),
    })
    render(<SearchSettings />)

    await waitFor(() => expect(screen.getByTestId('search-semantic-model-cancel')).toBeTruthy())
    expect(screen.getByTestId('search-semantic-status').textContent)
      .toBe(t('search.semanticStatusNeedsModel'))
    expect(screen.getByTestId('search-semantic-status').textContent)
      .not.toContain(t('search.semanticStatusFailedModel'))
    expect(screen.getByRole('progressbar')).toBeTruthy()
  })

  it('按下载:打的是那条写路,乐观那一拍屏上就换成「取消」', async () => {
    const port = fakePort(structuredClone(BASE))
    configureSearchSettingsPort(port)
    stubStatus({ vector: 'off', model: MODEL({ totalBytes: 118_300_000 }) })
    render(<SearchSettings />)
    await waitFor(() => expect(screen.getByTestId('search-semantic-model-download')).toBeTruthy())

    act(() => void fireEvent.click(screen.getByTestId('search-semantic-model-download')))
    expect(screen.getByTestId('search-semantic-model-cancel')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toBeTruthy()
    await waitFor(() => expect(port.modelCalls).toEqual(['download']))
  })

  it('已下载:画真数与删除钮;开关开着时那颗钮**禁着**(正在用的不许抽走)', async () => {
    const ready = MODEL({ state: 'ready', loadedBytes: 118_300_000, totalBytes: 118_300_000 })
    const port = fakePort(structuredClone(BASE))
    configureSearchSettingsPort(port)
    stubStatus({ vector: 'off', model: ready })
    const view = render(<SearchSettings />)
    await waitFor(() => expect(screen.getByTestId('search-semantic-model-remove')).toBeTruthy())

    expect(screen.getByTestId('search-semantic-model-row').textContent).toContain('113 MB')
    expect(screen.getByTestId('search-semantic-model-remove').hasAttribute('disabled')).toBe(false)
    act(() => void fireEvent.click(screen.getByTestId('search-semantic-model-remove')))
    await waitFor(() => expect(port.modelCalls).toEqual(['remove']))

    view.unmount()
    reset()
    configureSearchSettingsPort(fakePort({
      ...structuredClone(BASE),
      search: { semantic: { enabled: true, modelId: DEFAULT_SEMANTIC_MODEL_ID } },
    }))
    stubStatus({ vector: 'ready', model: ready })
    render(<SearchSettings />)
    await waitFor(() => expect(screen.getByTestId('search-semantic-model-remove')).toBeTruthy())
    expect(screen.getByTestId('search-semantic-model-remove').hasAttribute('disabled')).toBe(true)
  })

  it('这台宿主管不了模型(`model` 缺席):一颗钮都不画,而且**不拦开关**', async () => {
    configureSearchSettingsPort(fakePort(structuredClone(BASE)))
    stubStatus({ vector: 'off' })
    render(<SearchSettings />)

    await waitFor(() => expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(false))
    expect(screen.getByTestId('search-semantic-model-row').textContent)
      .toContain(t('search.semanticModelUnknown'))
    expect(screen.queryByTestId('search-semantic-model-download')).toBeNull()
    expect(screen.queryByTestId('search-semantic-model-remove')).toBeNull()
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(false)
    expect(semanticModelPhaseOf({ mode: 'owner', pending: 0 })).toBe('unknown')
  })
})
