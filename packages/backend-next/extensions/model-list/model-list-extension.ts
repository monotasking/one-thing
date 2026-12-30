import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { modelListContract, type ModelListRow } from '@onething/contract/model-list'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { ModelListFetcher } from './model-list-fetch.js'
import { MODELS_DEV_ENV, MODELS_DEV_URL, ModelsDevReference } from './model-list-models-dev.js'

export const MODEL_LISTS_ENV = 'ONETHING_NEXT_MODEL_LISTS'
export const MODEL_LIST_CHECK_MS = 60 * 60 * 1000
export const MODEL_LIST_CHANGED_SIGNAL = 'model-list.changed'

export const modelListExtension = defineExtension({
  manifest: {
    id: 'model-list',
    name: '模型列表',
    version: '0.0.0',
    description: '每家服务商的模型列表从厂商那边现拉,不靠写死的表:每个空间里一家服务商登记上来(起来时、换钥匙或换服务地址重建时)、启用着、手上的钥匙与地址和上次拉的不一样,就调那个实例的 listModels(各家协议与各家扩展自己说怎么拉、怎么读:OpenAI 兼容的 GET <服务地址>/models,Anthropic 的 /v1/models,Gemini 的 /v1beta/models,ChatGPT 订阅按账号的 /v1/models),每家最多等 20 秒;拉回来的先按那家自己声明的 notForChat id 规则滤掉嵌入、语音、生图这类,再合并成这个实例交出的模型(adoptModelList)。合并按格分层,每一格各自往下找、先找到的为准:厂商接口(那家 listModels 读出来的上下文、输出上限、单价、收不收图与 PDF、会不会想 / 有哪几档 / 能不能关 / 缺省档)→ models.dev → 那家的资料表(catalog)与型号规则(thinkingRules,型号 id → 思考分层,第一条对上的算数)→ 缺省值(上下文 128000、输出 8192、单价 0、只收文字、不思考;前三格用了缺省的记进模型卡的 estimated)。资料表里有的型号也照这个次序,厂商接口与 models.dev 说了的盖过表里写的;没有钥匙、只有资料表的时候,表里那几型也先听 models.dev。models.dev 这一层:每家服务商自己声明它在 models.dev 里的服务商 id(provider.modelsDevProvider,按档位分的各报各的;自配端点没有),这只扩展在后台 GET https://models.dev/api.json(走全局出网,代理设置照样生效),只存用到的那几家、每型只留上下文、输出上限、单价、收不收图与 PDF、会不会想与档位(reasoning_options 的 effort 照厂商的档名原样收:minimal 到 max,none 算能关;没有档名、只给预算的算低中高三档;什么档都没说的只有一档 on;有 toggle 算能关;能不能关 models.dev 没说的听资料表,都没说就是不能关;缺省档 models.dev 不说,听资料表或规则,都没说取 medium,没有就 high)存进 models-dev.json,过一天才在后台再拉一次,要到一家缓存里没有的(隔十分钟以上)也补拉一次;拉不到留着上次那份,没有就跳过这一层,从不报错;拉到新的就把每家重新合并一遍、发 model-list.changed。环境变量 ONETHING_NEXT_MODELS_DEV 换 models.dev 的地址(测试与门指到 127.0.0.1 上的假文件),是 off 时整层不用。拉回来的原样按空间存进这只扩展的派生存储 model-lists.json(带钥匙与地址的指纹),下次起来指纹对得上直接用,拉回来超过一天的先用着、后台重拉一次,跑着的后端每小时查一遍有没有过期的;模型由用户自己装、自己删的那几家(服务商实例自报 modelsInstalledByUser:本机的 Ollama、LM Studio)不等一天:每次登记上来先用着存的那份、后台重读一遍,界面打开模型选择器或那一家的设置页时再经 modelList.recheck 重读一遍,这种重读不标 refreshing;拉不到(没钥匙或没登录、401 / 403、连不上或超时、厂商答错、滤完一个不剩、这家没有列表接口)记原因、留着同一指纹上次拉到的那份,没有就是资料表,从不报错。订阅登录的那一家登录 / 退出时重拉。modelList.refresh 手动重拉,modelList.status 列状态,状态一变发 model-list.changed。环境变量 ONETHING_NEXT_MODEL_LISTS=off 时登记上来不自动拉(测试与门用,refresh 照拉),models.dev 也不在后台拉(有缓存照用)。',
    storage: { kinds: ['derived'] },
  },
  async activate(api) {
    const fetchOnRegister = process.env[MODEL_LISTS_ENV] !== 'off'
    const referenceUrl = process.env[MODELS_DEV_ENV] || MODELS_DEV_URL
    const reference = referenceUrl === 'off' ? null : new ModelsDevReference({
      url: referenceUrl,
      autoRefresh: fetchOnRegister,
      storage: api.storage,
      fetch: (input, init) => fetch(input, init),
      now: () => api.clock.now(),
      changed: () => { fetcher.remerge() },
      log: api.log,
    })
    await reference?.open()
    const fetcher = new ModelListFetcher({
      fetchOnRegister,
      enabled: (spaceId, providerId) => api.providers.inSpace(spaceId).find((one) => one.provider.id === providerId)?.enabled ?? false,
      changed: (spaceId, providerId) => { api.signals.emit(MODEL_LIST_CHANGED_SIGNAL, { spaceId, providerId }) },
      now: () => api.clock.now(),
      log: api.log,
      ...(reference === null ? {} : {
        reference: (provider) => {
          reference.want(provider.modelsDevProvider)
          return reference.lookup(provider.modelsDevProvider)
        },
      }),
    })
    const recheck = { cancel: () => {} }
    const scheduleRecheck = (): void => {
      recheck.cancel = api.clock.setTimeout(() => {
        fetcher.refreshExpired()
        scheduleRecheck()
      }, MODEL_LIST_CHECK_MS)
    }
    if (fetchOnRegister) scheduleRecheck()
    api.onDispose(() => {
      recheck.cancel()
      reference?.close()
      fetcher.close()
    })
    const live = new Set<string>()
    api.providers.watch((spaceId, provider, reason) => {
      if (reason === 'registered') fetcher.attach(spaceId, provider)
      else if (reason === 'signed-in') fetcher.signedIn(spaceId, provider.id)
      if (reason !== 'signed-in' && live.has(spaceId)) api.signals.emit(MODEL_LIST_CHANGED_SIGNAL, { spaceId, providerId: provider.id })
    })
    api.providers.onOptionsChange((spaceId) => { fetcher.optionsChanged(spaceId) })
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
    routes.post('/api/modelList/recheck', zValidator('json', modelListContract.commands.recheck.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const spaceId = spaceOf(input.spaceId)
      if (input.providerId !== undefined && !api.providers.inSpace(spaceId).some((one) => one.provider.id === input.providerId)) throw new ContractError('PROVIDER_NOT_FOUND', `空间 ${spaceId} 里没有登记服务商 ${input.providerId}`)
      await fetcher.recheck(spaceId, input.providerId)
      return c.json({ providers: rowsOf(spaceId) })
    })
    api.http.mount(routes, [modelListContract])
  },
})
