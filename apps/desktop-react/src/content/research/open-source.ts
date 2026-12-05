import { openLink } from '../link-open'

/**
 * 打开一条来源 —— **与正文里的链接走同一条路**:http(s) 进内置浏览器开一格,
 * 宿主没有内置浏览器(网页壳 / 单测)时交给系统。
 *
 * 不另写一份:「这条地址该谁开、开不成退到哪」的判词住在 `content/link-open`
 * 的 `openLink` 上,检索段、出处引用与 markdown 行内链接是同一件事的三个入口,
 * 三份实现迟早分叉。
 */
export async function openSourceUrl(url: string): Promise<boolean> {
  return openLink(url)
}
