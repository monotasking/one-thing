import type { ContractClient } from '@onething/client-next/client-next-client'
import type { SettingsContract, SettingsSection } from '@onething/contract/settings'

/**
 * **设置的「现读 → 改 → 写回」**(S4-c;连接器、已授权、扩展详情三处的新后端那一套共用)。
 *
 * 新后端设置的 `patch` 是「给的顶层键整个覆盖」:`mcp.servers`、`permissions.commandRules` 都是**一整格**。所以改其中
 * 一台 / 一条之前,先问一次此刻的值(不读界面手里那份缓存 —— 权限卡上点「以后不问」时后端自己也在写这一格),在它
 * 上面改完再整格写回。两边同一秒都在写同一格时后写的会盖掉先写的:单用户下要窗口与卡片同一秒操作才撞,接受了
 * (`docs/design/rewrite-2026-10/desktop-data-layer.md` 风险那一节同口径)。
 *
 * `change` 答 `null` = 没什么可改的(要删的那一条已经不在了),这时不写。
 */
export async function updateSettingsSection(
  settings: ContractClient<SettingsContract>,
  id: string,
  change: (value: Readonly<Record<string, unknown>>) => Record<string, unknown> | null,
  spaceId?: string,
): Promise<SettingsSection | null> {
  const current = await settings.queries.get({ id, ...(spaceId ? { spaceId } : {}) })
  const patch = change(current.value)
  if (patch === null) return null
  return settings.commands.patch({ id, patch, ...(spaceId ? { spaceId } : {}) })
}

/** `settings.changed` 那一帧说的是不是这一节(信号的形由契约给,这里只认 `id`)。 */
export function settingsChangedFor(payload: unknown, id: string): boolean {
  return typeof payload === 'object' && payload !== null && (payload as { id?: unknown }).id === id
}
