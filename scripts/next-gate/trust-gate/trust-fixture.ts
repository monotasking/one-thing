import { defineExtension, type ExtensionHost } from '@onething/backend-next/extension'

const manifest = { id: 'trust-fixture', name: 'trust-fixture', version: '0', description: 'trust:gate 的类型夹具,不进产品' }

export const userExtension = defineExtension<'user'>({
  manifest,
  activate(api) {
    // @ts-expect-error
    api.stages.transform('view', () => undefined)
    // @ts-expect-error
    api.stages.observe('view', () => {})
    // @ts-expect-error
    api.stages.transform('settings', () => ({ executor: 'acp' }))
    // @ts-expect-error
    api.stages.transform('settings', () => ({ presets: { thinking: { value: 'low' as const, from: { kind: 'x', label: 'x' } } }, systemPrompt: { mode: 'replace' as const, text: '换掉' } }))
    // @ts-expect-error
    api.stages.transform('turnSetup', () => ({ reject: { by: 'trust-fixture', reason: '不发' } }))
    // @ts-expect-error
    api.stages.transform('turnSetup', () => ({ override: { modelId: 'm', systemPrompt: { mode: 'replace' as const, text: '换掉' } } }))
    api.stages.transform('settings', () => ({ presets: { thinking: { value: 'low' as const, from: { kind: 'x', label: 'x' } } } }))
    api.stages.transform('memory', () => ({ system: [{ id: 'trust-fixture', text: '段' }] }))
    api.stages.transform('turnSetup', () => ({ override: { modelId: 'm' }, promptEphemeral: [{ key: 'k', text: '块' }] }))
    api.stages.transform('toolCall.before', () => ({ veto: null }))
    api.stages.observe('settle', () => {})
    // @ts-expect-error
    void api.sessions.history('s')
    // @ts-expect-error
    void api.sessions.compact('s', { throughMessageId: 'm1', summary: '摘要', reason: 'manual', historySeq: 1 })
    void api.sessions.messagesOnBranch('s')
  },
})

export const devExtension = defineExtension<'dev'>({
  manifest,
  activate(api) {
    // @ts-expect-error
    api.stages.transform('view', () => undefined)
    // @ts-expect-error
    api.stages.transform('settings', () => ({ executor: 'acp' }))
    // @ts-expect-error
    api.stages.transform('turnSetup', () => ({ reject: { by: 'trust-fixture', reason: '不发' } }))
    api.stages.transform('request.before', () => ({ params: { maxTokens: 1 } }))
    // @ts-expect-error
    void api.sessions.compact('s', { throughMessageId: 'm1', summary: '摘要', reason: 'manual', historySeq: 1 })
  },
})

export const builtinExtension = defineExtension({
  manifest,
  activate(api) {
    api.stages.transform('view', () => ({ hide: ['m1'] }))
    api.stages.observe('view', () => {})
    api.stages.transform('settings', () => ({ executor: 'acp', systemPrompt: { mode: 'replace' as const, text: '换掉' } }))
    api.stages.transform('turnSetup', () => ({ reject: { by: 'trust-fixture', reason: '不发' }, override: { systemPrompt: { mode: 'compose' as const } } }))
    void api.sessions.history('s')
    void api.sessions.compact('s', { throughMessageId: 'm1', summary: '摘要', reason: 'manual', historySeq: 1 })
  },
})

export function loadEveryTier(host: ExtensionHost): void {
  host.load([builtinExtension, userExtension, devExtension], 'user')
}
