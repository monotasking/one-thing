import type { ProviderToolCall } from '@onething/backend-next/provider'
import { footprintsConflict } from '@onething/backend-next/toolkit'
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
  const footprints = calls.map((call) => handle.toolkit.footprint(call.name, call.args))
  const finished: Promise<unknown>[] = []
  calls.forEach((call, index) => {
    const blockers = finished.filter((_, earlier) => footprintsConflict(footprints[earlier], footprints[index]))
    finished.push(Promise.all(blockers).then(() => (handle.signal.aborted ? undefined : handle.toolkit.run({ id: call.id, toolId: call.name, args: call.args, requestIndex }))))
  })
  await Promise.all(finished)
}
