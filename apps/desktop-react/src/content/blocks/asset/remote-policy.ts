/**
 * 远程资产放行表 —— **一行常量说了算,一个 Set 记这一次运行**(正本 §2)。
 *
 * ── 2026-11-27:用户拍板「直接加载」 ────────────────────────────────────
 * 出厂从 `'gate'` 翻成 `'load'`:用户打开一份自己写的文档(README、笔记),里面的
 * 网络图(徽章、图床)必须看得见,而不是一张「点一下才加载」的占位卡。代价是正本
 * §六 11 记的那一条:一张远程图就是一次请求,会把「谁此刻在看这段内容」告诉那台
 * 服务器 —— 这条取舍由用户拍板,判据只在这一行常量上。
 *
 * **翻回 `'gate'` 就是改回这一个字**:`allowHost` / `isHostAllowed` / 图块那张
 * 占位卡一个字不动,它们仍是「按宿主放行」那一档的全部实现。
 */
export const REMOTE_ASSET_POLICY: 'gate' | 'load' = 'load'

/** 本次运行内被人点过「加载图片」的那些宿主。模块级 = 寿命是这个模块实例(见文末)。 */
const allowedHosts = new Set<string>()

/** 放行一个宿主。同一个宿主点第二次是幂等的 —— Set 自己就是这条纪律。 */
export function allowHost(host: string): void {
  if (host) allowedHosts.add(host)
}

export function isHostAllowed(host: string): boolean {
  return REMOTE_ASSET_POLICY === 'load' || allowedHosts.has(host)
}

/**
 * 清空。**用例与热更退役共用这一口**(CLAUDE.md:退役必须复用模块已有的那一口拆卸,
 * 不许写第二套),所以它幂等。
 */
export function resetRemotePolicyForTest(): void {
  allowedHosts.clear()
}

// 模块级可变状态的寿命是模块实例 —— 热更换掉实例时把它收走,免得旧表跟着新模块
// 一起活着(09-01 立法的那条)。生产构建里整段被摇掉。
if (import.meta.hot) {
  import.meta.hot.dispose(() => resetRemotePolicyForTest())
}
