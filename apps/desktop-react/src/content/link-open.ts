import { openExternal } from '../platform/open-external'
import { dirPathOfCode, filePathOfCode, joinPosix } from '../references/kinds/path-ref'
import { resolveIcon } from '../components/icons'
import { DIRECTORY_GLYPH, LINK_MAIL_GLYPH, LINK_UNKNOWN_GLYPH, LINK_WEB_GLYPH, extensionOf, glyphOf } from '../data/file-icons'
import type { FileGlyph } from '../data/file-icons'
import { copyText } from '../services/clipboard'
import { announce } from '../ui/a11y/live-region'
import { t } from '../i18n'
import type { LucideIcon } from 'lucide-react'
import type { MessageKey } from '../i18n'


export interface LinkAction {
  id: 'embedded' | 'default' | 'copy'
  labelKey: MessageKey
  icon: LucideIcon
  iconTone?: 'accent'
  feedback?: { done: MessageKey; failed: MessageKey }
  open(): Promise<boolean>
}

const EMBEDDED_ICON = resolveIcon('Globe')
const EXTERNAL_ICON = resolveIcon('ArrowUpRight')
const COPY_ICON = resolveIcon('Copy')

export interface LocalFileTarget {
  path: string
  line?: number
  endLine?: number
  col?: number
}

const FRAGMENT_LINE = /#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C\d+)?)?$/i
const SUFFIX_LINE = /:(\d+)(?:-(\d+)|:(\d+))?$/
const URL_WITH_AUTHORITY = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//

function positive(value: string | undefined): number | undefined {
  const n = value === undefined ? NaN : Number(value)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

function splitLocation(raw: string): { rest: string; line?: number; endLine?: number; col?: number } {
  const fragment = FRAGMENT_LINE.exec(raw)
  if (fragment) {
    return { rest: raw.slice(0, fragment.index), line: positive(fragment[1]), col: positive(fragment[2]), endLine: positive(fragment[3]) }
  }
  if (URL_WITH_AUTHORITY.test(raw)) return { rest: raw }
  const suffix = SUFFIX_LINE.exec(raw)
  if (!suffix) return { rest: raw }
  const rest = raw.slice(0, suffix.index)
  if (!rest || /^[a-zA-Z]$/.test(rest)) return { rest: raw }
  return { rest, line: positive(suffix[1]), endLine: positive(suffix[2]), col: positive(suffix[3]) }
}

export function localFileTargetOf(href: string, baseDir?: string | null): LocalFileTarget | null {
  const { rest, line, endLine, col } = splitLocation(href.trim())
  const path = localFileOf(rest, baseDir)
  if (!path) return null
  return {
    path,
    ...(line ? { line } : {}),
    ...(line && endLine && endLine > line ? { endLine } : {}),
    ...(line && col ? { col } : {}),
  }
}

export function localTargetOfCode(text: string, baseDir?: string | null): LocalFileTarget | null {
  return filePathOfCode(text, baseDir) ?? dirPathOfCode(text, baseDir)
}

export function fileLineLabel(target: LocalFileTarget): string {
  if (!target.line) return ''
  return target.endLine ? `:${target.line}-${target.endLine}` : `:${target.line}`
}

export function localFileOf(href: string, baseDir?: string | null): string | null {
  const raw = href.trim()
  if (!raw) return null
  const decode = (value: string): string => {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }
  if (/^file:\/\//i.test(raw)) {
    try {
      const url = new URL(raw)
      if (url.protocol !== 'file:') return null
      let path = decodeURIComponent(url.pathname)
      if (/^\/[a-zA-Z]:[\\/]/.test(path)) path = path.slice(1)
      return path || null
    } catch {
      return null
    }
  }
  if (raw.startsWith('~/')) return decode(raw)
  if (raw.startsWith('/') && !raw.startsWith('//')) return decode(raw)
  if (/^[a-zA-Z]:[\\/]/.test(raw)) return decode(raw)

  if (!baseDir) return null
  const rel = relativeHrefOf(raw, decode)
  if (!rel) return null
  const joined = joinPosix(baseDir, rel)
  return rel.endsWith('/') ? `${joined.replace(/\/+$/, '')}/` : joined
}

function relativeHrefOf(raw: string, decode: (value: string) => string): string | null {
  if (raw.startsWith('#') || raw.startsWith('//')) return null
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return null
  const cut = raw.split(/[?#]/)[0] ?? ''
  if (!cut) return null
  const rel = decode(cut)
  if (rel.startsWith('/') || rel.startsWith('~/')) return null
  if (!rel.includes('/') && !/\.[A-Za-z0-9]{1,10}$/.test(rel)) return null
  return rel
}

export function linkGlyphOf(href: string, baseDir?: string | null): FileGlyph {
  const path = localFileOf(href, baseDir)
  if (path) {
    const clean = path.split(/[?#]/)[0] ?? path
    if (clean.endsWith('/')) return DIRECTORY_GLYPH
    const name = clean.slice(clean.lastIndexOf('/') + 1) || clean
    return glyphOf(name, 'file')
  }
  if (isWebHref(href)) return LINK_WEB_GLYPH
  if (/^mailto:/i.test(href)) return LINK_MAIL_GLYPH
  return LINK_UNKNOWN_GLYPH
}

export function isWebHref(href: string): boolean {
  return /^https?:\/\//i.test(href)
}

export function isOpenableHref(href: string): boolean {
  return isWebHref(href) || /^mailto:/i.test(href)
}

export function isHtmlFile(path: string): boolean {
  const clean = path.split(/[?#]/)[0] ?? path
  const ext = extensionOf(clean)
  return ext === 'html' || ext === 'htm'
}

export async function copyLink(href: string): Promise<boolean> {
  const ok = await copyText(href)
  announce(t(ok ? 'common.copied' : 'common.copyFailed'))
  return ok
}

export async function openInEmbeddedBrowser(href: string): Promise<boolean> {
  const { openBrowser } = await import('./browser-launcher')
  return openBrowser(href)
}

export async function openInDefaultBrowser(href: string): Promise<boolean> {
  try {
    await openExternal(href)
    return true
  } catch {
    return false
  }
}

export function linkActions(href: string): readonly LinkAction[] {
  const actions: LinkAction[] = []
  if (isWebHref(href)) {
    actions.push({
      id: 'embedded',
      labelKey: 'chat.ref.openInEmbeddedBrowser',
      icon: EMBEDDED_ICON,
      open: () => openInEmbeddedBrowser(href),
    })
  }
  if (isOpenableHref(href)) {
    actions.push({
      id: 'default',
      labelKey: 'chat.ref.openInDefaultBrowser',
      icon: EXTERNAL_ICON,
      open: () => openInDefaultBrowser(href),
    })
  }
  actions.push({
    id: 'copy',
    labelKey: 'chat.ref.copyLink',
    icon: COPY_ICON,
    iconTone: 'accent',
    feedback: { done: 'common.copied', failed: 'common.copyFailed' },
    open: () => copyLink(href),
  })
  return actions
}

export async function openLink(href: string): Promise<boolean> {
  if (isWebHref(href) && (await openInEmbeddedBrowser(href))) return true
  return openInDefaultBrowser(href)
}
