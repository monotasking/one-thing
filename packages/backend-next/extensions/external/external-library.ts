import path from 'node:path'
import { fingerprintOf, type ExtensionApi, type FileAccess } from '@onething/backend-next/extension'

export const EXTENSION_FILE = 'extension.ts'
export const PACKAGES_DIR = 'node_modules'

const EXTENSIONS_FOLDER = 'extensions'
const SETTLE_MS = 300
const FOLDER_ID = /^[a-z][a-z0-9-]*$/

export class ExternalLibrary {
  readonly dir: string
  private readonly files: FileAccess
  private watched = new Map<string, () => void>()
  private cancelSettling: () => void = () => undefined

  constructor(private readonly api: Pick<ExtensionApi, 'backend' | 'files' | 'clock'>, private readonly onChange: () => void) {
    this.dir = path.join(api.backend.storeRoot, EXTENSIONS_FOLDER)
    this.files = api.files
  }

  async prepare(): Promise<void> {
    if (await this.files.stat(this.dir) === null) await this.files.makeFreshDir(this.api.backend.storeRoot, EXTENSIONS_FOLDER)
  }

  folderOf(id: string): string {
    return path.join(this.dir, id)
  }

  async ids(): Promise<string[]> {
    const entries = await this.files.list(this.dir) ?? []
    const found = await Promise.all(entries.map(async ({ name }) => (FOLDER_ID.test(name) && await this.has(name) ? [name] : [])))
    return found.flat().sort()
  }

  async has(id: string): Promise<boolean> {
    return FOLDER_ID.test(id) && (await this.files.stat(path.join(this.folderOf(id), EXTENSION_FILE)))?.kind === 'file'
  }

  fingerprint(id: string): Promise<string | null> {
    return fingerprintOf(this.files, this.folderOf(id))
  }

  async filesIn(id: string): Promise<string[]> {
    const home = this.folderOf(id)
    return (await this.walk(home)).files.map((file) => path.relative(home, file)).sort()
  }

  async watch(): Promise<void> {
    const wanted = new Set([this.dir, ...(await Promise.all((await this.ids()).map((id) => this.walk(this.folderOf(id))))).flatMap(({ dirs }) => dirs)])
    for (const [dir, stop] of this.watched) {
      if (wanted.has(dir)) continue
      stop()
      this.watched.delete(dir)
    }
    for (const dir of wanted) {
      if (!this.watched.has(dir)) this.watched.set(dir, this.files.watchDir(dir, () => { this.settle() }))
    }
  }

  close(): void {
    this.cancelSettling()
    for (const stop of this.watched.values()) stop()
    this.watched = new Map()
  }

  private settle(): void {
    this.cancelSettling()
    this.cancelSettling = this.api.clock.setTimeout(this.onChange, SETTLE_MS)
  }

  private async walk(home: string): Promise<{ readonly dirs: string[]; readonly files: string[] }> {
    const [dirs, files, waiting] = [[] as string[], [] as string[], [home]]
    for (let dir = waiting.pop(); dir !== undefined; dir = waiting.pop()) {
      dirs.push(dir)
      for (const { name, kind } of await this.files.list(dir) ?? []) {
        if (name.startsWith('.') || name === PACKAGES_DIR) continue
        if (kind === 'directory') waiting.push(path.join(dir, name))
        else files.push(path.join(dir, name))
      }
    }
    return { dirs, files }
  }
}
