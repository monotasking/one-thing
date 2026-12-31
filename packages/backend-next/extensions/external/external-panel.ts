import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { externalContract, type ExternalCard, type ExternalListing } from '@onething/contract/external'
import { invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import type { ExternalFleet, FleetRow } from './external-fleet.js'

export const EXTERNAL_CHANGED_SIGNAL = 'external.changed'
export const FILES_SHOWN = 12

export interface ExternalPanelDeps {
  readonly api: ExtensionApi
  readonly fleet: ExternalFleet
  readonly switchedOff: () => boolean
  readonly told: () => Promise<void>
}

export class ExternalPanel {
  private lastListing = ''

  constructor(private readonly deps: ExternalPanelDeps) {}

  async listing(): Promise<ExternalListing> {
    const { fleet } = this.deps
    const rows = await fleet.rows()
    return { dir: fleet.library.dir, switchedOff: this.deps.switchedOff(), extensions: await Promise.all(rows.map((row) => this.cardOf(row))) }
  }

  async announce(): Promise<void> {
    const listing = JSON.stringify(await this.listing())
    if (listing === this.lastListing) return
    this.lastListing = listing
    this.deps.api.signals.emit(EXTERNAL_CHANGED_SIGNAL, {})
  }

  mount(): void {
    const { commands, queries } = externalContract
    const routes = new Hono()
    routes.post('/api/external/list', zValidator('json', queries.list.input, invalidInput), async (c) => c.json(await this.listing()))
    routes.post('/api/external/output', zValidator('json', queries.output.input, invalidInput), (c) => c.json({ text: this.deps.fleet.outputOf(c.req.valid('json').id) }))
    routes.post('/api/external/setEnabled', zValidator('json', commands.setEnabled.input, invalidInput), async (c) => {
      const { id, enabled } = c.req.valid('json')
      await (enabled ? this.enable(id) : this.disable(id))
      return c.json(await this.afterwards())
    })
    routes.post('/api/external/reload', zValidator('json', commands.reload.input, invalidInput), async (c) => {
      const { id } = c.req.valid('json')
      this.requireSwitchedOn()
      if (!this.deps.fleet.isEnabled(id)) throw new ContractError('EXTERNAL_NOT_ENABLED', `扩展 ${id} 没有启用`)
      await this.deps.fleet.reload(id)
      return c.json(await this.afterwards())
    })
    routes.post('/api/external/allowTakeover', zValidator('json', commands.allowTakeover.input, invalidInput), async (c) => {
      const { id, stages, replaces } = c.req.valid('json')
      this.requireSwitchedOn()
      if (!this.deps.fleet.isEnabled(id)) throw new ContractError('EXTERNAL_NOT_ENABLED', `${id} 没有启用`)
      await this.deps.fleet.allow(id, { stages, replaces })
      return c.json(await this.afterwards())
    })
    routes.post('/api/external/setSecret', zValidator('json', commands.setSecret.input, invalidInput), async (c) => {
      const { id, name, value } = c.req.valid('json')
      await this.secretsWith(id, name).set(name, value)
      return c.json(await this.withNewSecret(id))
    })
    routes.post('/api/external/clearSecret', zValidator('json', commands.clearSecret.input, invalidInput), async (c) => {
      const { id, name } = c.req.valid('json')
      await this.secretsWith(id, name).delete(name)
      return c.json(await this.withNewSecret(id))
    })
    this.deps.api.http.mount(routes, [externalContract])
  }

  private async enable(id: string): Promise<void> {
    const { api, fleet } = this.deps
    this.requireSwitchedOn()
    if (!await fleet.library.has(id)) throw new ContractError('EXTERNAL_NOT_FOUND', `没有 ${fleet.library.folderOf(id)}/extension.ts`)
    if (!fleet.isEnabled(id) && api.extensions.has(id)) throw new ContractError('EXTERNAL_NAME_TAKEN', `${id} 是自带扩展的名字,给文件夹换个名字`)
    await fleet.enable(id)
  }

  private async disable(id: string): Promise<void> {
    if (this.deps.fleet.isEnabled(id)) await this.deps.fleet.disable(id)
  }

  private requireSwitchedOn(): void {
    if (this.deps.switchedOff()) throw new ContractError('EXTERNAL_SWITCHED_OFF', '这台机器上关掉了外部扩展')
  }

  private secretsWith(id: string, name: string): ExtensionApi['secrets'] {
    if (!(this.deps.fleet.faceOf(id)?.secrets ?? []).some((secret) => secret.name === name)) throw new ContractError('EXTERNAL_SECRET_UNKNOWN', `${id} 没有声明要用 ${name}`)
    return this.deps.api.extensions.secretsOf(id)
  }

  private async withNewSecret(id: string): Promise<ExternalListing> {
    if (this.deps.fleet.isEnabled(id) && !this.deps.switchedOff()) await this.deps.fleet.reload(id)
    return this.afterwards()
  }

  private async afterwards(): Promise<ExternalListing> {
    await this.deps.told()
    await this.announce()
    return this.listing()
  }

  private async cardOf({ id, state, version, problem, wantsToTakeOver, wantsToReplace }: FleetRow): Promise<ExternalCard> {
    const { api, fleet } = this.deps
    const face = fleet.faceOf(id)
    const secrets = api.extensions.secretsOf(id)
    const files = await fleet.library.filesIn(id)
    return {
      id, state, version, problem, wantsToTakeOver: [...wantsToTakeOver], wantsToReplace: [...wantsToReplace], name: face?.name ?? null, description: face?.description ?? null, folder: fleet.library.folderOf(id), files: files.slice(0, FILES_SHOWN), fileCount: files.length,
      secrets: await Promise.all((face?.secrets ?? []).map(async ({ name, title, description }) => ({ name, title: title ?? null, description: description ?? null, filled: await secrets.get(name) !== null }))),
    }
  }
}
