import { sessionCwdOf } from '../../data/files-source'
import { useSessionsSource } from '../../data/sessions-source'
import { useStageStore } from '../../stage/store'
import { refId } from '../../workbench/kinds'
import { regionOfRefIn, useWorkbenchStore } from '../../workbench/store'
import { createTerminalTab, TERMINAL_ITEM_ID } from '../terminal-launcher'
import { peekTerminalSession, requestTerminalFocus, terminalSessionOf } from './registry'
import { terminalRef } from './terminal-ref'
import type { BlockRunRequest } from '../blocks/shell/run-port'
import { placeEntryRef } from '../../stage/entries'


const RUN_TERMINALS = new Map<string, string>()

function ledgerKeyOf(request: BlockRunRequest): string {
  if (request.sessionId) return request.sessionId
  if (request.baseDir) return `dir:${request.baseDir}`
  return 'none'
}

function targetDirOf(request: BlockRunRequest): string | undefined {
  if (request.sessionId) {
    const cwd = sessionCwdOf(useSessionsSource.getState().sessions, request.sessionId)
    if (cwd) return cwd
  }
  return request.baseDir ?? undefined
}

function reusableTerminal(key: string): string | undefined {
  const id = RUN_TERMINALS.get(key)
  if (!id) return undefined
  const live = peekTerminalSession(id)
  const state = live?.get().state
  const onTree =
    regionOfRefIn(useWorkbenchStore.getState().regions, refId(terminalRef(id))) !== null
  if (!state || state === 'exited' || state === 'dead' || !onTree) {
    RUN_TERMINALS.delete(key)
    return undefined
  }
  return id
}

async function openRunTerminal(key: string, cwd: string | undefined): Promise<string> {
  const id = await createTerminalTab(cwd)
  RUN_TERMINALS.set(key, id)
  const ref = terminalRef(id)
  requestTerminalFocus(id)
  placeEntryRef(TERMINAL_ITEM_ID, ref)
  return id
}

export async function runScriptInTerminal(request: BlockRunRequest): Promise<void> {
  const key = ledgerKeyOf(request)
  const reuse = reusableTerminal(key)
  const id = reuse ?? (await openRunTerminal(key, targetDirOf(request)))
  if (reuse) useStageStore.getState().summonRef(terminalRef(reuse), 'reveal')
  const script = request.script.endsWith('\n') ? request.script : `${request.script}\n`
  await terminalSessionOf(id).input(script)
}

export function __resetRunTerminalsForTests(): void {
  RUN_TERMINALS.clear()
}
