import { ContractError } from '@onething/contract/contract-define'
import { TransportError } from '@onething/client-next/client-next'
import { parseArgs } from './cli-next-args.js'
import { runBackend } from './cli-next-backend.js'
import { runChat } from './cli-next-chat.js'
import { describeContracts, runGenerated } from './cli-next-generated.js'
import { runLogin } from './cli-next-login.js'
import { CliExit, EXIT_CONTRACT_ERROR, EXIT_NO_BACKEND, EXIT_OK, EXIT_USAGE, printJson, printLine } from './cli-next-output.js'

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv)
  const [head] = args.positional
  if (head === undefined || head === 'help' || args.flags.help === true) {
    printLine(describeContracts())
    return head === undefined ? EXIT_USAGE : EXIT_OK
  }
  if (head === 'backend') { await runBackend(args); return EXIT_OK }
  if (head === 'chat') return runChat(args)
  if (head === 'login') return runLogin(args)
  if (args.positional.length < 2) {
    printLine(describeContracts())
    return EXIT_USAGE
  }
  await runGenerated(args)
  return EXIT_OK
}

main(process.argv.slice(2)).then(
  (code) => { process.exit(code) },
  (err: unknown) => {
    if (err instanceof CliExit) {
      if (typeof err.payload === 'string') printLine(err.payload)
      else printJson(err.payload)
      process.exit(err.code)
    }
    if (err instanceof ContractError) {
      printJson({ error: { code: err.code, message: err.message, ...(err.details === undefined ? {} : { details: err.details }) } })
      process.exit(EXIT_CONTRACT_ERROR)
    }
    if (err instanceof TransportError) {
      printJson({ error: { code: 'NO_BACKEND', message: err.message } })
      process.exit(EXIT_NO_BACKEND)
    }
    printJson({ error: { code: 'INTERNAL', message: err instanceof Error ? err.message : String(err) } })
    process.exit(EXIT_CONTRACT_ERROR)
  },
)
