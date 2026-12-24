import type { ToolPresenter } from '../presenter'
import { baseToolRow, partialArgString, truncate } from '../row'
import { argString, detailNumber, toolOutputText } from '../result'

export const bashPresenter: ToolPresenter = {
  match: (call) => (call.toolName || call.toolId) === 'bash',
  drawer: () => 'output',

  row: (call) => {
    const command = argString(call, 'command', 'CommandLine')
    const flat = command?.replace(/\s*\n\s*/g, ' ').trim()
    const [head, ...rest] = flat ? flat.split(/\s+/) : []
    const desc = oneLine(argString(call, 'desc'))
    const exit = detailNumber(call, 'exitCode')
    return baseToolRow(call, {
      icon: 'Terminal',
      workingLabel: { key: 'chat.tool.working.command' },
      workingCountLabel: { key: 'chat.tool.count.command' },
      workingSummaryLabel: { one: 'chat.tool.summary.command.one', many: 'chat.tool.summary.command.many' },
      ...(head && command ? { name: head, headLabel: head, title: flat, command: command.trim() } : {}),
      ...(desc ? { desc } : {}),
      ...(rest.length > 0 ? { summary: truncate(rest.join(' '), 72) } : {}),
      ...(exit !== undefined && exit !== 0
        ? { outcome: { key: 'chat.tool.exitCode', vars: { code: exit } } as const }
        : {}),
    })
  },

  partial: (call) => {
    const command = partialArgString(call, 'command', 'CommandLine')
    const flat = command?.replace(/\s*\n\s*/g, ' ')
    const desc = oneLine(partialArgString(call, 'desc'))
    if (!command || !flat) return desc ? { icon: 'Terminal', desc, summary: truncate(desc, 72) } : {}
    const [head, ...rest] = flat.trimStart().split(/\s+/)
    return {
      icon: 'Terminal',
      ...(desc ? { desc } : {}),
      ...(head ? { name: head, headLabel: head, title: flat, command: command.trimStart() } : {}),
      ...(rest.length > 0 ? { summary: truncate(rest.join(' '), 72) } : {}),
    }
  },

  detail: (call) => {
    const output = toolOutputText(call)
    if (output === undefined) return []
    const command = argString(call, 'command', 'CommandLine') ?? ''
    const cwd = argString(call, 'cwd', 'workdir')
    const exit = detailNumber(call, 'exitCode')
    return [{
      kind: 'terminal',
      command,
      ...(cwd ? { cwd } : {}),
      output,
      ...(exit !== undefined
        ? { status: { text: exit === 0 ? 'Success' : `Exit ${exit}`, tone: exit === 0 ? 'ok' : 'bad' } }
        : {}),
    }]
  },
}

function oneLine(text: string | undefined): string | undefined {
  return text?.replace(/\s+/g, ' ').trim()
}
