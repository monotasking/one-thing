import type { Contract, CommandInput, CommandOutput, QueryInput, QueryOutput } from '@onething/contract/contract-define'
import type { Transport } from './client-next-transport.js'

export type ContractClient<C extends Contract> = {
  readonly commands: { [K in keyof C['commands'] & string]: (input: CommandInput<C, K>) => Promise<CommandOutput<C, K>> }
  readonly queries: { [K in keyof C['queries'] & string]: (input: QueryInput<C, K>) => Promise<QueryOutput<C, K>> }
}

export class Client {
  constructor(readonly transport: Transport) {}

  of<C extends Contract>(contract: C): ContractClient<C> {
    const commands: Record<string, (input: unknown) => Promise<unknown>> = {}
    for (const name of Object.keys(contract.commands)) commands[name] = (input) => this.transport.rpc(contract.id, 'command', name, input)
    const queries: Record<string, (input: unknown) => Promise<unknown>> = {}
    for (const name of Object.keys(contract.queries)) queries[name] = (input) => this.transport.rpc(contract.id, 'query', name, input)
    return { commands, queries } as unknown as ContractClient<C>
  }
}
