import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { modelListContract, type ModelListRow } from '@onething/contract/model-list'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { ModelListFetcher } from './model-list-fetch.js'

export const MODEL_LISTS_ENV = 'ONETHING_NEXT_MODEL_LISTS'
export const MODEL_LIST_CHANGED_SIGNAL = 'model-list.changed'

export const modelListExtension = defineExtension({
  manifest: {
    id: 'model-list',
    name: '模型列表',
    version: '0.0.0',
    description: '每家服务商的模型列表从厂商那边现拉,不靠写死的表:每个空间里一家服务商登记上来(起来时、换钥匙或换服务地址重建时)、启用着、手上的钥匙与地址和上次拉的不一样,就调那个实例的 listModels(各家协议与各家扩展自己说怎么拉、怎么读:OpenAI 兼容的 GET <服务地址>/models,Anthropic 的 /v1/models,Gemini 的 /v1beta/models,ChatGPT 订阅按账号的 /v1/models),每家最多等 20 秒;拉回来的先按那家自己声明的 notForChat id 规则滤掉嵌入、语音、生图这类,再与那家的资料表(catalog)合并成这个实例交出的模型(adoptModelList):资料表里有的留着表里的思考档与收不收图,上下文、输出上限、单价厂商给了用厂商的;表里没有的照样列出,厂商没给的几格用缺省值(上下文 128000、输出 8192、单价 0、不发思考参数、只收文字)并记进模型卡的 estimated。拉回来的原样按空间存进这只扩展的派生存储 model-lists.json(带钥匙与地址的指纹),下次起来指纹对得上直接用、不出网;拉不到(没钥匙或没登录、401 / 403、连不上或超时、厂商答错、滤完一个不剩、这家没有列表接口)记原因、留着同一指纹上次拉到的那份,没有就是资料表,从不报错。订阅登录的那一家登录 / 退出时重拉。modelList.refresh 手动重拉,modelList.status 列状态,状态一变发 model-list.changed。环境变量 ONETHING_NEXT_MODEL_LISTS=off 时登记上来不自动拉(测试与门用,refresh 照拉)。',
    storage: { kinds: ['derived'] },
  },
  async activate(api) {
    const fetcher = new ModelListFetcher({
      fetchOnRegister: process.env[MODEL_LISTS_ENV] !== 'off',
      enabled: (spaceId, providerId) => api.providers.inSpace(spaceId).find((one) => one.provider.id === providerId)?.enabled ?? false,
      changed: (spaceId, providerId) => { api.signals.emit(MODEL_LIST_CHANGED_SIGNAL, { spaceId, providerId }) },
      now: () => api.clock.now(),
      log: api.log,
    })
    api.onDispose(() => { fetcher.close() })
    api.providers.watch((spaceId, provider, reason) => {
      if (reason === 'registered') fetcher.attach(spaceId, provider)
      else fetcher.signedIn(spaceId, provider.id)
    })
    api.providers.onOptionsChange((spaceId) => { fetcher.optionsChanged(spaceId) })
    const live = new Set<string>()
    await api.spaces.each(async (space) => {
      live.add(space.spaceId)
      space.onDispose(() => {
        live.delete(space.spaceId)
        fetcher.closeSpace(space.spaceId)
      })
      for (const registered of api.providers.inSpace(space.spaceId)) fetcher.attach(space.spaceId, registered.provider)
      await fetcher.openSpace(space.spaceId, space.storage)
    })
    const rowsOf = (spaceId: string): ModelListRow[] => api.providers.inSpace(spaceId).map((registered) => ({ providerId: registered.provider.id, ...fetcher.status(spaceId, registered.provider.id) }))
    const spaceOf = (requested: string | undefined): string => {
      const spaceId = requested ?? DEFAULT_SPACE_ID
      if (!live.has(spaceId)) throw new ContractError('SPACE_NOT_FOUND', `空间清单里没有这个空间(或它正在删):${spaceId}`)
      return spaceId
    }
    const routes = new Hono()
    routes.post('/api/modelList/status', zValidator('json', modelListContract.queries.status.input, invalidInput), (c) => c.json({ providers: rowsOf(spaceOf(c.req.valid('json').spaceId)) }))
    routes.post('/api/modelList/refresh', zValidator('json', modelListContract.commands.refresh.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const spaceId = spaceOf(input.spaceId)
      const registered = api.providers.inSpace(spaceId)
      if (input.providerId !== undefined && !registered.some((one) => one.provider.id === input.providerId)) throw new ContractError('PROVIDER_NOT_FOUND', `空间 ${spaceId} 里没有登记服务商 ${input.providerId}`)
      const targets = input.providerId === undefined ? registered.filter((one) => one.enabled).map((one) => one.provider.id) : [input.providerId]
      await Promise.all(targets.map((providerId) => fetcher.refresh(spaceId, providerId)))
      return c.json({ providers: rowsOf(spaceId) })
    })
    api.http.mount(routes, [modelListContract])
  },
})
