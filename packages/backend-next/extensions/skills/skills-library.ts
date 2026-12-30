import type { SkillScope } from '@onething/contract/skills'
import type { ExtensionApi, FileAccess } from '@onething/backend-next/extension'
import { EMPTY_SCAN, catalogOf, scanScope, skillRootsUnder, type ScopeScan, type SkillCatalog, type WatchKind } from './skills-scan.js'

export interface SkillLibraryDeps {
  readonly files: FileAccess
  readonly ownDirs: readonly string[]
  readonly builtinDir: string
  readonly home: string
  readonly log: ExtensionApi['log']
  readonly onChange: () => void
}

const OWN_SCOPE = Symbol('onething')
const USER_SCOPE = Symbol('user')
const BUILTIN_SCOPE = Symbol('builtin')

type ScanKey = typeof OWN_SCOPE | typeof USER_SCOPE | typeof BUILTIN_SCOPE | string

export class SkillLibrary {
  private readonly scans = new Map<ScanKey, ScopeScan>()
  private readonly scanning = new Map<ScanKey, Promise<void>>()
  private readonly dirty = new Set<ScanKey>()
  private readonly watches = new Map<ScanKey, Map<string, () => void>>()
  private readonly reported = new Set<string>()

  constructor(private readonly deps: SkillLibraryDeps) {}

  async start(): Promise<void> {
    await Promise.all([this.rescan(OWN_SCOPE), this.rescan(USER_SCOPE), this.rescan(BUILTIN_SCOPE)])
  }

  rescanOwn(): Promise<void> {
    return this.rescan(OWN_SCOPE)
  }

  track(workdir: string): void {
    if (!this.scans.has(workdir) && !this.scanning.has(workdir)) void this.rescan(workdir)
  }

  async ready(workdir: string | null): Promise<void> {
    if (workdir !== null) this.track(workdir)
    await Promise.all([this.scanning.get(OWN_SCOPE), this.scanning.get(USER_SCOPE), workdir === null ? undefined : this.scanning.get(workdir)])
  }

  catalog(workdir: string | null): SkillCatalog {
    return catalogOf(this.scans.get(OWN_SCOPE) ?? EMPTY_SCAN, this.scans.get(USER_SCOPE) ?? EMPTY_SCAN, this.scans.get(BUILTIN_SCOPE) ?? EMPTY_SCAN, workdir === null ? null : this.scans.get(workdir) ?? null)
  }

  async refresh(workdir: string | null): Promise<void> {
    const keys = new Set<ScanKey>([OWN_SCOPE, USER_SCOPE, ...this.scans.keys(), ...(workdir === null ? [] : [workdir])])
    await Promise.all([...keys].map((key) => this.rescan(key)))
  }

  close(): void {
    for (const armed of this.watches.values()) for (const stop of armed.values()) stop()
    this.watches.clear()
  }

  private rescan(key: ScanKey): Promise<void> {
    const running = this.scanning.get(key)
    if (running !== undefined) {
      this.dirty.add(key)
      return running
    }
    this.dirty.delete(key)
    const run = this.scanOnce(key)
      .catch((err: unknown) => { this.deps.log.warn('skills scan failed', { scope: typeof key === 'string' ? key : scopeOf(key), err }) })
      .then(() => {
        this.scanning.delete(key)
        return this.dirty.has(key) ? this.rescan(key) : undefined
      })
    this.scanning.set(key, run)
    return run
  }

  private async scanOnce(key: ScanKey): Promise<void> {
    const scan = await scanScope(this.deps.files, scopeOf(key), this.rootsOf(key), (target, kind) => { this.arm(key, target, kind) })
    const before = this.scans.get(key)
    this.scans.set(key, scan)
    this.disarmUnwatched(key, scan)
    this.report(scan)
    if (before === undefined || JSON.stringify(before) !== JSON.stringify(scan)) this.deps.onChange()
  }

  private rootsOf(key: ScanKey): readonly string[] {
    if (key === OWN_SCOPE) return this.deps.ownDirs
    if (key === BUILTIN_SCOPE) return [this.deps.builtinDir]
    return skillRootsUnder(typeof key === 'string' ? key : this.deps.home)
  }

  private arm(key: ScanKey, target: string, kind: WatchKind): void {
    const armed = this.watchesOf(key)
    if (armed.has(target)) return
    const rescan = (): void => { void this.rescan(key) }
    armed.set(target, kind === 'directory' ? this.deps.files.watchDir(target, rescan) : this.deps.files.watch(target, rescan))
  }

  private disarmUnwatched(key: ScanKey, scan: ScopeScan): void {
    const armed = this.watchesOf(key)
    const wanted = new Set(scan.watched)
    for (const [target, stop] of armed) {
      if (wanted.has(target)) continue
      stop()
      armed.delete(target)
    }
  }

  private watchesOf(key: ScanKey): Map<string, () => void> {
    const existing = this.watches.get(key)
    if (existing !== undefined) return existing
    const created = new Map<string, () => void>()
    this.watches.set(key, created)
    return created
  }

  private report(scan: ScopeScan): void {
    for (const problem of scan.problems) {
      const id = `${problem.location}\n${problem.message}`
      if (this.reported.has(id)) continue
      this.reported.add(id)
      this.deps.log.warn('skill problem', { location: problem.location, level: problem.level, problem: problem.message })
    }
  }
}

function scopeOf(key: ScanKey): SkillScope {
  if (typeof key === 'string') return 'project'
  if (key === BUILTIN_SCOPE) return 'builtin'
  return key === OWN_SCOPE ? 'onething' : 'user'
}
