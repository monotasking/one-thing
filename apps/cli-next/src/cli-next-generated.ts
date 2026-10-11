import { CORE_CONTRACTS } from '@onething/contract/contract-roster'
import type { Contract } from '@onething/contract/contract-define'
import type { ParsedArgs } from './cli-next-args.js'
import { connect } from './cli-next-connect.js'
import { printJson, usage } from './cli-next-output.js'

export function findContract(id: string): Contract | null {
  return CORE_CONTRACTS.find((c) => c.id === id) ?? null
}

export function describeContracts(): string {
  const lines: string[] = ['用法:onething-next <契约> <命令或查询> [字段=值 ...] [--input <json>] [--store <dir>]', '']
  for (const contract of CORE_CONTRACTS) {
    lines.push(`${contract.id}  ${contract.description}`)
    for (const [name, spec] of Object.entries(contract.commands)) lines.push(`  ${contract.id} ${name}  (命令)${spec.description}`)
    for (const [name, spec] of Object.entries(contract.queries)) lines.push(`  ${contract.id} ${name}  (查询)${spec.description}`)
  }
  lines.push('', '手写的命令:chat、backend start|stop|status。退出码:0 成功,1 契约错误码,2 用法,3 连不上后端。')
  return lines.join('\n')
}

export function inputFromArgs(args: ParsedArgs, fields: readonly string[]): unknown {
  const raw = args.flags.input
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw)
    } catch {
      throw usage('--input 不是合法 JSON')
    }
  }
  const input: Record<string, unknown> = {}
  for (const pair of fields) {
    const eq = pair.indexOf('=')
    if (eq < 0) throw usage(`字段要写成 名字=值:${pair}`)
    const key = pair.slice(0, eq)
    const value = pair.slice(eq + 1)
    try {
      input[key] = JSON.parse(value)
    } catch {
      input[key] = value
    }
  }
  return input
}

export async function runGenerated(args: ParsedArgs): Promise<void> {
  const [contractId, name, ...fields] = args.positional
  const contract = findContract(contractId)
  if (contract === null) throw usage(`没有这个契约:${contractId}\n\n${describeContracts()}`)
  const kind = name in contract.commands ? 'command' : name in contract.queries ? 'query' : null
  if (kind === null) throw usage(`契约 ${contractId} 里没有 ${name}\n\n${describeContracts()}`)
  const { client } = await connect(args.storeRoot)
  const output = await client.transport.rpc(contract.id, kind, name, inputFromArgs(args, fields))
  printJson(output)
}
