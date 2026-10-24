/**
 * `seed-large-ledger-next.mjs` 的类型面。仓里 `allowJs` 是关的,而
 * `packages/backend-next/session/__tests__/session-large-fixture.test.ts` 要 import 它(后端打开夹具 store 之后
 * `session.list` / `session.get` 答得出、与夹具声称的数目一致)—— 没有这份声明 tsc 就答「找不到声明文件」。
 * 一份实现、两个消费者(门与那条测试):两边跑的必须是同一份夹具。
 */

export interface ConversationOptions {
  readonly id?: string
  readonly title?: string
  readonly messages?: number
  readonly toolCalls?: number
  readonly targetBytes?: number
  readonly resultBytes?: number
  readonly maxInlineResultBytes?: number
  readonly recipeWindow?: number
  readonly replyChars?: number
  readonly userChars?: number
  readonly reasoningEveryTurns?: number
  readonly reasoningChars?: number
  readonly largeResults?: number
  readonly largeResultBytes?: number
  readonly compactAtEnd?: boolean
  readonly kind?: 'chat' | 'coding'
  readonly workdir?: string
}

export interface SeedStoreOptions {
  readonly large?: ConversationOptions
  readonly medium?: ConversationOptions
  readonly fillers?: number
  readonly projectEvery?: number
  readonly threadsPerProject?: number
  readonly seed?: number
  readonly startedAt?: number
  readonly msPerRecord?: number
}

export interface SeededConversation {
  readonly sessionId: string
  readonly title: string
  readonly bytes: number
  readonly records: number
  readonly lastSeq: number
  readonly blobs: number
  readonly blobBytes: number
  readonly resultBytes: number
  readonly recipeWindow: number
  readonly turns: number
  readonly messages: number
  readonly toolCalls: number
  readonly inlineResults: number
  readonly inlineResultBytes: number
  readonly recipeBytes: number
  readonly firstMessageId: string
  readonly lastMessageId: string
}

export interface SeededStore {
  readonly store: string
  readonly large: SeededConversation
  readonly medium: SeededConversation
  readonly fillers: { readonly sessions: number; readonly projects: number; readonly threads: number; readonly bytes: number }
  readonly sessions: number
  readonly cards: number
  readonly indexBytes: number
  readonly writeMs: number
}

export interface VerifiedStore {
  readonly ok: true
  readonly sessions: number
  readonly cards: number
  readonly blobRefs: number
  readonly large: {
    readonly bytes: number
    readonly records: number
    readonly messages: number
    readonly toolParts: number
    readonly readMs: number
    readonly parseMs: number
    readonly foldMs: number
    readonly getJsonBytes: number
    readonly stringifyMs: number
  }
}

export declare const SESSIONS_INDEX_VERSION: number
export declare const CONVERSATION_DEFAULTS: Required<Omit<ConversationOptions, 'id' | 'workdir'>> & { readonly workdir: undefined }
export declare const STORE_DEFAULTS: Required<Omit<SeedStoreOptions, 'large' | 'medium'>> & { readonly large: ConversationOptions; readonly medium: ConversationOptions }
export declare const SMALL_STORE: SeedStoreOptions
export declare function seedNextStore(store: string, options?: SeedStoreOptions): SeededStore
export declare function verifyNextStore(store: string, seeded: SeededStore): VerifiedStore
