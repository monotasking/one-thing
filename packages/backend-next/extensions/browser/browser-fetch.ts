/**
 * Agent 浏览器第三期:替 web_fetch 抓一页要跑脚本的网页。
 *
 * 不是标签页:桌面在一块看不见、不进标签栏的页面里打开它(匿名的内存分区,不带用户的登录状态),跑完脚本交回整页
 * HTML,用完就关。所以这里不发 `browser.activity`、不占租约、不判来源规则 —— 它与 web_fetch 自己去抓同一个分量,
 * 地址是不是公网由 web_fetch 那一侧先判,桌面在请求时再拦一次。
 */
import { ContractError } from '@onething/contract/contract-define'
import type { BrowserFetched, BrowserReply } from '@onething/contract/browser'
import type { BrowserAsk } from './browser-desk.js'

/** 发给桌面的 `fetch` 请求挂在这个会话名下:它不属于任何一条会话,桌面也不拿它分组标签。 */
export const BROWSER_FETCH_SESSION = 'web_fetch'

export type BrowserFetchOutcome =
  | { readonly kind: 'page'; readonly page: BrowserFetched }
  | { readonly kind: 'problem'; readonly problem: string }

export interface BrowserFetchDeps {
  ask(request: BrowserAsk): Promise<BrowserReply>
}

export async function fetchThroughBrowser(deps: BrowserFetchDeps, url: string): Promise<BrowserFetchOutcome> {
  let reply: BrowserReply
  try {
    reply = await deps.ask({ sessionId: BROWSER_FETCH_SESSION, op: 'fetch', url })
  } catch (error) {
    if (error instanceof ContractError && error.code === 'BROWSER_NO_SHELL') return { kind: 'problem', problem: 'no-shell' }
    if (error instanceof ContractError && error.code === 'BROWSER_TIMEOUT') return { kind: 'problem', problem: 'timeout' }
    throw error
  }
  if (reply.problem !== null) return { kind: 'problem', problem: reply.problem }
  if (reply.fetched === null || reply.fetched === undefined) return { kind: 'problem', problem: 'load-failed' }
  return { kind: 'page', page: reply.fetched }
}
