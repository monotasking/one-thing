import { formatBytes } from '../../format/quantity'
import type { ProjectedToolCall, ToolRowModel } from '../model/segments'
import { parsePartialJson, partialString, type PartialJson } from './partial-json'
import { toolLocations, toolPhase, toolResultReference, toolTerminalId } from './result'

export function baseToolRow(
  call: ProjectedToolCall,
  patch: Partial<ToolRowModel> = {},
): ToolRowModel {
  return {
    callId: call.id,
    icon: 'Wrench',
    name: call.toolName || call.toolId,
    workingLabel: {
      key: 'chat.tool.working.generic',
      vars: { tool: call.toolName || call.toolId },
    },
    workingCountLabel: {
      key: 'chat.tool.count.generic',
      vars: { tool: call.toolName || call.toolId },
    },
    workingSummaryLabel: {
      one: 'chat.tool.summary.generic.one',
      many: 'chat.tool.summary.generic.many',
      vars: { tool: call.toolName || call.toolId },
    },
    status: call.status,
    ...(call.durationMs !== undefined ? { durationMs: call.durationMs } : {}),
    ...(deferredOutcome(call) ?? {}),
    ...(failureOutcome(call) ?? {}),
    ...factsOf(call),
    ...patch,
  }
}

function factsOf(call: ProjectedToolCall): Pick<ToolRowModel, 'phase' | 'locations' | 'terminalId'> {
  const phase = toolPhase(call)
  const locations = toolLocations(call)
  const terminalId = toolTerminalId(call)
  return {
    ...(phase ? { phase } : {}),
    ...(locations ? { locations } : {}),
    ...(terminalId ? { terminalId } : {}),
  }
}

function deferredOutcome(call: ProjectedToolCall): Pick<ToolRowModel, 'outcome'> | undefined {
  const ref = toolResultReference(call)
  return ref ? { outcome: { key: 'chat.tool.resultDeferred', vars: { size: formatBytes(ref.bytes) } } } : undefined
}

function failureOutcome(call: ProjectedToolCall): Pick<ToolRowModel, 'outcome'> | undefined {
  const reason = call.error ?? call.rejectionReason
  if (!reason) return undefined
  const lines = reason.split('\n').map((piece) => piece.trim()).filter(Boolean)
  if (lines.length === 0) return undefined
  let line = lines[0]
  if (/[:：]$/.test(line)) {
    const detail = lines[1]?.replace(/^[-*•]\s*/, '')
    line = detail ? `${line} ${detail}` : line.replace(/[:：]$/, '')
  }
  return { outcome: { text: truncate(line, 72) } }
}

export function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

export function partialToolArgs(call: ProjectedToolCall): PartialJson {
  return parsePartialJson((call as { streamingArgs?: string }).streamingArgs ?? '')
}

export function partialArgString(call: ProjectedToolCall, ...keys: string[]): string | undefined {
  return partialString(partialToolArgs(call), ...keys)
}
