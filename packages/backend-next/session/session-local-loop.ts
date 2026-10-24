import type { RunExecutor } from './session-run.js'

export const localExecutor: RunExecutor = {
  id: 'local',
  uses: ['view', 'models.stream', 'toolkit.run'],
  drive: async (handle) => {
    for (let index = 0; ; index++) {
      if (handle.signal.aborted) return
      const history = await handle.view.history()
      const composed = handle.view.compose(history, handle.toolkit.usage())
      const response = await handle.models.stream({ index, system: composed.system, messages: composed.messages, tools: handle.toolkit.surface(), attribution: composed.attribution })
      await handle.toolkit.runBatch(response.toolCalls, index)
      if (response.finish !== 'tool_calls' && (await handle.settle())) return
    }
  },
}
