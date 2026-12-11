import { useEffect } from 'react'
import { MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { t } from '../i18n'
import { useQuery } from '../data/kernel'
import { terminalListQuery } from '../data/terminal-source'
import { acpAgentsQuery } from '../data/acp-agents-source'
import { sessionDirOf } from './dir-open'
import { findItem } from '../stage/items'
import { registerStageLauncher } from '../stage/launchers'
import { nextFloatId } from '../stage/placement'
import { useStageStore } from '../stage/store'
import { CENTER_REGION, edgeRegion, floatRegion } from '../workbench/regions'
import { refId } from '../workbench/kinds'
import { findLeaf, firstRefOfKindIn } from '../workbench/tree'
import { regionOfLeafIn, regionOfRefIn, useWorkbenchStore } from '../workbench/store'
import { createTerminal, requestTerminalFocus } from './terminal/registry'
import { TERMINAL_KIND, terminalRef } from './terminal/terminal-ref'
import { requestDirectory } from './files/open-dir-hub'
import { agentNameOf, splitTerminalsByOwner } from './terminal/terminal-owner'
import type { TerminalInfo } from '@shared/ipc/terminal'
import type { PlacementMemory } from '../stage/types'
import type { ContentRef } from '../workbench/kinds'
import type { RegionId } from '../workbench/regions'


export const TERMINAL_ITEM_ID = 'terminal'

export function terminalLauncherRegion(ref: ContentRef): RegionId {
  const stage = useStageStore.getState()
  const memory: PlacementMemory | undefined = stage.memory[TERMINAL_ITEM_ID]
  const wanted = memory ?? findItem(TERMINAL_ITEM_ID)?.defaultPlacement
  if (wanted?.kind === 'edge') return edgeRegion(wanted.side)
  if (wanted?.kind === 'float') {
    const already = regionOfRefIn(useWorkbenchStore.getState().regions, refId(ref))
    if (already?.startsWith('float:')) return already
    const winId = nextFloatId()
    useStageStore.getState().ensureFloatRect(winId)
    return floatRegion(winId)
  }
  return CENTER_REGION
}

export function visibleTerminalRef(): ContentRef | null {
  const workbench = useWorkbenchStore.getState()
  const focusRegion = workbench.focusLeafId
    ? regionOfLeafIn(workbench.regions, workbench.focusLeafId)
    : null
  const tree = focusRegion ? workbench.regions[focusRegion] : undefined
  const leaf = tree && workbench.focusLeafId ? findLeaf(tree, workbench.focusLeafId) : null
  const active = leaf?.tabs[leaf.active]
  if (active && active.kind === TERMINAL_KIND) return active
  return firstRefOfKindIn(workbench.regions, TERMINAL_KIND)
}

export async function createTerminalTab(cwd?: string): Promise<string> {
  const at = cwd ?? sessionDirOf() ?? undefined
  const [id] = await Promise.all([
    createTerminal(at ? { cwd: at } : {}),
    import('./terminal/TerminalLeaf'),
  ])
  return id
}

export async function openTerminal(cwd?: string, region?: RegionId): Promise<void> {
  const id = await createTerminalTab(cwd)
  const ref = terminalRef(id)
  requestTerminalFocus(id)
  useStageStore.getState().placeRef(ref, region ?? terminalLauncherRegion(ref))
}

export function revealTerminal(id: string): void {
  const ref = terminalRef(id)
  if (useStageStore.getState().summonRef(ref) === null) {
    requestTerminalFocus(id)
    useStageStore.getState().placeRef(ref, terminalLauncherRegion(ref))
  }
}

function TerminalLauncherMenuRows({ onDone }: { onDone: () => void }) {
  const list = useQuery(terminalListQuery)
  useEffect(() => {
    terminalListQuery.invalidate()
    void terminalListQuery.ensure()
  }, [])
  const alive = (list.data ?? []).filter((row) => !row.exited)
  const { mine, agents } = splitTerminalsByOwner(alive)
  const roster = useQuery(acpAgentsQuery)
  const wantsRoster = agents.length > 0
  useEffect(() => {
    if (wantsRoster) void acpAgentsQuery.ensure()
  }, [wantsRoster])
  const row = (info: TerminalInfo, label: string) => (
    <MenuItem
      key={info.id}
      onClick={() => {
        revealTerminal(info.id)
        onDone()
      }}
    >
      <span data-terminal-row={info.id} data-terminal-owner={info.owner?.kind ?? 'user'}>
        {label}
      </span>
    </MenuItem>
  )
  return (
    <>
      {mine.length > 0 && (
        <>
          <MenuSection>{t('terminal.aliveSection')}</MenuSection>
          {mine.map((info) => row(info, info.title || info.cwd))}
          <MenuSeparator />
        </>
      )}
      {agents.length > 0 && (
        <>
          <MenuSection>{t('terminal.agentSection')}</MenuSection>
          {agents.map((info) =>
            row(
              info,
              t('terminal.openedBy', {
                agent: agentNameOf(info.owner?.agentId, roster.data) || t('terminal.agentSection'),
                title: info.title || info.cwd,
              }),
            ),
          )}
          <MenuSeparator />
        </>
      )}
      <MenuItem
        onClick={() => {
          void openTerminal()
          onDone()
        }}
      >
        {t('terminal.new')}
      </MenuItem>
      <MenuItem
        onClick={() => {
          onDone()
          void requestDirectory((dir: string) => void openTerminal(dir))
        }}
      >
        {t('terminal.newInDir')}
      </MenuItem>
    </>
  )
}

registerStageLauncher(
  TERMINAL_ITEM_ID,
  {
    open: () => void openTerminal(),
    openIn: (region) => void openTerminal(undefined, region),
    dragRef: visibleTerminalRef,
    residentKind: TERMINAL_KIND,
    shelf: 'bottom',
    MenuRows: TerminalLauncherMenuRows,
  },
  import.meta.hot,
)
