import { Hono, type Context } from 'hono'
import { COMMON_ERRORS, ContractError, callPath, type Contract } from '@onething/contract/contract-define'
import type { CallContext, ContractHandler } from '@onething/backend-next/extension'

export class ContractRoutes {
  readonly app = new Hono()
  private readonly contracts = new Map<string, Contract>()

  implement(contract: Contract, handlers: Readonly<Record<string, ContractHandler>>): () => void {
    if (this.contracts.has(contract.id)) throw new Error(`契约 id 重复:${contract.id}`)
    const twice = Object.keys(contract.commands).filter((name) => name in contract.queries)
    if (twice.length > 0) throw new Error(`契约 ${contract.id} 里命令与查询重名,路径会撞:${twice.join(', ')}`)
    const specs = { ...contract.commands, ...contract.queries }
    const missing = Object.keys(specs).filter((name) => !(name in handlers))
    if (missing.length > 0) throw new Error(`契约 ${contract.id} 的这些命令或查询没有实现:${missing.join(', ')}`)
    const ctx: CallContext = { callerId: 'http' }
    for (const [name, spec] of Object.entries(specs)) {
      this.app.post(callPath(contract.id, name), async (c) => {
        const parsed = spec.input.safeParse(await readJson(c))
        if (!parsed.success) throw new ContractError('INVALID_INPUT', `${COMMON_ERRORS.INVALID_INPUT}:${contract.id}.${name}`, parsed.error.issues)
        return Response.json(await handlers[name](parsed.data, ctx))
      })
    }
    this.contracts.set(contract.id, contract)
    return () => { this.contracts.delete(contract.id) }
  }

  list(): readonly Contract[] {
    return [...this.contracts.values()]
  }
}

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw new ContractError('INVALID_INPUT', `${COMMON_ERRORS.INVALID_INPUT}:请求体不是 JSON`)
  }
}
