import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

/**
 * **「这个工作区的新会话用哪一型」**(S4-c 模型服务;新后端那一侧)。
 *
 * 新后端没有「空间默认模型」这件设置:不带模型建的会话一律落在后端启动时定的那一对上(桌面上是 deepseek-flash)。
 * 可契约 `session.create` 收 `providerId` / `modelId`,所以壳在建会话时带上就行 —— 带哪一对,就是用户在这个工作区里
 * **最近一次挑的那一型**(模型抽屉里点一行,或模型服务页里点「新会话用它」)。这里记的就是这一格,按工作区分,
 * 存在本机(`localStorage`;一台机器一份,换机器不跟着走 —— 与设置页记着停在哪一页同一类偏好)。没挑过 = 没有这一格,
 * 建会话不带模型,照旧走后端缺省。
 *
 * 三个读者:`models-next.ts`(抽屉在草稿态写「下一条新会话用谁」、选中即默认那一下写进来)、`session-list-next.ts`
 * (`session.create` 带上它)、`provider-settings-next.ts`(模型服务页那一行标「新会话用它」)。
 *
 * ── 存档是不可信输入 ─────────────────────────────────────────────────────
 * 水合按形状归一(与 `content/settings/store.ts` 同一条):不是「字符串 → { providerId, modelId }」的格一律丢掉,
 * 不看版本号。后端那边这一型没了(扩展关了、端点删了)不在这里判 —— 建会话被拒(`MODEL_NOT_FOUND`)时由
 * `session-list-next.ts` 不带模型重来一次并把这一格忘掉。
 *
 * 没有 HMR 退役:模块级只有 store 本身,不订推送、不起计时器(与 `content/settings/store.ts` 同一条判词)。
 */

export interface NewSessionModel {
  readonly providerId: string
  readonly modelId: string
}

interface NewSessionModelsState {
  /** 工作区 id → 那个工作区的新会话用哪一型。 */
  readonly bySpace: Readonly<Record<string, NewSessionModel>>
  remember: (spaceId: string, choice: NewSessionModel) => void
  forget: (spaceId: string) => void
}

/** 一格存档认不认:两格都是非空字符串才算。 */
function choiceOf(raw: unknown): NewSessionModel | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { providerId, modelId } = raw as { providerId?: unknown; modelId?: unknown }
  return typeof providerId === 'string' && providerId && typeof modelId === 'string' && modelId ? { providerId, modelId } : undefined
}

/** 整份存档归一。导出给测试。 */
export function normalizeNewSessionModels(raw: unknown): Record<string, NewSessionModel> {
  const out: Record<string, NewSessionModel> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [spaceId, value] of Object.entries(raw as Record<string, unknown>)) {
    const choice = choiceOf(value)
    if (spaceId && choice) out[spaceId] = choice
  }
  return out
}

export const useNewSessionModels = create<NewSessionModelsState>()(
  persist(
    (set) => ({
      bySpace: {},
      remember: (spaceId, choice) =>
        set((state) => {
          const before = state.bySpace[spaceId]
          if (before && before.providerId === choice.providerId && before.modelId === choice.modelId) return state
          return { bySpace: { ...state.bySpace, [spaceId]: { providerId: choice.providerId, modelId: choice.modelId } } }
        }),
      forget: (spaceId) =>
        set((state) => {
          if (!(spaceId in state.bySpace)) return state
          const next = { ...state.bySpace }
          delete next[spaceId]
          return { bySpace: next }
        }),
    }),
    {
      name: 'onething.next.new-session-model',
      storage: createJSONStorage(() => localStorage),
      merge: (persisted, current) => ({ ...current, bySpace: normalizeNewSessionModels((persisted as { bySpace?: unknown } | undefined)?.bySpace) }),
      partialize: (state) => ({ bySpace: state.bySpace }),
    },
  ),
)

/** 这个工作区的新会话用哪一型;没挑过答 undefined。 */
export function newSessionModelOf(spaceId: string): NewSessionModel | undefined {
  return useNewSessionModels.getState().bySpace[spaceId]
}

/** 组件侧的读法。 */
export function useNewSessionModel(spaceId: string): NewSessionModel | undefined {
  return useNewSessionModels((state) => state.bySpace[spaceId])
}
