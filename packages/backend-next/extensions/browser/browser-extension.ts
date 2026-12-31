import { browserContract } from '@onething/contract/browser'
import { defineExtension } from '@onething/backend-next/extension'
import { BrowserDesk } from './browser-desk.js'
import { BrowserLease } from './browser-lease.js'
import { browserRoutes } from './browser-routes.js'
import { BROWSER_TOOL_TEXT, BrowserTool } from './browser-tool.js'

export const browserExtension = defineExtension({
  manifest: {
    id: 'browser',
    name: 'Agent 浏览器',
    version: '0.0.0',
    texts: [BROWSER_TOOL_TEXT],
    description: 'Agent 浏览器(第一期只读、第二期点击输入):工具 browser 让模型操作桌面内置浏览器 —— 与用户同一组标签、同一份登录状态(12-31 起不再有单独的 agent 身份),用户看得到的它都看得到,它开的用户也看得到;它能列标签(标出用户正在看的那格)、开标签页、跳转、后退、读正文与链接与可操作元素(编号)、滚动后只交新内容、在最近一次读到的内容里找字、截图、把标签页交给用户登录、关标签页。'
      + '后端不碰浏览器:桌面主进程 hello 报到后订信号 browser.requested,做完 report 回执,最多等 30 秒;没有桌面连着时工具直接报不可用。'
      + '打开或跳转到对话里没出现过的网址(用户消息与工具结果里都没有)先问人,防止模型把数据拼进网址带出去。页面内容一律包成外部内容。每一步发信号 browser.activity。'
      + '第二期:按读到的元素编号点击、输入、选择、按键。每一步先请桌面 inspect 那个元素拿现场事实;替用户出声的动作(元素文字像发帖、评论、私信、点赞、关注、提交、购买、删除,'
      + '表单的提交按钮,输完按回车,按回车键)每次出卡问人(browser_speak,不能记住,YOLO 也问);密码框、验证码框、支付页、文件选择框一律不做。'
      + '点击输入同一时间只许一个会话(租约,这一轮结束或空闲 60 秒还);用户同时在动鼠标键盘时 agent 不停。',
  },
  activate(api) {
    const desk = new BrowserDesk({
      clock: api.clock,
      log: api.log,
      emit: (name, payload) => api.signals.emit(name, payload),
    })
    api.http.mount(browserRoutes(desk), [browserContract])
    const lease = new BrowserLease(api.clock)
    api.stages.observe('settle', (_settle, ctx) => { lease.release(ctx.sessionId) })
    const off = api.tools.register(new BrowserTool({
      lease,
      ask: (request) => desk.ask(request),
      hasShell: () => desk.hasShell(),
      messages: (sessionId) => api.sessions.messagesOnBranch(sessionId),
      activity: (event) => api.signals.emit('browser.activity', { ...event, at: api.clock.now() }),
    }))
    api.onDispose(() => {
      off()
      lease.dispose()
      desk.dispose()
    })
  },
})
