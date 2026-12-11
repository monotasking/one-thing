
export interface LanguageSpec {
  id: string
  exts: readonly string[]
   
  grammar: () => Promise<any>
}

export const LANGUAGES: readonly LanguageSpec[] = [
  { id: 'typescript', exts: ['ts', 'mts', 'cts'], grammar: () => import('shiki/langs/typescript.mjs') },
  { id: 'tsx', exts: ['tsx'], grammar: () => import('shiki/langs/tsx.mjs') },
  { id: 'javascript', exts: ['js', 'mjs', 'cjs'], grammar: () => import('shiki/langs/javascript.mjs') },
  { id: 'jsx', exts: ['jsx'], grammar: () => import('shiki/langs/jsx.mjs') },
  { id: 'json', exts: ['json'], grammar: () => import('shiki/langs/json.mjs') },
  { id: 'python', exts: ['py'], grammar: () => import('shiki/langs/python.mjs') },
  { id: 'bash', exts: ['sh', 'bash', 'zsh'], grammar: () => import('shiki/langs/bash.mjs') },
  { id: 'css', exts: ['css'], grammar: () => import('shiki/langs/css.mjs') },
  { id: 'html', exts: ['html', 'htm'], grammar: () => import('shiki/langs/html.mjs') },
  { id: 'markdown', exts: ['md', 'markdown'], grammar: () => import('shiki/langs/markdown.mjs') },
  { id: 'sql', exts: ['sql'], grammar: () => import('shiki/langs/sql.mjs') },
  { id: 'yaml', exts: ['yml', 'yaml'], grammar: () => import('shiki/langs/yaml.mjs') },
  { id: 'go', exts: ['go'], grammar: () => import('shiki/langs/go.mjs') },
  { id: 'rust', exts: ['rs'], grammar: () => import('shiki/langs/rust.mjs') },
  { id: 'java', exts: ['java'], grammar: () => import('shiki/langs/java.mjs') },
  { id: 'diff', exts: ['diff', 'patch'], grammar: () => import('shiki/langs/diff.mjs') },
  { id: 'c', exts: ['c', 'h'], grammar: () => import('shiki/langs/c.mjs') },
  { id: 'cpp', exts: ['cpp', 'cxx', 'cc', 'hpp', 'hh', 'm', 'mm'], grammar: () => import('shiki/langs/cpp.mjs') },
  { id: 'csharp', exts: ['cs'], grammar: () => import('shiki/langs/csharp.mjs') },
  { id: 'kotlin', exts: ['kt', 'kts'], grammar: () => import('shiki/langs/kotlin.mjs') },
  { id: 'ruby', exts: ['rb', 'rake', 'gemspec'], grammar: () => import('shiki/langs/ruby.mjs') },
  { id: 'php', exts: ['php'], grammar: () => import('shiki/langs/php.mjs') },
  { id: 'swift', exts: ['swift'], grammar: () => import('shiki/langs/swift.mjs') },
  { id: 'dart', exts: ['dart'], grammar: () => import('shiki/langs/dart.mjs') },
  { id: 'vue', exts: ['vue'], grammar: () => import('shiki/langs/vue.mjs') },
  { id: 'svelte', exts: ['svelte'], grammar: () => import('shiki/langs/svelte.mjs') },
  { id: 'scss', exts: ['scss', 'sass'], grammar: () => import('shiki/langs/scss.mjs') },
  { id: 'less', exts: ['less'], grammar: () => import('shiki/langs/less.mjs') },
  { id: 'toml', exts: ['toml'], grammar: () => import('shiki/langs/toml.mjs') },
  { id: 'xml', exts: ['xml', 'plist'], grammar: () => import('shiki/langs/xml.mjs') },
  { id: 'ini', exts: ['ini', 'cfg', 'conf'], grammar: () => import('shiki/langs/ini.mjs') },
  { id: 'graphql', exts: ['graphql', 'gql'], grammar: () => import('shiki/langs/graphql.mjs') },
  { id: 'lua', exts: ['lua'], grammar: () => import('shiki/langs/lua.mjs') },
  { id: 'r', exts: ['r'], grammar: () => import('shiki/langs/r.mjs') },
  { id: 'perl', exts: ['pl'], grammar: () => import('shiki/langs/perl.mjs') },
  { id: 'haskell', exts: ['hs'], grammar: () => import('shiki/langs/haskell.mjs') },
  { id: 'elixir', exts: ['ex', 'exs'], grammar: () => import('shiki/langs/elixir.mjs') },
  { id: 'scala', exts: ['scala'], grammar: () => import('shiki/langs/scala.mjs') },
  { id: 'groovy', exts: ['groovy'], grammar: () => import('shiki/langs/groovy.mjs') },
  { id: 'zig', exts: ['zig'], grammar: () => import('shiki/langs/zig.mjs') },
  { id: 'nim', exts: ['nim'], grammar: () => import('shiki/langs/nim.mjs') },
  { id: 'julia', exts: ['jl'], grammar: () => import('shiki/langs/julia.mjs') },
  { id: 'clojure', exts: ['clj', 'cljs', 'cljc', 'edn'], grammar: () => import('shiki/langs/clojure.mjs') },
]

const ID_BY_EXT: Record<string, string> = Object.fromEntries(
  LANGUAGES.flatMap((lang) => lang.exts.map((ext) => [ext, lang.id])),
)

export function languageIdOfExtension(ext: string): string | null {
  return ID_BY_EXT[ext.toLowerCase()] ?? null
}

export function langOfPath(path: string): string | null {
  const trimmed = path.endsWith('/') && path.length > 1 ? path.slice(0, -1) : path
  const at = trimmed.lastIndexOf('/')
  const name = at < 0 ? trimmed : trimmed.slice(at + 1) || trimmed
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return null
  return languageIdOfExtension(name.slice(dot + 1))
}
