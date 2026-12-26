import { Suspense, lazy } from 'react'
import { registerContentKind } from '../../workbench/kinds'
import { t } from '../../i18n'
import { configureBlockRunPort } from '../blocks/shell/run-port'
import { closeTerminal, peekTerminalSession, requestTerminalFocus } from '../terminal/registry'
import { terminalTabName } from '../terminal/tab-name'
import { terminalCwdOf } from '../terminal/terminal-memory'
import { TERMINAL_KIND, terminalRef } from '../terminal/terminal-ref'
import type { ContentRef } from '../../workbench/kinds'


const TerminalLeaf = lazy(() =>
  import('../terminal/TerminalLeaf').then((m) => ({ default: m.TerminalLeaf })),
)

export function pickTerminalCwd(
  live: string | undefined,
  remembered: string | undefined,
): string | undefined {
  return live || remembered || undefined
}

function cwdOfTerminal(id: string): string | undefined {
  return pickTerminalCwd(peekTerminalSession(id)?.get()?.cwd, terminalCwdOf(id))
}

async function spawnTerminalAt(cwd: string | undefined): Promise<ContentRef> {
  const { createTerminalTab } = await import('../terminal-launcher')
  const id = await createTerminalTab(cwd)
  requestTerminalFocus(id)
  return terminalRef(id)
}

registerContentKind(
  {
    id: TERMINAL_KIND,
    singleton: true,
    level: 'space',
    title: (ref: ContentRef) => {
      const live = peekTerminalSession(ref.key)?.get()
      return {
        text: terminalTabName(live?.title ?? '', live?.cwd).text || t('item.terminal'),
        ...(live?.cwd ? { tip: { path: live.cwd, dir: true } } : {}),
      }
    },
    icon: () => 'Terminal',
    render: (ref) => (
      <Suspense fallback={null}>
        <TerminalLeaf id={ref.key} />
      </Suspense>
    ),
    focusInto: 'terminal',
    fullable: true,
    spawn: async (ref) => spawnTerminalAt(cwdOfTerminal(ref.key)),
    snapshot: (ref) => {
      const cwd = cwdOfTerminal(ref.key)
      return cwd ? { cwd } : {}
    },
    restore: async (snapshot) => {
      const shot = snapshot as { cwd?: unknown } | null
      return spawnTerminalAt(typeof shot?.cwd === 'string' ? shot.cwd : undefined)
    },
    dispose: (ref) => closeTerminal(ref.key),
  },
  import.meta.hot,
)

configureBlockRunPort({
  run: (request) => import('../terminal/run-script').then((m) => m.runScriptInTerminal(request)),
})

import.meta.hot?.dispose(() => configureBlockRunPort(undefined))
