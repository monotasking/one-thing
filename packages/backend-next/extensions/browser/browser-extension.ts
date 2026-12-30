import { browserContract } from '@onething/contract/browser'
import { defineExtension } from '@onething/backend-next/extension'
import { BrowserDesk } from './browser-desk.js'
import { browserRoutes } from './browser-routes.js'
import { BROWSER_TOOL_TEXT, BrowserTool } from './browser-tool.js'

export const browserExtension = defineExtension({
  manifest: {
    id: 'browser',
    name: 'Agent 浏览器',
    version: '0.0.0',
    texts: [BROWSER_TOOL_TEXT],
    description: 'Agent 浏览器第一期(只读):工具 browser 让模型在桌面内置浏览器里用 agent 身份(分区 persist:browser-agent)开标签页、跳转、后退、读正文与链接与可操作元素(编号)、滚动后只交新内容、在最近一次读到的内容里找字、截图、把标签页交给用户登录、关标签页。'
      + '后端不碰浏览器:桌面主进程 hello 报到后订信号 browser.requested,做完 report 回执,最多等 30 秒;没有桌面连着时工具直接报不可用。'
      + '打开或跳转到对话里没出现过的网址(用户消息与工具结果里都没有)先问人,防止模型把数据拼进网址带出去。页面内容一律包成外部内容。每一步发信号 browser.activity。'
      + '这一期不点击、不输入、不提交。',
  },
  activate(api) {
    const desk = new BrowserDesk({
      clock: api.clock,
      log: api.log,
      emit: (name, payload) => api.signals.emit(name, payload),
    })
    api.http.mount(browserRoutes(desk), [browserContract])
    const off = api.tools.register(new BrowserTool({
      ask: (request) => desk.ask(request),
      hasShell: () => desk.hasShell(),
      messages: (sessionId) => api.sessions.messagesOnBranch(sessionId),
      activity: (event) => api.signals.emit('browser.activity', { ...event, at: api.clock.now() }),
    }))
    api.onDispose(() => {
      off()
      desk.dispose()
    })
  },
})
