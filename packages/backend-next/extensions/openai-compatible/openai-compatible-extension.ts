import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { openaiCompatibleContract } from '@onething/contract/openai-compatible'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { CompatibleEndpoints } from './openai-compatible-endpoints.js'
import { OPENAI_COMPATIBLE_SETTINGS_VERSION, openaiCompatibleSettingsSchema, planEndpoints, type OpenaiCompatibleSettings } from './openai-compatible-settings.js'

export const openaiCompatibleExtension = defineExtension({
  manifest: {
    id: 'openai-compatible',
    name: 'OpenAI 兼容端点',
    provider: true,
    version: '0.0.0',
    description: '用户自己配的 OpenAI Chat 兼容端点(自建 vLLM / Ollama / 没内置的服务商):设置 openai-compatible.endpoints(按空间分,每个空间各一份)里每条端点 { id, name, baseUrl, apiKeyEnv?, thinkingWire, models } 在那个空间里登记成一家服务商,服务商 id = 端点 id,协议是 OpenAI Chat(POST <baseUrl>/chat/completions 流式,思考块读 reasoning_content);模型表照设置,模型缺省不会思考、只收文本、单价缺省记 0;thinkingWire 是 none 时明确选了思考档位也不发字段,是 reasoning_effort 时发 reasoning_effort。钥匙先取凭证池里这个端点 id 第一条没停用的(credentials add providerId=<端点 id>),池子里没有再读 apiKeyEnv 指的环境变量(只在缺省空间);池子一变就用新钥匙重建实例。设置一改按差集走:新端点登记、删掉的注销、任何字段改了的注销重登、没改的不动。条目有问题(id 不合 [a-z][a-z0-9-]*、baseUrl 不是 http(s) 网址、没有模型、id 与前面一条重复、模型 id 重复、缺省思考档位不在 levels 里、登记不上 —— 多半是 id 已被别的服务商占了)的记一行 warn、跳过,不挡别的端点;openaiCompatible.endpoints 列一个空间(入参 spaceId,不给是 default)每条端点的模型与问题。',
    settings: { version: OPENAI_COMPATIBLE_SETTINGS_VERSION, scope: 'space', schema: openaiCompatibleSettingsSchema },
  },
  async activate(api) {
    const bySpace = new Map<string, CompatibleEndpoints>()
    await api.spaces.each(async (space) => {
      const endpoints = new CompatibleEndpoints(space.providers, api.log)
      bySpace.set(space.spaceId, endpoints)
      space.onDispose(async () => {
        bySpace.delete(space.spaceId)
        await endpoints.close()
      })
      await endpoints.replace(planEndpoints(space.settings.get<OpenaiCompatibleSettings>().endpoints))
      space.settings.onChange(() => { void endpoints.replace(planEndpoints(space.settings.get<OpenaiCompatibleSettings>().endpoints)) })
    })
    const routes = new Hono()
    routes.post('/api/openaiCompatible/endpoints', zValidator('json', openaiCompatibleContract.queries.endpoints.input, invalidInput), async (c) => {
      const spaceId = c.req.valid('json').spaceId ?? DEFAULT_SPACE_ID
      const endpoints = bySpace.get(spaceId)
      if (endpoints === undefined) throw new ContractError('SPACE_NOT_FOUND', `空间清单里没有这个空间(或它正在删):${spaceId}`)
      return c.json({ endpoints: await endpoints.cards() })
    })
    api.http.mount(routes, [openaiCompatibleContract])
  },
})
