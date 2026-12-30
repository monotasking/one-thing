import { existsSync, readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PIPE_FD = 3
const PROVIDED = /^(@onething\/extension-sdk|@onething\/contract\/[\w-]+|zod)$/
const PROVIDED_DIR = 'provided'
const here = path.dirname(fileURLToPath(import.meta.url))

function providedUrl(specifier: string): string | null {
  const file = path.join(here, PROVIDED_DIR, `${specifier}.mjs`)
  return existsSync(file) ? pathToFileURL(file).href : null
}

registerHooks({
  resolve(specifier, context, next) {
    if (PROVIDED.test(specifier)) {
      const url = providedUrl(specifier)
      return url === null ? next(specifier, { ...context, parentURL: import.meta.url }) : { url, format: 'module', shortCircuit: true }
    }
    try {
      return next(specifier, context)
    } catch (err) {
      if (!/^(\.|file:|\/)/.test(specifier)) throw err
      try {
        return next(`${specifier.replace(/\.js$/, '')}.ts`, context)
      } catch {
        throw err
      }
    }
  },
  load(url, context, next) {
    if (!url.startsWith('file:') || !/\.ts$/.test(url)) return next(url, context)
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform', sourceMap: true, sourceUrl: url }) }
  },
})

interface Definition {
  readonly manifest: { readonly id: string }
  activate(api: unknown): void | Promise<void>
}

function isDefinition(value: unknown): value is Definition {
  return typeof value === 'object' && value !== null && 'manifest' in value && 'activate' in value && typeof value.activate === 'function'
}

async function definitionIn(file: string, id: string): Promise<Definition> {
  const loaded = await importWithPlace(file) as Record<string, unknown>
  if (isDefinition(loaded.default)) return loaded.default
  const named = Object.values(loaded).filter(isDefinition).find((definition) => definition.manifest.id === id)
  if (named === undefined) throw new Error(`${path.basename(file)} 没有用 export default 交出 defineExtension(…)`)
  return named
}

async function importWithPlace(file: string): Promise<unknown> {
  try {
    return await import(pathToFileURL(file).href)
  } catch (err) {
    if (!(err instanceof Error) || (err as NodeJS.ErrnoException).code !== 'ERR_INVALID_TYPESCRIPT_SYNTAX') throw err
    const [place, ...rest] = (err.stack ?? '').split('\n')
    err.message = [place, ...rest.slice(0, Math.max(0, rest.findIndex((line) => line.trim() === '')))].join('\n').concat(`\n${err.message}`)
    throw err
  }
}

const [file, id, manifestInFull] = process.argv.slice(2)
process.title = `onething-extension ${id}`
const { ProtocolPeer, StreamMessageReader, StreamMessageWriter, serveExtension } = await import('./extension-sdk-host.js')
const socket = new net.Socket({ fd: PIPE_FD })
socket.once('close', () => { process.exit(0) })
socket.on('error', () => { process.exit(0) })
const peer = new ProtocolPeer({ reader: new StreamMessageReader(socket), writer: new StreamMessageWriter(socket) })
serveExtension(peer, async () => (await definitionIn(file, id)) as never, { manifestInFull: manifestInFull === 'in-full' })
peer.listen()
