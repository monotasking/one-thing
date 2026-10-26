import type { ContractClient } from '@onething/client-next/client-next-client'
import { spacesContract, type SpaceCard, type SpacesContract } from '@onething/contract/spaces'
import type { SpaceRecord } from '@shared/ipc/spaces'
import { useWorkspaceStore } from '../../workspace/store'
import { SPACE_REMOVE_INCOMPLETE, type SpacesAbilities, type SpacesPort } from '../spaces-port'
import { nextApi, whenNextConnected } from './next-connection'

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

/* ── 工作区端口的新后端那一套(10-26:建、改名、删接上新后端)──────────────────── */

/** 新后端能做到的三件(`SpacesAbilities` 的判词在 `../spaces-port.ts`)。 */
export const NEXT_SPACES_ABILITIES: SpacesAbilities = { recolor: false, copyFrom: true, removeTakesSessions: true }

/** 新后端删除被拒的码 → 端口词表里那几个码(界面按它们挑人话;对照不上的原样带回去)。 */
const REMOVE_CODES: Readonly<Record<string, string>> = {
  DEFAULT_SPACE_UNDELETABLE: 'DEFAULT_SPACE',
  SPACE_NOT_FOUND: 'NOT_FOUND',
  SPACE_DELETE_INCOMPLETE: SPACE_REMOVE_INCOMPLETE,
}

function failureOf(error: unknown): { success: false; error: string; code?: string } {
  const code = (error as { code?: unknown } | null)?.code
  return { success: false, error: error instanceof Error ? error.message : String(error), ...(typeof code === 'string' ? { code } : {}) }
}

function recordOf(card: SpaceCard): SpaceRecord {
  return { id: card.id, name: card.name, createdAt: card.createdAt }
}

/**
 * 工作区端口(`../spaces-port.ts`)的新后端那一套:契约 `spaces` 的 `list` / `create`(可带 `copyFrom`)/ `rename` / `delete`。
 * 后端答的具名错误一律折成端口的 `{ success: false, error, code }`(那只端口的写路本来就是这个形);删除的码对照成端口词表。
 * 没有色这一格:`update` 只认名字,只给色就答一句「做不到」(界面在 `recolor: false` 时不画换色,走不到这里)。
 */
export function nextSpacesPort(api: () => Promise<ContractClient<SpacesContract>> = () => nextApi(spacesContract)): SpacesPort {
  return {
    abilities: NEXT_SPACES_ABILITIES,
    ready: () => whenNextConnected(),
    list: async () => {
      try {
        return { success: true, spaces: spaceRecordsOf(await (await api()).queries.list({})) }
      } catch (error) {
        return failureOf(error)
      }
    },
    create: async (request) => {
      try {
        const card = await (await api()).commands.create({ name: request.name, ...(request.copyFrom ? { copyFrom: request.copyFrom } : {}) })
        return { success: true, space: recordOf(card) }
      } catch (error) {
        return failureOf(error)
      }
    },
    update: async (request) => {
      if (request.name === undefined) return { success: false, error: 'recolor is not supported' }
      try {
        return { success: true, space: recordOf(await (await api()).commands.rename({ spaceId: request.id, name: request.name })) }
      } catch (error) {
        return failureOf(error)
      }
    },
    remove: async (id) => {
      try {
        await (await api()).commands.delete({ spaceId: id })
        return { success: true, removed: true }
      } catch (error) {
        const failure = failureOf(error)
        return { ...failure, ...(failure.code && REMOVE_CODES[failure.code] ? { code: REMOVE_CODES[failure.code] } : {}) }
      }
    },
  }
}
