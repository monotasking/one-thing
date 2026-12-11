
export type FileTone =
  | 'dir'
  | 'js'
  | 'py'
  | 'rb'
  | 'rust'
  | 'go'
  | 'jvm'
  | 'lua'
  | 'web'
  | 'shell'
  | 'data'
  | 'media'
  | 'archive'
  | 'doc'
  | 'config'
  | 'code'
  | 'plain'
  | 'link'

export const FILE_TONES: readonly FileTone[] = [
  'dir',
  'js',
  'py',
  'rb',
  'rust',
  'go',
  'jvm',
  'lua',
  'web',
  'shell',
  'data',
  'media',
  'archive',
  'doc',
  'config',
  'code',
  'plain',
  'link',
]

export type FileBrand =
  | 'ts'
  | 'js'
  | 'py'
  | 'rb'
  | 'rs'
  | 'go'
  | 'jvm'
  | 'kt'
  | 'c'
  | 'cpp'
  | 'cs'
  | 'php'
  | 'swift'
  | 'dart'
  | 'lua'
  | 'sh'
  | 'html'
  | 'css'
  | 'vue'
  | 'svelte'
  | 'sql'
  | 'yaml'
  | 'toml'
  | 'md'
  | 'json'

export const FILE_BRANDS: readonly FileBrand[] = [
  'ts',
  'js',
  'py',
  'rb',
  'rs',
  'go',
  'jvm',
  'kt',
  'c',
  'cpp',
  'cs',
  'php',
  'swift',
  'dart',
  'lua',
  'sh',
  'html',
  'css',
  'vue',
  'svelte',
  'sql',
  'yaml',
  'toml',
  'md',
  'json',
]

const BRAND_LABELS: Record<FileBrand, string> = {
  ts: 'TS',
  js: 'JS',
  py: 'PY',
  rb: 'RB',
  rs: 'RS',
  go: 'GO',
  jvm: 'JVM',
  kt: 'KT',
  c: 'C',
  cpp: 'C++',
  cs: 'C#',
  php: 'PHP',
  swift: 'SW',
  dart: 'DT',
  lua: 'LUA',
  sh: 'SH',
  html: 'HTM',
  css: 'CSS',
  vue: 'VUE',
  svelte: 'SVE',
  sql: 'SQL',
  yaml: 'YML',
  toml: 'TML',
  md: 'MD',
  json: '{ }',
}

export interface BrandGlyph {
  kind: 'brand'
  brand: FileBrand
  label: string
  slot?: string
}

export interface IconGlyph {
  kind: 'icon'
  icon: string
  tone: FileTone
  slot?: string
}

export type FileGlyph = BrandGlyph | IconGlyph

function brand(name: FileBrand): BrandGlyph {
  return { kind: 'brand', brand: name, label: BRAND_LABELS[name] }
}

function icon(name: string, tone: FileTone): IconGlyph {
  return { kind: 'icon', icon: name, tone }
}

export const ICON_SLOTS = {
  folder: 'folder',
  folderOpen: 'folder.open',
  linkWeb: 'link.web',
  linkMail: 'link.mail',
  linkUnknown: 'link.unknown',
} as const

export const DIRECTORY_GLYPH: IconGlyph = { ...icon('FolderClosed', 'dir'), slot: ICON_SLOTS.folder }
export const DIRECTORY_OPEN_GLYPH: IconGlyph = { ...icon('FolderOpen', 'dir'), slot: ICON_SLOTS.folderOpen }

export const LINK_WEB_GLYPH: IconGlyph = { ...icon('Earth', 'link'), slot: ICON_SLOTS.linkWeb }
export const LINK_MAIL_GLYPH: IconGlyph = { ...icon('Mail', 'link'), slot: ICON_SLOTS.linkMail }
export const LINK_UNKNOWN_GLYPH: IconGlyph = { ...icon('Link2Off', 'link'), slot: ICON_SLOTS.linkUnknown }

export const UNKNOWN_FILE_GLYPH: IconGlyph = icon('File', 'plain')

export function iconGlyphOf(name: string): IconGlyph {
  const glyph = fileGlyphOf(name)
  if (glyph.kind === 'icon') return glyph
  const fallback = BRAND_ICON[glyph.brand]
  return { kind: 'icon', icon: fallback.icon, tone: fallback.tone, slot: `file.brand.${glyph.brand}` }
}

const BY_NAME: Record<string, FileGlyph> = {
  dockerfile: icon('Settings', 'config'),
  makefile: icon('Settings', 'config'),
  procfile: icon('Settings', 'config'),
  'package-lock.json': icon('FileLock', 'config'),
  'bun.lock': icon('FileLock', 'config'),
  'bun.lockb': icon('FileLock', 'config'),
  'yarn.lock': icon('FileLock', 'config'),
  'pnpm-lock.yaml': icon('FileLock', 'config'),
  'cargo.lock': icon('FileLock', 'config'),
  'poetry.lock': icon('FileLock', 'config'),
  'gemfile.lock': icon('FileLock', 'config'),
  'composer.lock': icon('FileLock', 'config'),
  '.gitignore': icon('Settings', 'config'),
  '.gitattributes': icon('Settings', 'config'),
  '.dockerignore': icon('Settings', 'config'),
  '.editorconfig': icon('Settings', 'config'),
  '.npmrc': icon('Settings', 'config'),
  '.nvmrc': icon('Settings', 'config'),
  '.env': icon('Settings', 'config'),
  license: icon('FileText', 'doc'),
  licence: icon('FileText', 'doc'),
}

const BY_EXT: Record<string, FileGlyph> = {}

function family(glyph: FileGlyph, exts: readonly string[]): void {
  for (const ext of exts) BY_EXT[ext] = glyph
}

family(brand('ts'), ['ts', 'tsx', 'mts', 'cts'])
family(brand('js'), ['js', 'jsx', 'mjs', 'cjs'])
family(brand('py'), ['py', 'pyi', 'pyw'])
family(brand('rb'), ['rb', 'erb', 'rake', 'gemspec'])
family(brand('rs'), ['rs'])
family(brand('go'), ['go'])
family(brand('jvm'), ['java', 'scala', 'groovy'])
family(brand('kt'), ['kt', 'kts'])
family(brand('c'), ['c', 'h'])
family(brand('cpp'), ['cpp', 'cxx', 'cc', 'hpp', 'hh', 'm', 'mm'])
family(brand('cs'), ['cs'])
family(brand('php'), ['php'])
family(brand('swift'), ['swift'])
family(brand('dart'), ['dart'])
family(brand('lua'), ['lua'])
family(brand('html'), ['html', 'htm'])
family(brand('css'), ['css', 'scss', 'sass', 'less'])
family(brand('vue'), ['vue'])
family(brand('svelte'), ['svelte'])
family(brand('sql'), ['sql'])
family(brand('yaml'), ['yaml', 'yml'])
family(brand('toml'), ['toml'])
family(brand('md'), ['md', 'markdown', 'mdx'])
family(brand('json'), ['json', 'jsonc', 'json5'])
family(brand('sh'), ['sh', 'bash', 'zsh', 'fish'])
family(icon('Binary', 'plain'), [
  'exe', 'dll', 'so', 'dylib', 'bin', 'o', 'a', 'wasm', 'class', 'pyc', 'node',
])

family(icon('FileCode', 'web'), ['astro'])
family(icon('FileCode', 'code'), [
  'ex', 'exs', 'erl', 'hs', 'ml',
  'pl', 'r', 'jl', 'zig', 'nim', 'vim', 'el', 'proto',
  'graphql', 'gql', 'diff', 'patch',
])

family(icon('FileTerminal', 'shell'), ['ps1', 'bat', 'cmd'])

family(icon('FileBraces', 'data'), ['xml', 'plist', 'ini', 'conf', 'cfg'])
family(icon('FileSpreadsheet', 'data'), ['csv', 'tsv', 'xls', 'xlsx'])

family(icon('FileText', 'doc'), ['txt', 'text', 'rst', 'adoc', 'org', 'pdf'])

family(icon('Image', 'media'), [
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'ico', 'bmp', 'tif', 'tiff',
])
family(icon('FileMusic', 'media'), ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'])
family(icon('FilePlay', 'media'), ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'])

family(icon('FileArchive', 'archive'), ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst'])

family(icon('Settings', 'config'), ['lock', 'properties', 'env'])

export function isHiddenName(name: string): boolean {
  return name.startsWith('.') && name !== '.' && name !== '..'
}

export function extensionOf(name: string): string {
  const at = name.lastIndexOf('.')
  if (at <= 0) return ''
  return name.slice(at + 1).toLowerCase()
}

const BRAND_ICON: Record<FileBrand, { icon: string; tone: FileTone }> = {
  ts: { icon: 'FileCode', tone: 'js' },
  js: { icon: 'FileCode', tone: 'js' },
  py: { icon: 'FileCode', tone: 'py' },
  rb: { icon: 'FileCode', tone: 'rb' },
  rs: { icon: 'FileCode', tone: 'rust' },
  go: { icon: 'FileCode', tone: 'go' },
  jvm: { icon: 'FileCode', tone: 'jvm' },
  kt: { icon: 'FileCode', tone: 'jvm' },
  c: { icon: 'FileCode', tone: 'code' },
  cpp: { icon: 'FileCode', tone: 'code' },
  cs: { icon: 'FileCode', tone: 'code' },
  php: { icon: 'FileCode', tone: 'code' },
  swift: { icon: 'FileCode', tone: 'code' },
  dart: { icon: 'FileCode', tone: 'code' },
  lua: { icon: 'FileCode', tone: 'lua' },
  sh: { icon: 'FileTerminal', tone: 'shell' },
  html: { icon: 'FileCode', tone: 'web' },
  css: { icon: 'FileCode', tone: 'web' },
  vue: { icon: 'FileCode', tone: 'web' },
  svelte: { icon: 'FileCode', tone: 'web' },
  sql: { icon: 'FileCode', tone: 'data' },
  yaml: { icon: 'FileBraces', tone: 'data' },
  toml: { icon: 'FileBraces', tone: 'data' },
  md: { icon: 'FileText', tone: 'doc' },
  json: { icon: 'FileBraces', tone: 'data' },
}

export function fileGlyphOf(name: string): FileGlyph {
  const byName = BY_NAME[name.toLowerCase()]
  if (byName) return byName
  const ext = extensionOf(name)
  if (!ext) return UNKNOWN_FILE_GLYPH
  return BY_EXT[ext] ?? UNKNOWN_FILE_GLYPH
}

const FILE_NAME_SLOTS: Readonly<Record<string, string>> = {
  dockerfile: 'file.name.dockerfile',
  makefile: 'file.name.makefile',
  procfile: 'file.name.procfile',
  '.gitignore': 'file.name.gitignore',
  '.gitattributes': 'file.name.gitattributes',
  '.dockerignore': 'file.name.dockerignore',
  '.editorconfig': 'file.name.editorconfig',
  '.npmrc': 'file.name.npmrc',
  '.nvmrc': 'file.name.nvmrc',
  '.env': 'file.name.env',
  'package.json': 'file.name.package-json',
  'package-lock.json': 'file.name.package-lock-json',
  'bun.lock': 'file.name.bun-lock',
  'bun.lockb': 'file.name.bun-lockb',
  'yarn.lock': 'file.name.yarn-lock',
  'pnpm-lock.yaml': 'file.name.pnpm-lock-yaml',
  'tsconfig.json': 'file.name.tsconfig-json',
  'jsconfig.json': 'file.name.jsconfig-json',
  'readme.md': 'file.name.readme-md',
  license: 'file.name.license',
  licence: 'file.name.licence',
}

const FILE_TYPE_EXT_OVERRIDES = new Set(['sql', 'db', 'sqlite'])

export function fileSlotOf(name: string, glyph: FileGlyph = fileGlyphOf(name)): string | undefined {
  const exact = FILE_NAME_SLOTS[name.toLowerCase()]
  if (exact !== undefined) return exact
  const ext = extensionOf(name)
  if (!ext) return undefined
  if (glyph.kind === 'brand' && !FILE_TYPE_EXT_OVERRIDES.has(ext)) return `file.brand.${glyph.brand}`
  return `file.ext.${ext}`
}

export function glyphOf(
  name: string,
  type: 'file' | 'directory',
  expanded = false,
): FileGlyph {
  if (type === 'directory') return expanded ? DIRECTORY_OPEN_GLYPH : DIRECTORY_GLYPH
  const glyph = fileGlyphOf(name)
  const slot = fileSlotOf(name, glyph)
  return slot === undefined ? glyph : { ...glyph, slot }
}

export function tabIconOf(name: string): string {
  return iconGlyphOf(name).icon
}

export function slotOfGlyph(glyph: FileGlyph): string {
  if (glyph.slot) return glyph.slot
  return glyph.kind === 'brand'
    ? `file.brand.${glyph.brand}`
    : `file.icon.${glyph.icon}.${glyph.tone}`
}

export function toneVar(tone: FileTone): string {
  return `var(--ft-${tone})`
}

export function brandVars(name: FileBrand): { bg: string; fg: string } {
  return { bg: `var(--fb-${name}-bg)`, fg: `var(--fb-${name}-fg)` }
}

