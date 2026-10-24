import type { ContractClient } from '@onething/client-next/client-next-client'
import { spacesContract, type SpaceCard, type SpacesContract } from '@onething/contract/spaces'
import type { SpaceRecord } from '@shared/ipc/spaces'
import { useWorkspaceStore } from '../../workspace/store'
import { nextApi } from './next-connection'

/**
 * **新后端下「有哪些空间」这一格**(S4-b 笔 3 的空间兜底;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6)。
 *
 * ── 病 ────────────────────────────────────────────────────────────────
 * 壳本地记着的「当前空间」(`workspace/store.ts` 的 persist 槽 `currentId`)是旧后端那一边的 id;新后端的空间是另一张
 * 清单,里面多半没有它。新后端下工作区列表又不读(旧接口),于是 `workspace/current.ts` 的 `currentSpaceId()` 走
 * 「列表空 = 还没问过 = 原样相信 persist 槽」那一支,一路交出那个旧 id:新建会话带着它去 `session.create`,后端答
 * `SPACE_NOT_FOUND`;会话列表按它筛,筛成空的。
 *
 * ── 治法 ──────────────────────────────────────────────────────────────
 * 连通之后把新后端的 `spaces.list` 交给工作区 store 当「有哪些空间」(`spaces` + `status: 'ready'`),**不碰
 * `currentId`**。之后「当前空间」怎么解析仍只有 `currentSpaceId()` 那一处判据:记着的 id 在清单里就是它,不在就
 * 落回缺省空间 —— 契约认缺省的方式是 `DEFAULT_SPACE_ID`(`default`,「一直在、排第一、不能删」,与壳的缺省同一个
 * id),所以不必再写一条「退到列表第一个」的旁路。正在删的空间(`deleting`)不进清单:往里建会话后端答
 * `SPACE_DELETING`,站在它上面与站在一个不存在的空间上是同一件事。
 *
 * **旧后端那份记忆原样留着**:persist 槽只存 `currentId`,这里一个字不写它;开关关回来时旧后端读回自己的空间清单,
 * 同一个 `currentId` 又解析回旧后端里的那个空间。屏幕上的 ✓(`projectWorkspaces`)与列表过滤、新建带的空间读的
 * 是同一条判据,所以三处不会说不一样的话。
 *
 * 谁调它:新会话列表实现(`session-list-next.ts`)每次取全库账时并行拉一次 —— 第一次投影之前空间就已就位(列表
 * 不会先按旧 id 筛成空再跳回来),之后每次整表重拉顺带对齐(CLI 新建 / 删了空间)。只在新后端下发生:那只实现由
 * `data/backends.ts` 挑。
 */

/** 新后端的空间卡片 → 工作区 store 认的 `SpaceRecord`(正在删的不算)。纯函数。 */
export function spaceRecordsOf(cards: readonly SpaceCard[]): SpaceRecord[] {
  return cards.filter((card) => !card.deleting).map((card) => ({ id: card.id, name: card.name, createdAt: card.createdAt }))
}

/**
 * 拉一次 `spaces.list` 交给工作区 store:只写 `spaces` 与 `status`,不碰 `currentId`。读不到就抛(调用方决定要不要
 * 挡住别的事)。`api` 缺省经 `next-connection.ts`,测试换成假的。
 */
export async function syncNextSpaces(
  api: () => Promise<ContractClient<SpacesContract>> = () => nextApi(spacesContract),
): Promise<void> {
  const cards = await (await api()).queries.list({})
  useWorkspaceStore.setState({ spaces: spaceRecordsOf(cards), status: 'ready', error: undefined })
}
