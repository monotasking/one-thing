/**
 * 文件名 → **这一行画什么**。一张纯表,一个纯函数,不 import React、不 import
 * lucide —— 所以它能被单测逐条钉死,而渲染层只负责把交出来的名字兑成组件与变量。
 *
 * ── 二形(08-31 定稿改判)────────────────────────────────────────────────────
 * 从前只有一形(lucide 图标 + 类型色),而 lucide 没有语言 logo:一屏里 `.ts`、
 * `.py`、`.lua` 全是同一张「带尖括号的纸」,只有色相差别 —— 扫的时候读不出是哪门。
 * 定稿把它拆成**两种形**,判据是「这一格说得出语言吗」:
 *
 *  ① **brand —— 语言品牌字标**。一小块底色 + 二三个大写字母(`TS` / `PY` / `LUA`
 *     / `SH` / `MD`),JSON 画 `{ }`,二进制画 `BIN`,认不出的画 `···`。
 *     底色取该语言的**官方标识色**(值在 `styles/tokens.css` 的「数据节」里,
 *     那一节注明了它为什么不过 theme-bridge:官方色是数据,不是主题)。
 *     字标只在那一小块里染色,**不外溢到名字**。
 *  ② **icon —— lucide 族图标**。给**说不出语言**的那些:目录、图片、压缩包、
 *     配置,以及有语言但官方色表里没有它的那些(它们仍然是 FileCode + 类型色
 *     —— 「这是源码」认得出来,只是「是哪一门」这台不装懂,同 `langOfPath`
 *     认不出就退素文本的口径)。
 *
 * 两形是**判别联合**,不是一个带空字段的结构:消费方 `switch (glyph.kind)`,
 * 不会有「brand 却去读 icon」这种半空对象。
 * ──────────────────────────────────────────────────────────────────────────
 *
 * ── 两级判据:先整名,后扩展名 ─────────────────────────────────────────────
 * 有一批文件**没有扩展名或扩展名说不了话**:`Dockerfile` / `Makefile` /
 * `bun.lock` / `.gitignore` —— 它们靠整个文件名认。所以查表分两级:整名(小写)
 * 优先,扩展名兜底,都不中 = `···` 字标(**这不是错误**,是这台不认识它)。
 *
 * ── 色的复用规矩(只管 icon 那一形)──────────────────────────────────────────
 * 色板只有七八个能拉开的色相,而族比色多。规矩是:**图标是第一判据,色是第二判据**
 * —— 同一个色允许在**不同图标族**之间复用(压缩包与 rust 都是琥珀,但一个是
 * FileArchive 一个是 FileCode,不会看混),同一个图标族里的两个语言必须换色。
 */

/**
 * 类型色的名字(icon 那一形专用)。每一格在 `styles/tokens.css` 里有且只有一条
 * `--ft-<tone>` ——`file-icons.test.ts` 逐条比对这两处,少一条当场红。
 */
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

/** tone 的全集。测试与将来的色板校验都读它,不许再手抄一份。 */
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

/**
 * 字标的名字。每一格在 `styles/tokens.css` 的**数据节**里有且只有一对
 * `--fb-<brand>-bg` / `--fb-<brand>-fg`(前景与背景成对给,不让消费方自己算对比度)。
 */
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

/**
 * 字标上印的那几个字。**它们是符号不是文案**(与详情面那道缺席破折号 `—`、
 * 与 formatBytes 的单位符号同一条口径):换一门语言 `TS` 也还是 `TS`,
 * 所以它们不进字典。
 */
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
  /** 印在字标上的字(由 BRAND_LABELS 定一次,消费方不许自己拼)。 */
  label: string
  /** 图标包里的槽位名(`glyphOf` 按文件名 / 扩展名补上)。 */
  slot?: string
}

export interface IconGlyph {
  kind: 'icon'
  /** `components/icons.ts` REGISTRY 的键。 */
  icon: string
  tone: FileTone
  /**
   * 图标包里的槽位名。缺省由 `slotOfGlyph` 从 icon + tone 算;
   * 目录与链接这种「有专门语义」的那几枚显式写死,包作者不用记 lucide 名字。
   */
  slot?: string
}

export type FileGlyph = BrandGlyph | IconGlyph

function brand(name: FileBrand): BrandGlyph {
  return { kind: 'brand', brand: name, label: BRAND_LABELS[name] }
}

function icon(name: string, tone: FileTone): IconGlyph {
  return { kind: 'icon', icon: name, tone }
}

/**
 * 目录与正文链接的槽位名。壳与契约各有一份(旧壳不能 import 契约),由
 * `data/next/icons-contract.test.ts` 逐字比对两处 —— 拼错一处当场红。
 */
export const ICON_SLOTS = {
  folder: 'folder',
  folderOpen: 'folder.open',
  linkWeb: 'link.web',
  linkMail: 'link.mail',
  linkUnknown: 'link.unknown',
} as const

/** 目录:合着一枚 Folder,展开换 FolderOpen。色是 accent —— 目录在树里是路标。 */
export const DIRECTORY_GLYPH: IconGlyph = { ...icon('FolderClosed', 'dir'), slot: ICON_SLOTS.folder }
export const DIRECTORY_OPEN_GLYPH: IconGlyph = { ...icon('FolderOpen', 'dir'), slot: ICON_SLOTS.folderOpen }

/** 正文里那三种链接的兜底形。本机文件链接不在这里 —— 它按文件名走 `fileGlyphOf`。 */
export const LINK_WEB_GLYPH: IconGlyph = { ...icon('Earth', 'link'), slot: ICON_SLOTS.linkWeb }
export const LINK_MAIL_GLYPH: IconGlyph = { ...icon('Mail', 'link'), slot: ICON_SLOTS.linkMail }
export const LINK_UNKNOWN_GLYPH: IconGlyph = { ...icon('Link2Off', 'link'), slot: ICON_SLOTS.linkUnknown }

/** 认不出的那一格。给一枚通用的文件图标,而不是一块 `···` 色斑。 */
export const UNKNOWN_FILE_GLYPH: IconGlyph = icon('File', 'plain')

/**
 * 一个文件的**图标那一形**:icon 本来就是它;字标退成同族的一枚 lucide。
 *
 * 引用 chip / 行内码那种「一字一格」的位置放不下 20px 的方章,而且方章里的
 * `TS` 会变成 DOM 文本(复制、断言都多出两个字)。所以那些位置用这一支;
 * 文件树与 tab 仍然用 `fileGlyphOf` 的字标(那是扫的时候要读的)。
 * 槽位沿用 `file.brand.<brand>`,所以图标包一样盖得住。
 */
export function iconGlyphOf(name: string): IconGlyph {
  const glyph = fileGlyphOf(name)
  if (glyph.kind === 'icon') return glyph
  const fallback = BRAND_ICON[glyph.brand]
  return { kind: 'icon', icon: fallback.icon, tone: fallback.tone, slot: `file.brand.${glyph.brand}` }
}

/**
 * 第一级:整个文件名(已小写)。锁文件 / 构建脚本 / 点开头的配置 —— 这些靠扩展名
 * 认不出来,或者认出来会说错话(`bun.lock` 的扩展名是 `lock`,不是某种语言)。
 */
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

/**
 * 第二级:扩展名(已小写,不含点)。
 * 一族一行,行内的成员共享同一形 —— 「同族一形」这条规矩在这里读得出来。
 */
const BY_EXT: Record<string, FileGlyph> = {}

function family(glyph: FileGlyph, exts: readonly string[]): void {
  for (const ext of exts) BY_EXT[ext] = glyph
}

/*
 * ── 字标族:官方色表上有名有姓的那几门 ─────────────────────────────────────
 * 这张表**只列定稿点名的那几格**。别的语言不硬凑一个「差不多的色」:
 * 官方色是数据,编一个出来就是假数据(留账见文件尾)。
 */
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
/* POSIX shell 归 SH;ps1 / bat / cmd 不是它,走终端图标(见下)。 */
family(brand('sh'), ['sh', 'bash', 'zsh', 'fish'])
/* 二进制:打开也看不成文本。具体后缀由图标包给(exe / dll / wasm 各有各的脸),
   包没给时兜底成一枚 Binary。 */
family(icon('Binary', 'plain'), [
  'exe', 'dll', 'so', 'dylib', 'bin', 'o', 'a', 'wasm', 'class', 'pyc', 'node',
])

/*
 * ── 图标族:说不出语言的、以及长尾语言 ──────────────────────────────────
 * 常见语言都进字标族;剩下的仍然按「这是源码」画 FileCode + 类型色,不硬凑
 * 一个官方色(官方色是数据,编一个就是假数据)。
 */
family(icon('FileCode', 'web'), ['astro'])
family(icon('FileCode', 'code'), [
  'ex', 'exs', 'erl', 'hs', 'ml',
  'pl', 'r', 'jl', 'zig', 'nim', 'vim', 'el', 'proto',
  'graphql', 'gql', 'diff', 'patch',
])

/* 非 POSIX 的脚本:图标换成终端 —— 它不是「读的源码」,是「跑的东西」。 */
family(icon('FileTerminal', 'shell'), ['ps1', 'bat', 'cmd'])

/* 结构化数据(json / yaml / toml 已经进字标族了)。表格类换 FileSpreadsheet。 */
family(icon('FileBraces', 'data'), ['xml', 'plist', 'ini', 'conf', 'cfg'])
family(icon('FileSpreadsheet', 'data'), ['csv', 'tsv', 'xls', 'xlsx'])

/* 读物(md 已经进字标族了)。 */
family(icon('FileText', 'doc'), ['txt', 'text', 'rst', 'adoc', 'org', 'pdf'])

/* 媒体:三种图标一个色 —— 图标已经把「图 / 声 / 影」分开了。图取 Image(定稿点名)。 */
family(icon('Image', 'media'), [
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'ico', 'bmp', 'tif', 'tiff',
])
family(icon('FileMusic', 'media'), ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'])
family(icon('FilePlay', 'media'), ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'])

/* 压缩包。 */
family(icon('FileArchive', 'archive'), ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst'])

/* 配置族里靠扩展名认得出来的那几个(整名表管不过来的长尾)。 */
family(icon('Settings', 'config'), ['lock', 'properties', 'env'])

/**
 * 隐藏文件:`.` 开头(`.` / `..` 不算 —— 那是路径语法不是文件)。
 * 树上整行淡显靠它,不靠正则散在组件里。
 */
export function isHiddenName(name: string): boolean {
  return name.startsWith('.') && name !== '.' && name !== '..'
}

/** 扩展名(小写,不含点)。没有扩展名、或点在头一位(隐藏文件)= 没有扩展名。 */
export function extensionOf(name: string): string {
  const at = name.lastIndexOf('.')
  if (at <= 0) return ''
  return name.slice(at + 1).toLowerCase()
}

/** 字标那一形在**只放得下图标**的位置(引用 chip、行内码)退成哪一枚 lucide。 */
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

/** 一个文件该画什么。整名优先,扩展名兜底,都不中回 `···` 字标。 */
export function fileGlyphOf(name: string): FileGlyph {
  const byName = BY_NAME[name.toLowerCase()]
  if (byName) return byName
  const ext = extensionOf(name)
  if (!ext) return UNKNOWN_FILE_GLYPH
  return BY_EXT[ext] ?? UNKNOWN_FILE_GLYPH
}

/**
 * 一个文件在图标包里的**精确槽位**:先整名,再扩展名。
 *
 * 文件树 / 查看器 / 正文引用都走 `glyphOf`,所以它们拿到的是同一枚:
 *  · `package.json` → `file.name.package-json`(npm 的图标)
 *  · `xlsx` → `file.ext.xlsx`(表格图标,不是一张通用文件纸)
 *  · `ts` → `file.brand.ts`(官方 TypeScript logo)
 *  · 认不出的扩展名 → `file.ext.<ext>`;包里没有就落回 `fileGlyphOf` 的兜底。
 *
 * 整名表只列「官方图标和扩展名对不上」的那几个(`Dockerfile`、`bun.lock` …);
 * 其余靠扩展名,所以加一种文件类型往往只是给包多一个槽位。
 */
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

/** 这些扩展名要的是**文件类型脸**,不是语言 logo(`sql` 没有一家官方 logo)。 */
const FILE_TYPE_EXT_OVERRIDES = new Set(['sql', 'db', 'sqlite'])

export function fileSlotOf(name: string, glyph: FileGlyph = fileGlyphOf(name)): string | undefined {
  const exact = FILE_NAME_SLOTS[name.toLowerCase()]
  if (exact !== undefined) return exact
  const ext = extensionOf(name)
  if (!ext) return undefined
  if (glyph.kind === 'brand' && !FILE_TYPE_EXT_OVERRIDES.has(ext)) return `file.brand.${glyph.brand}`
  return `file.ext.${ext}`
}

/**
 * 树上一行(或详情浮层上那枚大标)该画什么。目录与文件在这里合流,
 * 所以调用方一处判据都不用自己写。
 */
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

/**
 * 一个文件在 **tab 条上**那枚图标的名字(W1)。
 *
 * tab 条今天只吃一个 lucide 名字(`TabSpec.icon`),而文件类型徽有两形:
 * `icon` 那一形直接用它;`brand` 那一形是一块带官方色的方章(`.ts` / `.py` …),
 * tab 上放不下方章 —— 走 `iconGlyphOf` 的同族 lucide(TS → FileCode、MD → FileText)。
 *
 * **它住在这里而不是调用点**:那个联合只许在这只文件里拆(判据在
 * `content/__tests__/file-glyph-single-source.test.ts`:拿到 glyph 的地方要么
 * 转手给 `FileGlyphMark`,要么根本不该拿到它)。
 *
 * 留账:tab 上画彩色品牌章要给 `ui/Tabs` 加一格图标节点,那是库件的一批。
 */
export function tabIconOf(name: string): string {
  return iconGlyphOf(name).icon
}

/**
 * 一枚标识对应的图标包槽位。
 *
 * 有显式 `slot` 的(目录、链接)就用它;文件类型由现有判别联合算:
 * 字标是 `file.brand.<brand>`,lucide 那一形是 `file.icon.<icon>.<tone>`。
 * 于是包可以只覆盖文件夹与链接,也可以一路覆盖到某一种文件类型。
 */
export function slotOfGlyph(glyph: FileGlyph): string {
  if (glyph.slot) return glyph.slot
  return glyph.kind === 'brand'
    ? `file.brand.${glyph.brand}`
    : `file.icon.${glyph.icon}.${glyph.tone}`
}

/** tone → CSS 变量引用。色值一个都不在 JS 里。 */
export function toneVar(tone: FileTone): string {
  return `var(--ft-${tone})`
}

/**
 * brand → 那一对 CSS 变量引用(底色 / 字色)。同样,**色值一个都不在 JS 里** ——
 * 官方色的字面值只在 tokens.css 的数据节里出现一次。
 */
export function brandVars(name: FileBrand): { bg: string; fg: string } {
  return { bg: `var(--fb-${name}-bg)`, fg: `var(--fb-${name}-fg)` }
}

/**
 * ── 留账:字标族只有八格 ────────────────────────────────────────────────────
 * Go / Rust / Ruby / Java / Vue 这些都有自己的官方色,但定稿只点名了八格。
 * 补进来是**扩数据表**(要逐条核对官方色,属拍板件),所以本批不补:它们照旧走
 * 「FileCode + 类型色」那一形,不冒充字标,也不编一个近似色。
 */
