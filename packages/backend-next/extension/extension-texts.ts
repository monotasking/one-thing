import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Logger } from '@onething/backend-next/logging'
import type { FileAccess } from './extension-files.js'

export const TEXTS_DIR_ENV = 'ONETHING_NEXT_TEXTS_DIR'
export const BUNDLED_TEXTS_DIR = 'backend-next-texts'

export type TextValues = Readonly<Record<string, string | number>>

export interface ExtensionTexts {
  get(name: string, values?: TextValues): string
  section(name: string, key: string, values?: TextValues): string
  sectionKeys(name: string): readonly string[]
}

export interface LoadedTexts extends ExtensionTexts {
  dispose(): void
}

export interface LoadTextsInput {
  readonly dir: string
  readonly names: readonly string[]
  readonly files: FileAccess
  readonly log: Logger
  readonly onChanged: () => void
}

export function defaultTextsRoot(moduleUrl: string = import.meta.url, env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env[TEXTS_DIR_ENV]
  if (fromEnv !== undefined && fromEnv !== '') return path.resolve(fromEnv)
  const here = path.dirname(fileURLToPath(moduleUrl))
  const bundled = path.join(here, BUNDLED_TEXTS_DIR)
  return existsSync(bundled) ? bundled : path.resolve(here, '..')
}

export function extensionTextsDir(root: string, extensionId: string): string {
  return path.join(root, 'extensions', extensionId)
}

export async function loadTexts(input: LoadTextsInput): Promise<LoadedTexts> {
  const current = new Map<string, string>()
  for (const name of input.names) {
    const file = path.join(input.dir, name)
    const text = await input.files.readText(file)
    if (text === null) throw new Error(`读不到文字文件 ${file}`)
    current.set(name, text.trimEnd())
  }
  const reload = async (name: string): Promise<void> => {
    const file = path.join(input.dir, name)
    const text = await input.files.readText(file)
    if (text === null) {
      input.log.warn('text file is unreadable, keeping the last version', { file })
      return
    }
    if (current.get(name) === text.trimEnd()) return
    current.set(name, text.trimEnd())
    input.log.info('text file reloaded', { file })
    input.onChanged()
  }
  const stops = input.names.map((name) => input.files.watch(path.join(input.dir, name), () => { void reload(name) }))
  const parsed = new Map<string, { readonly text: string; readonly sections: ReadonlyMap<string, string> }>()
  const textOf = (name: string): string => {
    const text = current.get(name)
    if (text === undefined) throw new Error(`清单的 texts 里没有 ${name}`)
    return text
  }
  const sectionsOf = (name: string): ReadonlyMap<string, string> => {
    const text = textOf(name)
    const cached = parsed.get(name)
    if (cached?.text === text) return cached.sections
    const sections = textSections(name, text)
    parsed.set(name, { text, sections })
    return sections
  }
  return {
    get(name, values) {
      const text = textOf(name)
      return values === undefined ? text : fillText(name, text, values)
    },
    section(name, key, values = {}) {
      const text = sectionsOf(name).get(key)
      if (text === undefined) throw new Error(`文字文件 ${name} 里没有「# ${key}」这一节`)
      return fillPlaceholders(`文字文件 ${name} 的「# ${key}」`, text, values).filled
    },
    sectionKeys(name) {
      return [...sectionsOf(name).keys()]
    },
    dispose() {
      for (const stop of stops) stop()
    },
  }
}

export function fillText(name: string, text: string, values: TextValues): string {
  const { filled, used } = fillPlaceholders(`文字文件 ${name}`, text, values)
  const unused = Object.keys(values).filter((key) => !used.has(key))
  if (unused.length > 0) throw new Error(`文字文件 ${name} 里没有 ${unused.map((key) => `{{${key}}}`).join('、')}`)
  return filled
}

function fillPlaceholders(where: string, text: string, values: TextValues): { readonly filled: string; readonly used: ReadonlySet<string> } {
  const used = new Set<string>()
  const filled = text.replace(/\{\{(\w+)\}\}/g, (_whole, key: string) => {
    if (!Object.hasOwn(values, key)) throw new Error(`${where} 里有 {{${key}}},调用方没给这个值`)
    used.add(key)
    return String(values[key])
  })
  return { filled, used }
}

export function textSections(name: string, text: string): ReadonlyMap<string, string> {
  const sections = new Map<string, string[]>()
  let current: string[] | null = null
  let fenced = false
  for (const line of text.split('\n')) {
    const fence = /^\s*(```|~~~)/.test(line)
    const heading = fenced || fence ? null : /^# (.+)$/.exec(line)
    if (fence) fenced = !fenced
    if (heading !== null) {
      const key = heading[1].trim()
      if (sections.has(key)) throw new Error(`文字文件 ${name} 里「# ${key}」出现了两次`)
      current = []
      sections.set(key, current)
    } else if (current !== null) {
      current.push(line)
    } else if (line.trim() !== '') {
      throw new Error(`文字文件 ${name} 在第一个「# 名字」标题之前有正文:${line.trim()}`)
    }
  }
  return new Map([...sections].map(([key, lines]) => [key, withoutBlankEdges(lines)]))
}

function withoutBlankEdges(lines: readonly string[]): string {
  const first = lines.findIndex((line) => line.trim() !== '')
  if (first < 0) return ''
  let last = lines.length - 1
  while (lines[last].trim() === '') last -= 1
  return lines.slice(first, last + 1).join('\n')
}
