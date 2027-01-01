/**
 * web_fetch 的浏览器那一家(Agent 浏览器第三期):本机抓回来的只是一个要跑脚本才有内容的空壳、网站拒了本机的请求、
 * 或者超时的时候,请桌面的内置浏览器在一块看不见、不带登录状态的页面里把它打开、跑完脚本,再照本机那一家同一套办法
 * 取正文转 Markdown。排在本机之后、DeepSeek 之前;桌面没开就不可用,auto 直接跳过它。
 */
import type { CapabilityPorts, CapabilityProvider } from '../../capability-types.js'
import { PageFetchError, type FetchedPage, type WebFetchProvider } from '../../capability-web-fetch.js'
import { htmlPage } from '../local/capability-local-html.js'

export const BROWSER_WEB_FETCH_PRIORITY = 50

export function createBrowserWebFetchProvider(): CapabilityProvider<WebFetchProvider> {
  return {
    capabilityId: 'web_fetch',
    providerId: 'browser',
    priority: BROWSER_WEB_FETCH_PRIORITY,
    credential: null,
    isAvailable: (_spaceId, ports) => ports.hasScriptedPages?.() === true,
    create(_spaceId: string, ports: CapabilityPorts): WebFetchProvider {
      return {
        async fetchPage({ url, signal }): Promise<FetchedPage> {
          if (ports.scriptedPage === undefined) throw new PageFetchError('service-error', { reason: 'no browser' })
          await ports.requirePublic(url)
          const rendered = await ports.scriptedPage(url, signal)
          // 网页自己跳到别处时,落脚的那一处也要是公网(桌面那一侧在请求时已经拦过一次,这里按最终网址再判一次)。
          if (rendered.url !== url) await ports.requirePublic(rendered.url)
          const { title, markdown } = htmlPage(rendered.html, rendered.url)
          if (markdown.trim() === '') throw new PageFetchError('no-text')
          const shown = title || rendered.title
          return { url: rendered.url, ...(shown === '' ? {} : { title: shown }), markdown }
        },
      }
    },
  }
}
