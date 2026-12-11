import { useEffect, useState } from 'react'
import { filesBackend } from './files-source'
import type { FilesBackend } from './files-backend'


export interface ObsidianEmbedState {
  readonly status: 'loading' | 'ready' | 'missing' | 'unavailable'
  readonly path?: string
}

export type ObsidianEmbedPort = Pick<FilesBackend, 'stat' | 'readText'>

let port: ObsidianEmbedPort | undefined

export function configureObsidianEmbedPort(next: ObsidianEmbedPort | undefined): void {
  port = next
}

function portNow(): ObsidianEmbedPort {
  return port ?? filesBackend()
}

const APP_CONFIG_MAX_BYTES = 64 * 1024

const vaultRoots = new Map<string, Promise<string | null>>()
const attachmentFolders = new Map<string, Promise<string | undefined>>()
const resolutions = new Map<string, Promise<string | undefined>>()
const settled = new Map<string, string | undefined>()

function join(base: string, name: string): string {
  const left = base.replace(/\/+$/, '')
  if (!left) return `/${name.replace(/^\/+/, '')}`
  return `${left}/${name.replace(/^\/+/, '')}`
}

function dirOf(baseDir: string): string {
  const trimmed = baseDir.trim().replace(/\/+$/, '')
  return trimmed || '/'
}

function cleanTarget(target: string): string {
  const head = target.split('#')[0]?.trim() ?? ''
  if (!head) return ''
  try {
    return decodeURIComponent(head)
  } catch {
    return head
  }
}

async function isFile(p: ObsidianEmbedPort, path: string): Promise<boolean> {
  try {
    const facts = await p.stat(path)
    return facts.type !== 'directory'
  } catch {
    return false
  }
}

async function isDirectory(p: ObsidianEmbedPort, path: string): Promise<boolean> {
  try {
    const facts = await p.stat(path)
    return facts.type !== 'file'
  } catch {
    return false
  }
}

function vaultRootOf(p: ObsidianEmbedPort, dir: string): Promise<string | null> {
  const cached = vaultRoots.get(dir)
  if (cached) return cached
  const pending = (async () => {
    let current = dir
    for (;;) {
      if (await isDirectory(p, join(current, '.obsidian'))) return current
      if (current === '/' || current === '') return null
      const at = current.lastIndexOf('/')
      current = at <= 0 ? '/' : current.slice(0, at)
    }
  })()
  vaultRoots.set(dir, pending)
  return pending
}

function attachmentFolderOf(p: ObsidianEmbedPort, vault: string): Promise<string | undefined> {
  const cached = attachmentFolders.get(vault)
  if (cached) return cached
  const pending = (async () => {
    const read = await p.readText(join(vault, '.obsidian/app.json'), APP_CONFIG_MAX_BYTES)
    if (!read.ok) return undefined
    try {
      const parsed = JSON.parse(read.content) as { attachmentFolderPath?: unknown }
      return typeof parsed.attachmentFolderPath === 'string' ? parsed.attachmentFolderPath : undefined
    } catch {
      return undefined
    }
  })()
  attachmentFolders.set(vault, pending)
  return pending
}

function attachmentBase(setting: string, vault: string, docDir: string): string {
  const trimmed = setting.trim()
  if (trimmed === '' || trimmed === '/') return vault
  if (trimmed === './') return docDir
  if (trimmed.startsWith('./')) return join(docDir, trimmed.slice(2))
  return join(vault, trimmed)
}

async function resolveEmbed(p: ObsidianEmbedPort, baseDir: string, target: string): Promise<string | undefined> {
  const name = cleanTarget(target)
  if (!name) return undefined
  const dir = dirOf(baseDir)
  const vault = await vaultRootOf(p, dir)
  const candidates: string[] = []
  const bare = !name.includes('/')

  if (vault) {
    if (bare) {
      const configured = await attachmentFolderOf(p, vault)
      if (configured !== undefined) candidates.push(join(attachmentBase(configured, vault, dir), name))
      candidates.push(join(dir, name))
    }
    candidates.push(join(vault, name))
  }
  candidates.push(join(dir, name))

  for (const candidate of [...new Set(candidates)]) {
    if (await isFile(p, candidate)) return candidate
  }
  return undefined
}

function resolutionOf(baseDir: string, target: string): Promise<string | undefined> {
  const key = `${baseDir}\u0000${target}`
  const cached = resolutions.get(key)
  if (cached) return cached
  const pending = resolveEmbed(portNow(), baseDir, target).then((path) => {
    settled.set(key, path)
    return path
  })
  resolutions.set(key, pending)
  return pending
}

export function peekObsidianEmbed(baseDir: string | undefined, target: string | undefined): string | undefined {
  if (!baseDir || !target) return undefined
  return settled.get(`${baseDir}\u0000${target}`)
}

export function useObsidianEmbed(baseDir: string | undefined, target: string | undefined): ObsidianEmbedState {
  const [loaded, setLoaded] = useState<{ key: string; state: ObsidianEmbedState }>()

  useEffect(() => {
    if (!baseDir || !target) return
    const key = `${baseDir}\u0000${target}`
    let current = true
    void resolutionOf(baseDir, target).then((path) => {
      if (current) setLoaded({ key, state: path ? { status: 'ready', path } : { status: 'missing' } })
    })
    return () => {
      current = false
    }
  }, [baseDir, target])

  if (!baseDir || !target) return { status: 'unavailable' }
  const key = `${baseDir}\u0000${target}`
  if (loaded?.key === key) return loaded.state
  const cached = settled.get(key)
  return cached ? { status: 'ready', path: cached } : { status: 'loading' }
}

export function resetObsidianEmbedCacheForTest(): void {
  vaultRoots.clear()
  attachmentFolders.clear()
  resolutions.clear()
  settled.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    vaultRoots.clear()
    attachmentFolders.clear()
    resolutions.clear()
    settled.clear()
  })
}
