import type { ImageRef } from '../../model/blocks'
import { fileUrlOf } from '../../../data/viewer-kinds'
import { isHostAllowed } from './remote-policy'
import { joinPosix } from '../../../references/kinds/path-ref'

export type AssetResolution =
  | { status: 'ready'; src: string; path?: string }
  | { status: 'gated'; host: string }
  | { status: 'media'; fileName: string }
  | { status: 'embed'; target: string }
  | { status: 'unresolvable'; reason: 'no-base' | 'scheme' }

export interface AssetResolveCtx {
  baseDir?: string
}

const KNOWN_SCHEMES = new Set(['data:', 'http:', 'https:', 'file:', 'media:'])

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/

export function resolveAssetRef(ref: ImageRef, ctx: AssetResolveCtx): AssetResolution {
  if (ref.kind === 'embed') return { status: 'embed', target: ref.target }
  const url = ref.url
  const scheme = SCHEME.exec(url)?.[0]?.toLowerCase()

  if (scheme) {
    if (!KNOWN_SCHEMES.has(scheme)) return { status: 'unresolvable', reason: 'scheme' }
    if (scheme === 'http:' || scheme === 'https:') return resolveRemote(url)
    if (scheme === 'media:') return resolveMedia(url)
    return { status: 'ready', src: url }
  }

  if (url.startsWith('/')) return localReady(decodePath(url))

  if (!ctx.baseDir) return { status: 'unresolvable', reason: 'no-base' }
  return localReady(joinPosix(ctx.baseDir, decodePath(url)))
}

function localReady(path: string): AssetResolution {
  return { status: 'ready', src: fileUrlOf(path), path }
}

function resolveRemote(url: string): AssetResolution {
  const host = hostOf(url)
  if (!host) return { status: 'unresolvable', reason: 'scheme' }
  return isHostAllowed(host) ? { status: 'ready', src: url } : { status: 'gated', host }
}

function resolveMedia(url: string): AssetResolution {
  const name = decodePath(url.slice('media:'.length).replace(/^\/\//, '').split(/[?#]/)[0] ?? '')
  if (!name || name.includes('/') || name.includes('\\')) return { status: 'unresolvable', reason: 'scheme' }
  return { status: 'media', fileName: name }
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host || undefined
  } catch {
    return undefined
  }
}

function decodePath(rel: string): string {
  try {
    return decodeURIComponent(rel)
  } catch {
    return rel
  }
}
