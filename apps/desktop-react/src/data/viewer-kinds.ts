import { langOfPath, baseNameOf } from './files-source'
import type { FileFailure } from './files-source'
import { extensionOf } from './file-icons'



export const VIEWER_OVERSIZE_BYTES = 20 * 1024 * 1024

export const VIEWER_CHUNK_BYTES = 5 * 1024 * 1024

export const VIEWER_SKIP_LINES = 2000


export type ViewerFile =
  | {
      kind: 'code'
      path: string
      name: string
      lang: string | null
      content: string
      size: number
      loaded: number
      truncated: boolean
      mtimeMs?: number
    }
  | {
      kind: 'markdown'
      path: string
      name: string
      content: string
      size: number
      loaded: number
      truncated: boolean
      mtimeMs?: number
    }
  | {
      kind: 'image'
      path: string
      name: string
      src: string
      svgSource?: string
    }
  | {
      kind: 'media'
      path: string
      name: string
      src: string
      audio: boolean
    }
  | {
      kind: 'binary'
      path: string
      name: string
      size?: number
    }
  | {
      kind: 'oversize'
      path: string
      name: string
      size: number
      limit: number
    }
  | {
      kind: 'error'
      path: string
      name: string
      failure: FileFailure
      error?: string
    }

export type ViewerKind = ViewerFile['kind']


export interface ViewerReadFacts {
  path: string
  name: string
  content: string
  size: number
  want: number
  mtimeMs?: number
  rev?: number
  failure?: FileFailure
  error?: string
}

export interface ViewerKindSpec {
  kind: ViewerKind
  exts: readonly string[]
  direct?: boolean
  build(facts: ViewerReadFacts): ViewerFile
}

const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'])

export const VIEWER_KINDS: readonly ViewerKindSpec[] = [
  {
    kind: 'image',
    exts: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'tif', 'tiff', 'svg'],
    direct: true,
    build: ({ path, name, content, rev }) => ({
      kind: 'image',
      path,
      name,
      src: fileUrlOf(path, rev),
      svgSource: isSvgPath(path) && content ? content : undefined,
    }),
  },
  {
    kind: 'media',
    exts: ['mp4', 'mov', 'webm', 'm4v', 'mkv', 'avi', 'mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'],
    direct: true,
    build: ({ path, name, rev }) => ({
      kind: 'media',
      path,
      name,
      src: fileUrlOf(path, rev),
      audio: AUDIO_EXTS.has(extensionOf(baseNameOf(path))),
    }),
  },
  {
    kind: 'binary',
    exts: [
      'exe', 'dll', 'so', 'dylib', 'bin', 'o', 'a', 'wasm', 'class', 'pyc', 'node',
      'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst', 'jar', 'dmg', 'iso',
      'woff', 'woff2', 'ttf', 'otf', 'eot', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
      'sqlite', 'db', 'lockb',
    ],
    build: ({ path, name, size }) => ({
      kind: 'binary',
      path,
      name,
      size: size > 0 ? size : undefined,
    }),
  },
  {
    kind: 'markdown',
    exts: ['md', 'markdown', 'mdx'],
    build: ({ path, name, content, size, want, mtimeMs }) => ({
      kind: 'markdown',
      path,
      name,
      content,
      size,
      loaded: want,
      truncated: size > want,
      mtimeMs,
    }),
  },
  {
    kind: 'code',
    exts: [],
    build: ({ path, name, content, size, want, mtimeMs }) => ({
      kind: 'code',
      path,
      name,
      lang: viewerLangOf(path),
      content,
      size,
      loaded: want,
      truncated: size > want,
      mtimeMs,
    }),
  },
  {
    kind: 'oversize',
    exts: [],
    build: ({ path, name, size }) => ({
      kind: 'oversize',
      path,
      name,
      size,
      limit: VIEWER_OVERSIZE_BYTES,
    }),
  },
  {
    kind: 'error',
    exts: [],
    build: ({ path, name, failure, error }) => ({
      kind: 'error',
      path,
      name,
      failure: failure ?? 'failed',
      error,
    }),
  },
]

export function specOf(kind: ViewerKind): ViewerKindSpec {
  const hit = VIEWER_KINDS.find((k) => k.kind === kind)
  if (!hit) {
    throw new Error(`分型表里没有这一型:${kind}`)
  }
  return hit
}

const CODE_SPEC = specOf('code')

export const DEFERRED_VIEWER_TYPES: readonly { ext: readonly string[]; why: string }[] = [
  { ext: ['pdf'], why: '要一台 PDF 渲染器,与「零新依赖」这条铁律冲突,属拍板件' },
  { ext: ['csv', 'tsv'], why: '要一张能横滚 / 对齐 / 认表头的真表,块系统那张 table 是为 markdown 定的' },
]


export function specOfPath(path: string): ViewerKindSpec {
  const ext = extensionOf(baseNameOf(path))
  return VIEWER_KINDS.find((spec) => spec.exts.includes(ext)) ?? CODE_SPEC
}

export function isImagePath(path: string): boolean {
  return specOfPath(path).kind === 'image'
}

export function isMediaPath(path: string): boolean {
  return specOfPath(path).kind === 'media'
}

export function isSvgPath(path: string): boolean {
  return extensionOf(baseNameOf(path)) === 'svg'
}

export function isMarkdownPath(path: string): boolean {
  return specOfPath(path).kind === 'markdown'
}

export function isBinaryExtension(path: string): boolean {
  return specOfPath(path).kind === 'binary'
}

export function containsNul(text: string, window = 8 * 1024): boolean {
  const end = Math.min(text.length, window)
  for (let i = 0; i < end; i += 1) {
    if (text.charCodeAt(i) === 0) return true
  }
  return false
}

export function viewerKindOfPath(path: string): ViewerKind {
  return specOfPath(path).kind
}

export interface ViewerKindInput {
  path: string
  size?: number
  isBinary?: boolean
  content?: string
}

export function resolveViewerSpec(input: ViewerKindInput): ViewerKindSpec {
  const byExt = specOfPath(input.path)
  if (byExt.direct) return byExt
  if (input.size !== undefined && input.size > VIEWER_OVERSIZE_BYTES) return specOf('oversize')
  if (byExt.kind === 'binary') return byExt
  if (input.isBinary === true) return specOf('binary')
  if (input.content !== undefined && containsNul(input.content)) return specOf('binary')
  return byExt
}

export function resolveViewerKind(input: ViewerKindInput): ViewerKind {
  return resolveViewerSpec(input).kind
}

export function viewerLangOf(path: string): string | null {
  return langOfPath(path)
}

export function fileUrlOf(path: string, rev?: number): string {
  const url = `file://${path.split('/').map(encodeURIComponent).join('/')}`
  return rev ? `${url}?v=${rev}` : url
}
