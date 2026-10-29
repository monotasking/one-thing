import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const GEOMETRY =
  /^(height|min-height|max-height|width|min-width|max-width|padding|padding-inline|padding-block|padding-left|padding-right|padding-top|padding-bottom|gap|row-gap|column-gap|border-radius|font-size|font-weight|line-height|box-shadow|opacity)$/
const FREE = new Set(['0', '1', '100%', 'auto', 'none', 'inherit', 'normal'])

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

export function readTokens(text) {
  const tokens = new Map()
  for (const m of stripComments(text).matchAll(/^\s*(--[\w-]+)\s*:\s*([^;]+);/gm)) if (!tokens.has(m[1])) tokens.set(m[1], m[2].trim())
  return tokens
}

const refsOf = (value) => [...value.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1])

export function findIndependentNumbers(tokens, components) {
  const found = new Map()
  const note = (key, value, owner) => {
    if (!found.has(key)) found.set(key, { value, owners: new Set() })
    found.get(key).owners.add(owner)
  }
  const follow = (name, owner, seen) => {
    if (seen.has(name)) return
    seen.add(name)
    const value = tokens.get(name)
    if (value === undefined) return
    const refs = refsOf(value)
    if (refs.length === 0 && /\d/.test(value)) note(name, value, owner)
    for (const ref of refs) follow(ref, owner, seen)
  }
  for (const { name, css } of components) {
    for (const block of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const decl of block[2].split(';')) {
        const at = decl.indexOf(':')
        if (at < 0) continue
        const prop = decl.slice(0, at).trim()
        const value = decl.slice(at + 1).trim()
        if (!GEOMETRY.test(prop)) continue
        for (const ref of refsOf(value)) follow(ref, name, new Set())
        const inline = value.replace(/var\(--[\w-]+(?:,[^)]*)?\)/g, '')
        for (const lit of inline.match(/(?<![\w-])\d*\.?\d+(px|%|em|rem)?(?![\w-])/g) ?? []) {
          if (FREE.has(lit)) continue
          note(`${name} ${prop} ${lit}`, lit, name)
        }
      }
    }
  }
  return found
}

export function scanApp(root = appRoot) {
  const tokens = readTokens(readFileSync(path.join(root, 'src/styles/tokens.css'), 'utf8'))
  const uiDir = path.join(root, 'src/ui')
  const components = readdirSync(uiDir)
    .filter((f) => f.endsWith('.module.css'))
    .sort()
    .map((f) => ({ name: `src/ui/${f}`, css: readFileSync(path.join(uiDir, f), 'utf8') }))
  return findIndependentNumbers(tokens, components)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const found = scanApp()
  for (const [key, { value, owners }] of [...found].sort((a, b) => a[0].localeCompare(b[0])))
    console.log(`${key} = ${value}   (${[...owners].join(', ')})`)
  console.log(`\n${found.size} 个独立数字决定 src/ui 里这些件的尺寸、圆角、字、阴影与透明度`)
}
