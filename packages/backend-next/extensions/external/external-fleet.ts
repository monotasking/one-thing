import path from 'node:path'
import type { AnswerStage } from '@onething/contract/stages'
import type { ExtensionApi, LaunchedExtension } from '@onething/backend-next/extension'
import { EnabledBook, type Face, type Permitted } from './external-enabled.js'
import { EXTENSION_FILE, ExternalLibrary, PACKAGES_DIR } from './external-library.js'

export const CRASH_WINDOW_MS = 60_000
export const CRASHES_ALLOWED = 3

const VERSION_CHARS = 16
const UNREADABLE = '文件夹里的文件太多(超过 500 个或 20MB),或者有指向目录的符号链接'

interface Running {
  readonly launched: LaunchedExtension
  readonly version: string
}

interface Member {
  running: Running | null
  tried: string | null
  problem: string | null
  asksToReplace: LaunchedExtension['replaces']
  crashes: number[]
  output: () => string
}

export interface FleetRow {
  readonly id: string
  readonly state: 'not-enabled' | 'running' | 'resting' | 'kept-old' | 'stopped'
  readonly version: string | null
  readonly problem: string | null
  readonly wantsToTakeOver: readonly AnswerStage[]
  readonly wantsToReplace: LaunchedExtension['replaces']
}

export class ExternalFleet {
  readonly library: ExternalLibrary
  private readonly enabled: EnabledBook
  private readonly members = new Map<string, Member>()
  private work: Promise<unknown> = Promise.resolve()
  private closed = false

  constructor(private readonly api: ExtensionApi, private readonly onChange: () => void, private readonly onStopped: (id: string, problem: string) => void, private readonly onSettled: () => void) {
    this.enabled = new EnabledBook(api)
    this.library = new ExternalLibrary(api, () => {
      this.refresh().then(onChange).catch((err: unknown) => { api.log.warn('extensions could not be refreshed', { err }) })
    })
  }

  start(): Promise<void> {
    return this.inOrder(async () => {
      await this.library.prepare()
      await this.enabled.read()
      await this.refreshNow(true)
    })
  }

  refresh(): Promise<void> {
    return this.inOrder(() => this.refreshNow())
  }

  faceOf(id: string): Face | null {
    return this.enabled.faceOf(id)
  }

  isEnabled(id: string): boolean {
    return this.enabled.has(id)
  }

  enable(id: string): Promise<void> {
    return this.startAnew([id])
  }

  allow(id: string, permitted: Permitted): Promise<void> {
    return this.inOrder(async () => {
      await this.enabled.allow(id, permitted)
      if (permitted.replaces.length === 0) return
      this.memberOf(id).tried = null
      await this.refreshNow()
    })
  }

  reload(id?: string): Promise<void> {
    return this.startAnew(id === undefined ? this.enabled.ids().filter((other) => this.enabled.stoppedOf(other)?.yielded !== true) : [id])
  }

  private startAnew(ids: readonly string[]): Promise<void> {
    return this.inOrder(async () => {
      for (const id of ids) {
        await this.enabled.put(id, null)
        this.memberOf(id).tried = null
      }
      await this.refreshNow()
    })
  }

  async wakeProvider(providerId: string): Promise<void> {
    const chosen = [...this.members.values()].flatMap(({ running }) => (running?.launched.manifest.provides?.provider.id === providerId ? [running.launched] : []))
    for (const launched of chosen) (await launched.hold())()
  }

  disable(id: string): Promise<void> {
    return this.inOrder(() => this.forget(id))
  }

  async rows(): Promise<FleetRow[]> {
    const ids = await this.library.ids()
    return ids.map((id) => this.rowOf(id))
  }

  outputOf(id: string): string {
    return this.members.get(id)?.output() ?? ''
  }

  async close(): Promise<void> {
    this.closed = true
    this.library.close()
    await this.inOrder(async () => { await Promise.all([...this.members.values()].map(({ running }) => running?.launched.stop())) })
  }

  private rowOf(id: string): FleetRow {
    if (!this.enabled.has(id)) return { id, state: 'not-enabled', version: null, problem: null, wantsToTakeOver: [], wantsToReplace: [] }
    const member = this.members.get(id)
    const problem = member?.problem ?? this.enabled.stoppedOf(id)?.reason ?? null
    const state = problem === null && member?.running ? (member.running.launched.isRunning() ? 'running' : 'resting') : member?.running ? 'kept-old' : 'stopped'
    return { id, state, version: member?.tried ?? null, problem, wantsToTakeOver: member?.running?.launched.takesOver().filter((stage) => !this.enabled.mayTakeOver(id, stage)) ?? [], wantsToReplace: member?.asksToReplace ?? [] }
  }

  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const done = this.work.then(work)
    this.work = done.catch(() => undefined).then(() => { if (!this.closed) this.onSettled() })
    return done
  }

  private async refreshNow(remembered = false): Promise<void> {
    if (this.closed) return
    await Promise.all(this.enabled.known().map(async (id) => {
      if (!await this.library.has(id)) {
        await this.forget(id)
        await this.enabled.erase(id)
      } else if (this.enabled.has(id)) await this.bringUp(id, remembered)
    }))
    await this.library.watch()
  }

  private async forget(id: string): Promise<void> {
    const member = this.members.get(id)
    this.members.delete(id)
    await this.enabled.remove(id)
    await member?.running?.launched.stop()
    await this.api.storage.remove('derived', id)
  }

  private async bringUp(id: string, remembered: boolean): Promise<void> {
    const version = (await this.library.fingerprint(id))?.slice(0, VERSION_CHARS) ?? null
    const stopped = this.enabled.stoppedOf(id)
    const member = this.memberOf(id)
    if (stopped !== null && (stopped.yielded === true || stopped.fingerprint === version)) return
    if (member.tried !== null && member.tried === version) return
    if (stopped !== null) await this.enabled.put(id, null)
    member.crashes = []
    if (version === null) {
      member.problem = UNREADABLE
      return
    }
    member.tried = version
    await this.api.storage.ensureDir('derived', id)
    await this.api.files.snapshotDir(this.library.folderOf(id), await this.versionDir(id, version), [PACKAGES_DIR])
    member.problem = await this.replace(id, member, version, remembered)
    await this.sweep(id, member.running?.version ?? null)
  }

  private async replace(id: string, member: Member, version: string, remembered = false): Promise<string | null> {
    const next = await this.launch(id, version, remembered)
    member.asksToReplace = []
    if (typeof next === 'string') return next
    const { name, description, secrets = [] } = next.manifest
    await this.enabled.meet(id, { name, description, secrets: [...secrets], ...(next.manifest.provides === undefined ? {} : { resting: { version, manifest: next.onWire } }) })
    member.asksToReplace = next.replaces.filter((target) => !this.enabled.mayReplace(id, target.id))
    if (member.asksToReplace.length > 0) {
      await next.stop()
      return `要换掉自带的${namesOf(member.asksToReplace)},还没有得到用户允许`
    }
    const previous = member.running
    member.running = null
    await previous?.launched.stop()
    try {
      await next.install()
      this.adopt(id, member, { launched: next, version })
      await this.yieldTo(id, next)
      return null
    } catch (err) {
      await next.stop()
      if (previous !== null) await this.revive(id, member, previous.version)
      return this.atHome(id, messageOf(err))
    }
  }

  private async yieldTo(id: string, { manifest: { name }, replaces }: LaunchedExtension): Promise<void> {
    for (const [other, member] of this.members) {
      const shared = member.running?.launched.replaces.filter((target) => replaces.some((taken) => taken.id === target.id)) ?? []
      if (other === id || shared.length === 0) continue
      const { running } = member
      member.running = null
      await running?.launched.stop()
      member.problem = `它和 ${name} 都要换掉自带的${namesOf(shared)},后启用的 ${name} 生效。想换回来,重新启用这一只`
      await this.enabled.put(other, { fingerprint: member.tried, reason: member.problem, yielded: true })
    }
  }

  private async revive(id: string, member: Member, version: string): Promise<void> {
    const launched = await this.launch(id, version)
    if (typeof launched === 'string') return
    try {
      await launched.install()
      this.adopt(id, member, { launched, version })
    } catch (err) {
      await launched.stop()
      this.api.log.warn('previous version of the extension did not come back', { ext: id, err })
    }
  }

  private async launch(id: string, version: string, remembered = false): Promise<LaunchedExtension | string> {
    const resting = this.enabled.faceOf(id)?.resting
    try {
      return await this.api.extensions.launch({ id, onChange: this.onSettled, ...(remembered && resting?.version === version ? { known: resting.manifest } : {}), seat: this.enabled.seatOf(id), mayTakeOver: (stage) => this.enabled.mayTakeOver(id, stage), file: path.join(await this.versionDir(id, version), EXTENSION_FILE) })
    } catch (err) {
      return this.atHome(id, messageOf(err))
    }
  }

  private adopt(id: string, member: Member, running: Running): void {
    member.running = running
    member.output = () => this.atHome(id, running.launched.output())
    void running.launched.ended.then(({ reason, asked }) => {
      const fault = running.launched.fault()
      if (asked && fault === null) return
      return this.inOrder(() => this.ended(id, member, running, fault, reason)).then(this.onChange)
    }).catch((err: unknown) => { this.api.log.warn('ended extension could not be handled', { ext: id, err }) })
  }

  private async ended(id: string, member: Member, running: Running, fault: string | null, reason: string): Promise<void> {
    if (this.closed || member.running !== running) return
    this.api.log.warn('extension ended', { ext: id, reason: fault ?? reason })
    const now = this.api.clock.now()
    member.crashes = [...member.crashes.filter((at) => now - at < CRASH_WINDOW_MS), now]
    const ending = this.atHome(id, reason)
    const problem = fault ?? (member.crashes.length < CRASHES_ALLOWED ? await this.replace(id, member, running.version) : `一分钟里退出了 ${CRASHES_ALLOWED} 次,不再重起。最后一次:${ending}`)
    if (problem === null) return
    if (member.running === running) member.running = null
    await running.launched.stop()
    member.problem = problem
    await this.enabled.put(id, { fingerprint: member.tried, reason: problem })
    this.onStopped(id, problem)
  }

  private memberOf(id: string): Member {
    const existing = this.members.get(id)
    if (existing !== undefined) return existing
    const member: Member = { running: null, tried: null, problem: null, asksToReplace: [], crashes: [], output: () => '' }
    this.members.set(id, member)
    return member
  }

  private atHome(id: string, text: string): string {
    return text.replaceAll(new RegExp(`${literally(path.join(this.api.storage.dir('derived'), id))}/[0-9a-f]{${VERSION_CHARS}}`, 'g'), this.library.folderOf(id))
  }

  private async versionDir(id: string, version: string): Promise<string> {
    return path.join(await this.api.storage.ensureDir('derived', id), version)
  }

  private async sweep(id: string, keep: string | null): Promise<void> {
    for (const { name } of await this.api.files.list(await this.api.storage.ensureDir('derived', id)) ?? []) {
      if (name !== keep) await this.api.storage.remove('derived', `${id}/${name}`)
    }
  }
}

const namesOf = (targets: LaunchedExtension['replaces']): string => targets.map(({ name }) => `「${name}」`).join('')

function literally(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
