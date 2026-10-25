import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { providerOptionsContract, type ProviderOptionRow } from '@onething/contract/provider-options'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { defineExtension, invalidInput, type ExtensionApi, type ExtensionSpace, type ProviderInSpace } from '@onething/backend-next/extension'
import { PROVIDER_OPTIONS_SETTINGS_VERSION, checkedBaseUrl, choiceOf, providerOptionsSettingsSchema, storedBaseUrl, withChoice, type ProviderChoice, type ProviderOptionsSettings } from './provider-options-settings.js'

interface LiveSpace {
  readonly space: ExtensionSpace
  writing: Promise<unknown>
}

export const providerOptionsExtension = defineExtension({
  manifest: {
    id: 'provider-options',
    name: '服务商选项',
    version: '0.0.0',
    description: '每个空间里每家服务商的两个选项:在这个空间里启用 / 停用,与服务地址(中转站)。记在设置 provider-options.providers(按空间分,服务商 id → { enabled: false, baseUrl },只记用户动过的),经 providerOptions.setEnabled / setBaseUrl 改,providerOptions.list 列。它是核心的服务商选项来源(api.providers.useOptions):停用了的那一家核心不列进缺省的 models.list、用它的请求拒成 ProviderDisabledError、model-list 不去拉它;服务地址只对用 API 钥匙接的内置服务商生效(核心建实例时交给 create 的 address.baseUrl),改了核心就用新地址重建那一家;订阅登录与自配端点的地址不在这里改(BASE_URL_FIXED)。设置被人手改了也按差集生效(发 optionsChanged);写错的地址当没填(用官方地址)。名册里排在服务商扩展前面,所以起来时各家第一次建实例就带上地址。',
    settings: { version: PROVIDER_OPTIONS_SETTINGS_VERSION, scope: 'space', schema: providerOptionsSettingsSchema },
  },
  async activate(api) {
    const live = new Map<string, LiveSpace>()
    await api.spaces.each((space) => {
      live.set(space.spaceId, { space, writing: Promise.resolve() })
      space.onDispose(() => { live.delete(space.spaceId) })
    })
    const settingsIn = (spaceId: string): ProviderOptionsSettings => api.settings.in(spaceId).get<ProviderOptionsSettings>()
    api.providers.useOptions({
      enabled: (spaceId, providerId) => choiceOf(settingsIn(spaceId), providerId).enabled !== false,
      baseUrl: (spaceId, providerId) => storedBaseUrl(choiceOf(settingsIn(spaceId), providerId).baseUrl),
    })
    api.settings.onChange((_value, _keys, spaceId) => { api.providers.optionsChanged(spaceId) })
    const spaceOf = (spaceId: string | undefined): LiveSpace => {
      const found = live.get(spaceId ?? DEFAULT_SPACE_ID)
      if (found === undefined) throw new ContractError('SPACE_NOT_FOUND', `空间清单里没有这个空间(或它正在删):${spaceId ?? DEFAULT_SPACE_ID}`)
      return found
    }
    const change = (spaceId: string | undefined, providerId: string, edit: (choice: ProviderChoice, registered: ProviderInSpace) => ProviderChoice): Promise<ProviderOptionRow> => {
      const target = spaceOf(spaceId)
      const run = target.writing.then(async () => {
        const registered = registeredIn(api, target.space.spaceId, providerId)
        const settings = target.space.settings.get<ProviderOptionsSettings>()
        await target.space.settings.patch({ providers: withChoice(settings, providerId, edit(choiceOf(settings, providerId), registered)) })
        return rowOf(registeredIn(api, target.space.spaceId, providerId), target.space.settings.get<ProviderOptionsSettings>())
      })
      target.writing = run.catch(() => undefined)
      return run
    }
    const routes = new Hono()
    routes.post('/api/providerOptions/list', zValidator('json', providerOptionsContract.queries.list.input, invalidInput), (c) => {
      const { space } = spaceOf(c.req.valid('json').spaceId)
      const settings = space.settings.get<ProviderOptionsSettings>()
      return c.json({ providers: api.providers.inSpace(space.spaceId).map((registered) => rowOf(registered, settings)) })
    })
    routes.post('/api/providerOptions/setEnabled', zValidator('json', providerOptionsContract.commands.setEnabled.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      return c.json(await change(input.spaceId, input.providerId, ({ enabled: _was, ...choice }) => (input.enabled ? choice : { ...choice, enabled: false })))
    })
    routes.post('/api/providerOptions/setBaseUrl', zValidator('json', providerOptionsContract.commands.setBaseUrl.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const baseUrl = checkedBaseUrl(input.baseUrl)
      return c.json(await change(input.spaceId, input.providerId, ({ baseUrl: _was, ...choice }, registered) => {
        if (!registered.baseUrlOverridable) throw new ContractError('BASE_URL_FIXED', `服务商 ${input.providerId} 的服务地址不能在这里换`)
        return baseUrl === null ? choice : { ...choice, baseUrl }
      }))
    })
    api.http.mount(routes, [providerOptionsContract])
  },
})

function registeredIn(api: ExtensionApi, spaceId: string, providerId: string): ProviderInSpace {
  const found = api.providers.inSpace(spaceId).find((registered) => registered.provider.id === providerId)
  if (found === undefined) throw new ContractError('PROVIDER_NOT_FOUND', `空间 ${spaceId} 里没有登记服务商 ${providerId}`)
  return found
}

function rowOf(registered: ProviderInSpace, settings: ProviderOptionsSettings): ProviderOptionRow {
  const choice = choiceOf(settings, registered.provider.id)
  const endpoint = registered.provider.endpoint
  return {
    providerId: registered.provider.id,
    enabled: choice.enabled !== false,
    baseUrl: registered.baseUrlOverridable && endpoint !== null ? { value: storedBaseUrl(choice.baseUrl), fallback: endpoint.official } : null,
  }
}
