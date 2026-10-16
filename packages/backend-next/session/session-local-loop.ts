import type { ProviderToolCall } from '@onething/backend-next/provider'
import type { RunExecutor, RunHandle } from './session-run.js'

export const LOCAL_LOOP_REQUEST_LIMIT = 50

export const localExecutor: RunExecutor = {
  id: 'local',
  uses: ['view', 'models.stream', 'toolkit.run'],
  drive: async (handle) => {
    for (let index = 0; index < LOCAL_LOOP_REQUEST_LIMIT; index++) {
      if (handle.signal.aborted) return
      const history = await handle.view.history()
      const composed = await handle.view.compose(history)
      const response = await handle.models.stream({ index, system: composed.system, messages: composed.messages, tools: handle.toolkit.surface() })
      await runToolCalls(handle, response.toolCalls, index)
      const steered = handle.steering.drain() > 0
      if (response.finish !== 'tool_calls' && !steered) return
    }
  },
}

async function runToolCalls(handle: RunHandle, calls: readonly ProviderToolCall[], requestIndex: number): Promise<void> {
  for (let next = 0; next < calls.length && !handle.signal.aborted; ) {
    const batch = nextBatch(handle, calls, next)
    await Promise.all(batch.map((call) => handle.toolkit.run({ id: call.id, toolId: call.name, args: call.args, requestIndex })))
    next += batch.length
  }
}

function nextBatch(handle: RunHandle, calls: readonly ProviderToolCall[], from: number): readonly ProviderToolCall[] {
  if (!handle.toolkit.readOnly(calls[from].name)) return [calls[from]]
  let end = from + 1
  while (end < calls.length && handle.toolkit.readOnly(calls[end].name)) end++
  return calls.slice(from, end)
}
