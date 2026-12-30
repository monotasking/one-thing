import { resolveIcon } from '../components/icons'
import { announce } from '../ui/a11y/live-region'
import { copyText } from '../services/clipboard'
import { notify } from '../services/notify'
import { homePathFailureText, isHomeRelativePath, resolveHomePath } from '../data/files-source'
import { revealPath } from '../data/reveal-path'
import { openLocalPath } from '../platform/host'
import { t } from '../i18n'
import { notifyDirOpenFailed, openDirectoryPanel } from './dir-open'
import { isHtmlFile } from './link-open'
import { openFileAt } from './viewer/open-target'
import type { FileLocation } from './viewer/open-target'
import type { LucideIcon } from 'lucide-react'
import type { MessageKey } from '../i18n'


export interface LocalFileAction {
  id: 'open' | 'browser' | 'reveal' | 'copy'
  labelKey: MessageKey
  icon: LucideIcon
  iconTone?: 'accent'
  feedback?: { done: MessageKey; failed: MessageKey }
  desktopOnly?: true
  run(): Promise<boolean>
}

const OPEN_ICON = resolveIcon('FileText')
const BROWSER_ICON = resolveIcon('Globe')
const REVEAL_ICON = resolveIcon('FolderOpen')
const COPY_ICON = resolveIcon('Copy')

async function absoluteOf(path: string): Promise<string | null> {
  if (!isHomeRelativePath(path)) return path
  try {
    return await resolveHomePath(path)
  } catch (error) {
    void notify({
      level: 'warn',
      source: 'chat.fileLink',
      title: t('chat.fileLink.openFailed'),
      detail: homePathFailureText(error),
    })
    return null
  }
}

async function openInBrowser(path: string): Promise<boolean> {
  const abs = await absoluteOf(path)
  if (!abs) return true
  const outcome = await openLocalPath(abs)
  if (outcome.ok || outcome.reason === 'unsupported') return true
  void notify({
    level: 'warn',
    source: 'chat.fileLink',
    title: t('chat.fileLink.openInBrowserFailed'),
    detail: outcome.error,
  })
  return true
}

async function revealInManager(path: string): Promise<boolean> {
  const abs = await absoluteOf(path)
  if (!abs) return true
  try {
    const error = await revealPath(abs)
    if (error) void notify({ level: 'warn', source: 'chat.fileLink', title: error })
  } catch (error) {
    void notify({
      level: 'warn',
      source: 'chat.fileLink',
      title: t('chat.fileLink.openFailed'),
      detail: error instanceof Error ? error.message : undefined,
    })
  }
  return true
}

async function copyPath(path: string): Promise<boolean> {
  const ok = await copyText(path)
  announce(t(ok ? 'common.copied' : 'common.copyFailed'))
  return ok
}

export function openLocalTarget(path: string, loc?: FileLocation): void {
  if (!path.endsWith('/')) {
    if (loc) openFileAt(path, loc)
    else openFileAt(path)
    return
  }
  void openDirectoryPanel(path).then((opened) => {
    if (!opened) notifyDirOpenFailed(path)
  })
}

export function localFileActions(path: string, loc?: FileLocation): readonly LocalFileAction[] {
  const isDirectory = path.endsWith('/')
  const actions: LocalFileAction[] = [
    {
      id: 'open',
      labelKey: isDirectory ? 'chat.fileLink.openDir' : 'chat.fileLink.open',
      icon: isDirectory ? REVEAL_ICON : OPEN_ICON,
      run: async () => {
        openLocalTarget(path, loc)
        return true
      },
    },
  ]
  if (isHtmlFile(path)) {
    actions.push({
      id: 'browser',
      labelKey: 'chat.fileLink.openInBrowser',
      icon: BROWSER_ICON,
      desktopOnly: true,
      run: () => openInBrowser(path),
    })
  }
  actions.push(
    {
      id: 'reveal',
      labelKey: 'chat.fileLink.reveal',
      icon: REVEAL_ICON,
      desktopOnly: true,
      run: () => revealInManager(path),
    },
    {
      id: 'copy',
      labelKey: 'chat.fileLink.copyPath',
      icon: COPY_ICON,
      iconTone: 'accent',
      feedback: { done: 'common.copied', failed: 'common.copyFailed' },
      run: () => copyPath(path),
    },
  )
  return actions
}
