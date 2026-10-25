import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { openaiCompatibleContract, type CompatibleEndpointCard } from '@onething/contract/openai-compatible'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { defineExtension, invalidInput, type ExtensionSpace } from '@onething/backend-next/extension'
import { checkedEndpointUrl, checkedName, freshEndpointId, requireEndpoint } from './openai-compatible-edits.js'
import { CompatibleEndpoints } from './openai-compatible-endpoints.js'
import { OPENAI_COMPATIBLE_SETTINGS_VERSION, openaiCompatibleSettingsSchema, planEndpoints, type EndpointEntry, type OpenaiCompatibleSettings } from './openai-compatible-settings.js'

interface SpaceEndpoints {
  readonly space: ExtensionSpace
  readonly endpoints: CompatibleEndpoints
  writing: Promise<unknown>
}

export const openaiCompatibleExtension = defineExtension({
  manifest: {
    id: 'openai-compatible',
    name: 'OpenAI 兼容端点',
    provider: true,
    version: '0.0.0',
    description: '用户自己配的 OpenAI Chat 兼容端点(自建 vLLM / Ollama / 中转站 / 没内置的服务商):设置 openai-compatible.endpoints(按空间分,每个空间各一份)里每条端点 { id, name, baseUrl, apiKeyEnv?, thinkingWire?, models? } 在那个空间里登记成一家服务商,服务商 id = 端点 id,协议是 OpenAI Chat(POST <baseUrl>/chat/completions 流式,思考块读 reasoning_content)。端点只要名字和地址:openaiCompatible.add 生成 id(custom- 加 8 位十六进制)写进设置,update 改名字或地址,remove 删掉;钥匙先取凭证池里这个端点 id 第一条没停用的(credentials add providerId=<端点 id>),池子里没有再读 apiKeyEnv 指的环境变量(只在缺省空间);池子一变就用新钥匙重建实例。模型列表有钥匙时由核心从 GET <baseUrl>/models 现拉(按 id 滤掉嵌入、重排、语音、生图这类),手写的 models 只当资料表:写了上下文、单价、思考档的模型用写的,没写的模型缺省不会思考、只收文本、单价记 0;thinkingWire 缺省 none,是 none 时明确选了思考档位也不发字段,是 reasoning_effort 时发 reasoning_effort。服务地址就是端点自己的 baseUrl,不走 models.setProviderBaseUrl。设置一改按差集走:新端点登记、删掉的注销、任何字段改了的注销重登、没改的不动。条目有问题(id 不合 [a-z][a-z0-9-]*、baseUrl 不是 http(s) 网址、id 与前面一条重复、模型 id 重复、缺省思考档位不在 levels 里、登记不上 —— 多半是 id 已被别的服务商占了)的记一行 warn、跳过,不挡别的端点;openaiCompatible.endpoints 列一个空间(入参 spaceId,不给是 default)每条端点的卡片与问题。',
    settings: { version: OPENAI_COMPATIBLE_SETTINGS_VERSION, scope: 'space', schema: openaiCompatibleSettingsSchema },
  },
  async activate(api) {
    const bySpace = new Map<string, SpaceEndpoints>()
    await api.spaces.each(async (space) => {
      const endpoints = new CompatibleEndpoints(space.providers, api.log)
      bySpace.set(space.spaceId, { space, endpoints, writing: Promise.resolve() })
      space.onDispose(async () => {
        bySpace.delete(space.spaceId)
        await endpoints.close()
      })
      await endpoints.replace(planEndpoints(space.settings.get<OpenaiCompatibleSettings>().endpoints))
      space.settings.onChange(() => { void endpoints.replace(planEndpoints(space.settings.get<OpenaiCompatibleSettings>().endpoints)) })
    })
    const spaceOf = (spaceId: string | undefined): SpaceEndpoints => {
      const found = bySpace.get(spaceId ?? DEFAULT_SPACE_ID)
      if (found === undefined) throw new ContractError('SPACE_NOT_FOUND', `空间清单里没有这个空间(或它正在删):${spaceId ?? DEFAULT_SPACE_ID}`)
      return found
    }
    const edit = async (spaceId: string | undefined, change: (entries: readonly EndpointEntry[]) => { readonly entries: readonly EndpointEntry[]; readonly id: string }): Promise<CompatibleEndpointCard> => {
      const target = spaceOf(spaceId)
      const run = target.writing.then(async () => {
        const next = change(target.space.settings.get<OpenaiCompatibleSettings>().endpoints)
        await target.space.settings.patch({ endpoints: next.entries })
        const card = (await target.endpoints.cards()).find((one) => one.id === next.id)
        if (card === undefined) throw new Error(`端点 ${next.id} 写进设置之后没有卡片`)
        return card
      })
      target.writing = run.catch(() => undefined)
      return run
    }
    const routes = new Hono()
    routes.post('/api/openaiCompatible/endpoints', zValidator('json', openaiCompatibleContract.queries.endpoints.input, invalidInput), async (c) => {
      return c.json({ endpoints: await spaceOf(c.req.valid('json').spaceId).endpoints.cards() })
    })
    routes.post('/api/openaiCompatible/add', zValidator('json', openaiCompatibleContract.commands.add.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const name = checkedName(input.name)
      const baseUrl = checkedEndpointUrl(input.baseUrl)
      return c.json(await edit(input.spaceId, (entries) => {
        const id = freshEndpointId(entries)
        return { id, entries: [...entries, { id, name, baseUrl, thinkingWire: 'none', models: [] }] }
      }))
    })
    routes.post('/api/openaiCompatible/update', zValidator('json', openaiCompatibleContract.commands.update.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const name = input.name === undefined ? undefined : checkedName(input.name)
      const baseUrl = input.baseUrl === undefined ? undefined : checkedEndpointUrl(input.baseUrl)
      return c.json(await edit(input.spaceId, (entries) => {
        requireEndpoint(entries, input.id)
        const changed = entries.map((entry) => (entry.id !== input.id ? entry : { ...entry, ...(name === undefined ? {} : { name }), ...(baseUrl === undefined ? {} : { baseUrl }) }))
        return { id: input.id, entries: changed }
      }))
    })
    routes.post('/api/openaiCompatible/remove', zValidator('json', openaiCompatibleContract.commands.remove.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const target = spaceOf(input.spaceId)
      const run = target.writing.then(async () => {
        const entries = target.space.settings.get<OpenaiCompatibleSettings>().endpoints
        requireEndpoint(entries, input.id)
        await target.space.settings.patch({ endpoints: entries.filter((entry) => entry.id !== input.id) })
        await target.endpoints.cards()
      })
      target.writing = run.catch(() => undefined)
      await run
      return c.json({ id: input.id })
    })
    api.http.mount(routes, [openaiCompatibleContract])
  },
})
