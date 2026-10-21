import { createRequire } from 'node:module'
import { Language, Parser } from 'web-tree-sitter'

const loaded: { parser: Promise<Parser> | null } = { parser: null }

export function bashParser(): Promise<Parser> {
  loaded.parser ??= load().catch((err: unknown) => {
    loaded.parser = null
    throw err
  })
  return loaded.parser
}

async function load(): Promise<Parser> {
  await Parser.init()
  const parser = new Parser()
  parser.setLanguage(await Language.load(createRequire(import.meta.url).resolve('tree-sitter-bash/tree-sitter-bash.wasm')))
  return parser
}
