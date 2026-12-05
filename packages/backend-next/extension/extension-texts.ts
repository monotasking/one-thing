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
  return {
    get(name, values) {
      const text = current.get(name)
      if (text === undefined) throw new Error(`清单的 texts 里没有 ${name}`)
      return values === undefined ? text : fillText(name, text, values)
    },
    dispose() {
      for (const stop of stops) stop()
    },
  }
}

export function fillText(name: string, text: string, values: TextValues): string {
  const used = new Set<string>()
  const filled = text.replace(/\{\{(\w+)\}\}/g, (_whole, key: string) => {
    if (!Object.hasOwn(values, key)) throw new Error(`文字文件 ${name} 里有 {{${key}}},调用方没给这个值`)
    used.add(key)
    return String(values[key])
  })
  const unused = Object.keys(values).filter((key) => !used.has(key))
  if (unused.length > 0) throw new Error(`文字文件 ${name} 里没有 ${unused.map((key) => `{{${key}}}`).join('、')}`)
  return filled
}
