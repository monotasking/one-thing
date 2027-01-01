/**
 * deep-search —— 用一个**不带会话**的一次性 run 跑多轮搜索 / 读页，返回证据。
 *
 * 判词（2026-11-24）：研究过程不需要变成一条用户能在列表里打开的会话。
 * `api.sessions.runOneShot` 复用同一套 run loop（服务商、工具、权限、max steps、
 * 用量），但账本、blob、settle 观察者都不落真会话；工具限成 `web_search` /
 * `web_fetch`，systemPrompt 换成研究提示。结果只给主模型证据（来源 + 摘录），
 * 不写答案；答案由主模型写。
 */
import { defineExtension } from '@onething/backend-next/extension'
import type { ToolCallModelExports } from '../tool-call/tool-call-extension.js'
import { DEEP_SEARCH_CONSUMER } from './deep-search-prompt.js'
import { DeepSearchTool } from './deep-search-tools.js'

export const deepSearchExtension = defineExtension({
  manifest: {
    id: 'deep-search',
    name: '深搜',
    version: '0.0.0',
    texts: ['deep-search-system.md', 'deep-search-tool.md', 'deep-search-browser.md'],
    description: 'deep_search 工具：跑一轮一次性 run（不建会话），多轮调用 web_search / web_fetch，收集来源与摘录后返回给主模型；工具被限制成这两只，桌面开着时再加 browser（只许看：开、读、滚动、找、截图、关，不点不输），模型取 tool-call 扩展按空间配的那一个。',
  },
  activate(api) {
    const dispose = api.tools.register(new DeepSearchTool({ api }))
    api.onDispose(dispose)
    try {
      api.extensions.use<ToolCallModelExports>('tool-call').register(DEEP_SEARCH_CONSUMER)
    } catch (error) {
      api.log.warn('deep-search: tool-call extension is not available; one-shot run will use the session model', { error })
    }
  },
})
