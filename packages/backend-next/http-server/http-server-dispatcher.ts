import { COMMON_ERRORS, ContractError, type CommonErrorCode, type Contract, type RpcRequest, type RpcResponse } from '@onething/contract/contract-define'
import type { CallContext, ContractHandler } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'

interface Implemented {
  readonly contract: Contract
  readonly handlers: Readonly<Record<string, ContractHandler>>
}

export class Dispatcher {
  private readonly contracts = new Map<string, Implemented>()

  constructor(private readonly log: Logger) {}

  implement(contract: Contract, handlers: Readonly<Record<string, ContractHandler>>): () => void {
    if (this.contracts.has(contract.id)) throw new Error(`契约 id 重复:${contract.id}`)
    const expected = [...Object.keys(contract.commands), ...Object.keys(contract.queries)]
    const missing = expected.filter((name) => !(name in handlers))
    if (missing.length > 0) throw new Error(`契约 ${contract.id} 的这些命令或查询没有实现:${missing.join(', ')}`)
    this.contracts.set(contract.id, { contract, handlers })
    return () => { this.contracts.delete(contract.id) }
  }

  list(): readonly Contract[] {
    return [...this.contracts.values()].map((c) => c.contract)
  }

  async dispatch(request: RpcRequest, ctx: CallContext): Promise<RpcResponse> {
    const implemented = this.contracts.get(request.contract)
    const spec = implemented
      ? (request.kind === 'command' ? implemented.contract.commands[request.name] : implemented.contract.queries[request.name])
      : undefined
    if (!implemented || !spec) return rpcFailure('UNKNOWN_METHOD', `${request.contract}.${request.name}(${request.kind})`)
    const parsed = spec.input.safeParse(request.input)
    if (!parsed.success) return rpcFailure('INVALID_INPUT', `${request.contract}.${request.name} 的入参不合契约`, parsed.error.issues)
    try {
      const output = await implemented.handlers[request.name](parsed.data, ctx)
      return { ok: true, output }
    } catch (err) {
      if (err instanceof ContractError) return { ok: false, error: { code: err.code, message: err.message, ...(err.details === undefined ? {} : { details: err.details }) } }
      this.log.error('rpc handler failed', { contract: request.contract, name: request.name, err })
      return rpcFailure('INTERNAL', err instanceof Error ? err.message : String(err))
    }
  }
}

export function rpcFailure(code: CommonErrorCode, detail = '', details?: unknown): RpcResponse {
  const message = detail === '' ? COMMON_ERRORS[code] : `${COMMON_ERRORS[code]}:${detail}`
  return { ok: false, error: { code, message, ...(details === undefined ? {} : { details }) } }
}
