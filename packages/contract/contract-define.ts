import { z } from 'zod'

export interface CommandSpec<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly description: string
  readonly input: I
  readonly output: O
}

export interface QuerySpec<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  readonly description: string
  readonly input: I
  readonly output: O
}

export interface SignalSpec<P extends z.ZodType = z.ZodType> {
  readonly description: string
  readonly payload: P
  readonly recover: string | null
}

export interface ContractShape {
  readonly commands: Readonly<Record<string, CommandSpec>>
  readonly queries: Readonly<Record<string, QuerySpec>>
  readonly signals: Readonly<Record<string, SignalSpec>>
  readonly errors: Readonly<Record<string, string>>
}

export interface Contract<S extends ContractShape = ContractShape> {
  readonly id: string
  readonly description: string
  readonly commands: S['commands']
  readonly queries: S['queries']
  readonly signals: S['signals']
  readonly errors: S['errors']
}

export function defineContract<const S extends ContractShape>(id: string, description: string, shape: S): Contract<S> {
  return { id, description, ...shape }
}

export type CommandInput<C extends Contract, K extends keyof C['commands']> = z.infer<C['commands'][K]['input']>
export type CommandOutput<C extends Contract, K extends keyof C['commands']> = z.infer<C['commands'][K]['output']>
export type QueryInput<C extends Contract, K extends keyof C['queries']> = z.infer<C['queries'][K]['input']>
export type QueryOutput<C extends Contract, K extends keyof C['queries']> = z.infer<C['queries'][K]['output']>
export type SignalPayload<C extends Contract, K extends keyof C['signals']> = z.infer<C['signals'][K]['payload']>
export type ErrorCode<C extends Contract> = keyof C['errors'] & string

export const COMMON_ERRORS = {
  INVALID_INPUT: '入参不合契约',
  UNKNOWN_METHOD: '契约里没有这个命令或查询',
  UNAUTHORIZED: '没有或错误的 Bearer token',
  INTERNAL: '后端内部错误',
} as const

export type CommonErrorCode = keyof typeof COMMON_ERRORS

export class ContractError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message)
    this.name = 'ContractError'
  }
}

export const rpcRequestSchema = z.object({
  contract: z.string().min(1),
  kind: z.enum(['command', 'query']),
  name: z.string().min(1),
  input: z.unknown(),
})

export type RpcRequest = z.infer<typeof rpcRequestSchema>
export type RpcKind = RpcRequest['kind']

export type RpcResponse =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly details?: unknown } }

export type StreamFrame =
  | { readonly kind: 'record'; readonly sessionId: string; readonly record: unknown }
  | { readonly kind: 'signal'; readonly name: string; readonly payload: unknown }
  | { readonly kind: 'ready'; readonly pid: number }

export const RPC_PATH = '/api/rpc'
export const STREAM_PATH = '/api/stream'
