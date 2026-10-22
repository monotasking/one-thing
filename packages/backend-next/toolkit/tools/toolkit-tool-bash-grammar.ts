import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Language, Parser } from 'web-tree-sitter'

export const BASH_PARSER_WASM = {
  runtime: 'web-tree-sitter/web-tree-sitter.wasm',
  grammar: 'tree-sitter-bash/tree-sitter-bash.wasm',
} as const

const loaded: { parser: Promise<Parser> | null } = { parser: null }

export function bashParser(): Promise<Parser> {
  loaded.parser ??= load().catch((err: unknown) => {
    loaded.parser = null
    throw err
  })
  return loaded.parser
}

export function bashParserWasmFile(specifier: string, moduleUrl: string = import.meta.url): string {
  const besideModule = path.join(path.dirname(fileURLToPath(moduleUrl)), path.posix.basename(specifier))
  return existsSync(besideModule) ? besideModule : createRequire(moduleUrl).resolve(specifier)
}

async function load(): Promise<Parser> {
  const runtimeFile = bashParserWasmFile(BASH_PARSER_WASM.runtime)
  await Parser.init({ locateFile: () => runtimeFile })
  const parser = new Parser()
  parser.setLanguage(await Language.load(bashParserWasmFile(BASH_PARSER_WASM.grammar)))
  return parser
}
