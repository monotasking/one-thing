export const TOOL_OUTPUT_SIGNAL = 'tool.output'

export interface ToolOutputSignal {
  readonly sessionId: string
  readonly runId: string
  readonly toolCallId: string
  readonly seq: number
  readonly text: string
}
