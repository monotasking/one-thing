import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { apiSpyContract } from '@onething/contract/api-spy'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { CaptureStore } from './api-spy-capture.js'
import { API_SPY_CAPTURES_FILE, CapturePersister, capturesOf } from './api-spy-persist.js'
import { ApiSpyServer, type ApiSpyAddress } from './api-spy-server.js'
import { API_SPY_DEFAULT_PORT, API_SPY_SETTINGS_VERSION, apiSpySettingsSchema, type ApiSpySettings } from './api-spy-settings.js'

interface Running {
  readonly requestedPort: number
  readonly address: ApiSpyAddress
  readonly server: ApiSpyServer
}

export const apiSpyExtension = defineExtension({
  manifest: {
    id: 'api-spy',
    name: 'API 观测台',
    version: '0.0.0',
    description: '假装成 OpenAI / Anthropic 的接口,把客户端发来的系统提示词、工具描述与消息摆出来看。设置 `api-spy` 是全局一份:'
      + '`enabled` 开着才监听,`port` 是监听端口(只绑 127.0.0.1,缺省 ' + API_SPY_DEFAULT_PORT + ',0 = 让系统挑),`maxCaptures` 是最多留几条。'
      + '那个端口上同时是抓包口与观测界面:`GET /` 是整页界面;`POST /v1/chat/completions`(OpenAI Chat,流式与非流式)与 '
      + '`POST /v1/messages`(Anthropic Messages,流式与非流式)收请求,`POST /v1/messages/count_tokens` 答一个粗估的 token 数,'
      + '`GET /v1/models` 答一只占位模型。抓包口**不认 Bearer token、不校验 key、不转发** —— 它只把请求按可读形状记下来(新的在前,'
      + '满了挤掉最旧的;落在扩展自己的 derived 存储 captures.json 里,重启后端还在,点「清空」才没),再答一句「已记录……打开 <地址> 看」让客户端这一轮收场;认证头不记,只留 user-agent 与协议版本这类不敏感的几格。'
      + '每个请求记:System(OpenAI 的 system / developer 消息拼起来,Anthropic 的 `system`)、tools(OpenAI 的 `function.parameters` / '
      + 'Anthropic 的 `input_schema` 原样)、messages(文本 / 图片 / tool_use / tool_result / thinking 分块)、请求头与原始 JSON(太长截断)。'
      + '界面每 1.2 秒读一次状态,左边列最近请求、右边按 概览 / System / 工具 / 消息 / 原始 JSON 五页看;有复制与清空,「暂停」写设置把端口关掉。'
      + '契约 api-spy 给别的客户端:status(开着没、真实端口、两个地址、监听失败的原话)、captures / capture(列表与全文)、clear、setEnabled。'
      + '改端口或关开关时端口当场收掉(在飞的连接一起断);后端退出也收。端口被占时记一行 warn,status 的 error 给出原因,不挡后端启动。',
    storage: { kinds: ['derived'] },
    settings: { version: API_SPY_SETTINGS_VERSION, scope: 'global', schema: apiSpySettingsSchema },
  },
  async activate(api) {
    const store = new CaptureStore(api.settings.get<ApiSpySettings>().maxCaptures)
    const persisted = await api.storage.readJson<unknown>('derived', API_SPY_CAPTURES_FILE).catch((err: unknown) => {
      api.log.warn('api spy persisted captures unreadable', { err })
      return null
    })
    store.load(capturesOf(persisted))
    const persister = new CapturePersister(store, api.storage, api.log)
    const offChange = store.onChange(() => persister.request())
    let running: Running | null = null
    let error: string | null = null
    let queue: Promise<void> = Promise.resolve()

    const settings = (): ApiSpySettings => api.settings.get<ApiSpySettings>()

    const stop = async (): Promise<void> => {
      const current = running
      running = null
      if (current !== null) await current.server.close()
    }

    const sync = async (): Promise<void> => {
      const next = settings()
      store.setLimit(next.maxCaptures)
      if (!next.enabled) {
        error = null
        await stop()
        return
      }
      if (running !== null && running.requestedPort === next.port) return
      await stop()
      const server = new ApiSpyServer({
        store,
        log: api.log,
        clock: api.clock,
        enabled: () => settings().enabled,
        setEnabled: async (enabled) => { await api.settings.patch({ enabled }) },
        error: () => error,
      })
      try {
        const address = await server.listen(next.port)
        running = { requestedPort: next.port, address, server }
        error = null
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
        api.log.warn('api spy listen failed', { port: next.port, err })
        await server.close()
      }
    }

    const schedule = (): void => {
      queue = queue.then(sync).catch((err: unknown) => { api.log.error('api spy sync failed', { err }) })
    }

    await sync()
    api.settings.onChange((_value, keys) => {
      if (keys.includes('enabled') || keys.includes('port') || keys.includes('maxCaptures')) schedule()
    })
    api.onDispose(async () => {
      await queue.catch(() => undefined)
      await stop()
      offChange()
      await persister.close()
    })

    const routes = new Hono()
    routes.post('/api/api-spy/status', zValidator('json', apiSpyContract.queries.status.input, invalidInput), (c) => {
      const next = settings()
      const address = running?.address ?? null
      return c.json({
        enabled: next.enabled,
        running: address !== null,
        port: address?.port ?? next.port,
        baseUrl: address?.baseUrl ?? null,
        openaiBaseUrl: address === null ? null : `${address.baseUrl}/v1`,
        anthropicBaseUrl: address?.baseUrl ?? null,
        error,
        captures: store.size(),
        maxCaptures: next.maxCaptures,
      })
    })
    routes.post('/api/api-spy/captures', zValidator('json', apiSpyContract.queries.captures.input, invalidInput), (c) => {
      return c.json({ items: store.summaries() })
    })
    routes.post('/api/api-spy/capture', zValidator('json', apiSpyContract.queries.capture.input, invalidInput), (c) => {
      const id = c.req.valid('json').id
      const capture = store.get(id)
      if (capture === undefined) throw new ContractError('NO_SUCH_CAPTURE', `没有这一条抓包:${id}`)
      return c.json(capture)
    })
    routes.post('/api/api-spy/setEnabled', zValidator('json', apiSpyContract.commands.setEnabled.input, invalidInput), async (c) => {
      const enabled = c.req.valid('json').enabled
      await api.settings.patch({ enabled })
      await queue
      return c.json({ enabled: settings().enabled })
    })
    routes.post('/api/api-spy/clear', zValidator('json', apiSpyContract.commands.clear.input, invalidInput), (c) => {
      return c.json({ cleared: store.clear() })
    })
    api.http.mount(routes, [apiSpyContract])
  },
})
