import { TOOLKIT_RUNNER_TEXT_FILE } from './toolkit-runner.js'
import { bashTool } from './tools/toolkit-tool-bash.js'
import { editTool } from './tools/toolkit-tool-edit.js'
import { readTool } from './tools/toolkit-tool-read.js'
import { exitTool } from './tools/toolkit-tool-exit.js'
import { stopTool } from './tools/toolkit-tool-stop.js'
import { writeTool } from './tools/toolkit-tool-write.js'

export { TOOLKIT_RUNNER_TEXT_FILE, Toolkit } from './toolkit-runner.js'
export { TOOL_RESULT_INLINE_LIMIT_BYTES, clipToFile } from './toolkit-clip.js'
export { deliverableFile } from './toolkit-deliver.js'
export { OUTPUT_HANDLE_KIND, ToolOutputs, outputHandleSource } from './toolkit-outputs.js'
export type { ToolCallInput, ToolRunContext, ToolkitRecorder, ToolRunOutcome, ToolkitOptions } from './toolkit-runner.js'
export { READS_ANYTHING, TOUCHES_EVERYTHING, TOUCHES_NOTHING, WRITES_ANYTHING } from './toolkit-touches.js'
export type { ToolTouches } from './toolkit-touches.js'
export { ToolDeniedError } from './toolkit-gate.js'
export type { AlwaysOption, ToolQuestion, ToolSystem } from './toolkit-gate.js'
export type { OpenedFile, OpenedFileFacts } from './toolkit-opened-file.js'
export type { ToolSelection, ToolSet } from './toolkit-set.js'
export { TOOL_OUTPUT_SIGNAL } from './toolkit-live-output.js'
export { CALL_LOG_FLUSH_MS } from './toolkit-call-output.js'
export type { ToolOutputSignal } from './toolkit-live-output.js'
export { Tool, ToolArgsError, clipped, TOOL_WAIT_DEFAULT_SECONDS } from './toolkit-tool.js'
export type { ToolContext, ToolEnding } from './toolkit-tool.js'
export { FileTool, insideWorkdir } from './toolkit-file-tool.js'
export { ReadTool, readTool, READ_DEFAULT_LIMIT_LINES, READ_OUTPUT_LIMIT_BYTES } from './tools/toolkit-tool-read.js'
export { WriteTool, writeTool } from './tools/toolkit-tool-write.js'
export { BashTool, bashTool, BASH_MAX_WAIT_SECONDS } from './tools/toolkit-tool-bash.js'
export { ShellCommands } from './toolkit-shell-commands.js'
export type { AnsweringCommand, ProgramCommand, RegisteredCommand, ShellCommandAnswer, ShellCommandContext, ShellCommandRequest, ShellCommandResult } from './toolkit-shell-commands.js'
export { BASH_TOOL_ID } from './tools/toolkit-tool-bash.js'
export { currentToolCall, outsideToolCall } from './toolkit-call-scope.js'
export const CORE_TOOLS = [readTool, writeTool, editTool, bashTool, stopTool] as const
export const THREAD_TOOLS = [exitTool] as const
export const TOOLKIT_TEXT_FILES: readonly string[] = [
  TOOLKIT_RUNNER_TEXT_FILE,
  ...[...CORE_TOOLS, ...THREAD_TOOLS].flatMap((tool) => (tool.textFile === null ? [] : [tool.textFile])),
]
