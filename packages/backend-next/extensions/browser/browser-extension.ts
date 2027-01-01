import { browserContract } from '@onething/contract/browser'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import type { CapabilityExports } from '../capability/capability-extension.js'
import { BrowserDesk } from './browser-desk.js'
import { fetchThroughBrowser, type BrowserFetchOutcome } from './browser-fetch.js'
import { BrowserLease } from './browser-lease.js'
import { browserRoutes } from './browser-routes.js'
import { BrowserPace } from './browser-pace.js'
import { BROWSER_TOOL_TEXT, BrowserTool } from './browser-tool.js'

export interface BrowserExports extends Record<string, unknown> {
  /** 此刻有没有桌面连着(agent 浏览器住在桌面的内置浏览器里)。 */
  online(): boolean
  /**
   * 第三期:替 web_fetch 抓一页要跑脚本的网页 —— 桌面在一块看不见、不进标签栏、不带登录状态的页面里打开它,跑完脚本交回整页 HTML,
   * 用完就关。不碰用户的标签。地址是不是公网由调用方先判。
   */
  fetchPage(url: string): Promise<BrowserFetchOutcome>
}

function seenByCapability(api: ExtensionApi, sessionId: string): string {
  try {
    return api.extensions.has('capability') ? api.extensions.use<CapabilityExports>('capability').seenText(sessionId) : ''
  } catch {
    return ''
  }
}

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
      + '表单的提交按钮,输完按回车,按回车键)出卡问人(browser_speak;YOLO 下不问,卡上可选这个会话里不再问);密码框、验证码框、支付页、文件选择框一律不做。'
      + '出声按站点限速(01-01):同一站点两次出声之间隔 6 到 15 秒的随机时间,不到先等;10 分钟 10 次或 1 小时 40 次到了上限先出卡问人(YOLO 下也问、不能不再问),答允许后那个站点重新计数;只记在内存里。'
      + '点击输入同一时间只许一个会话(租约,这一轮结束或空闲 60 秒还);用户同时在动鼠标键盘时 agent 不停。'
      + '第三期:深搜(一次性 run,没有账本、没人答卡)里只许看 —— 开、跳转、后退、读、滚动、找、截图、关,不点不输、不交给用户,来源规则照发起它的会话与 web_search / web_fetch 交回的文字判,'
      + '标签记在发起它的会话名下;另外交出 fetchPage,替 web_fetch 在看不见、不进标签栏、不带登录状态的页面里跑完脚本抓一页(不发 browser.activity、不占租约)。',
  },
  activate(api): BrowserExports {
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
      seenElsewhere: (sessionId) => seenByCapability(api, sessionId),
      activity: (event) => api.signals.emit('browser.activity', { ...event, at: api.clock.now() }),
      pace: new BrowserPace(api.clock),
    }))
    api.onDispose(() => {
      off()
      lease.dispose()
      desk.dispose()
    })
    return {
      online: () => desk.hasShell(),
      fetchPage: (url) => fetchThroughBrowser({ ask: (request) => desk.ask(request) }, url),
    }
  },
})
