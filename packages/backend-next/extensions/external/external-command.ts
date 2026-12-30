import { ToolDeniedError, type AnsweringCommand, type ExtensionTexts, type ShellCommandContext, type ShellCommandRequest, type ShellCommandResult } from '@onething/backend-next/extension'
import type { ExternalFleet, FleetRow } from './external-fleet.js'
import { FILES_SHOWN } from './external-panel.js'

export const EXTERNAL_TEXT = 'external-status.md'
export const EXTENSION_ENABLE_ACTION = 'extension_enable'

export interface ExternalCommandDeps {
  readonly fleet: ExternalFleet
  readonly texts: Pick<ExtensionTexts, 'section'>
  readonly switchedOff: () => string | null
  readonly taken: (id: string) => boolean
  readonly told: () => Promise<void>
}

export class ExternalCommand implements AnsweringCommand {
  readonly name = 'extension'

  constructor(private readonly deps: ExternalCommandDeps) {}

  async run({ args: [action, id, ...rest] }: ShellCommandRequest, ctx: ShellCommandContext): Promise<ShellCommandResult> {
    if (action === undefined || action === '--help' || action === '-h' || action === 'help') return printed(this.usage())
    if (action === 'list' && id === undefined) return printed(this.deps.switchedOff() ?? await this.list())
    if (action === 'reload' && rest.length === 0) return this.reload(id)
    if (id === undefined || rest.length > 0) return refused(this.usage())
    if (action === 'enable') return this.enable(id, ctx)
    if (action === 'disable') return this.disable(id)
    if (action === 'log') return printed(this.deps.fleet.outputOf(id) || `${id} has printed nothing.`)
    return refused(this.usage())
  }

  private usage(): string {
    return this.deps.texts.section(EXTERNAL_TEXT, 'intro', { dir: this.deps.fleet.library.dir })
  }

  private async list(): Promise<string> {
    const rows = await this.deps.fleet.rows()
    return rows.length === 0 ? `No extensions in ${this.deps.fleet.library.dir}` : rows.map((row) => statusText(this.deps.texts, row)).join('\n\n')
  }

  private async enable(id: string, ctx: ShellCommandContext): Promise<ShellCommandResult> {
    const { fleet, texts } = this.deps
    const off = this.deps.switchedOff()
    if (off !== null) return refused(off)
    if (!await fleet.library.has(id)) return refused(`There is no ${fleet.library.folderOf(id)}/extension.ts. A folder name has lowercase letters, digits and hyphens, and starts with a letter.`)
    if (!fleet.isEnabled(id)) {
      if (this.deps.taken(id)) return refused(`${id} is the name of a built-in extension. Rename the folder.`)
      try {
        await ctx.sys.ask({ kind: EXTENSION_ENABLE_ACTION, title: await this.titleOf(id), waivable: false })
      } catch (err) {
        if (err instanceof ToolDeniedError) return refused(texts.section(EXTERNAL_TEXT, 'denied', { id }))
        throw err
      }
    }
    await fleet.enable(id)
    await this.deps.told()
    const row = (await fleet.rows()).find((candidate) => candidate.id === id)
    if (row === undefined) return refused(`${id} was deleted.`)
    return row.state === 'running' ? printed(statusText(texts, row)) : refused(statusText(texts, row))
  }

  private async reload(id: string | undefined): Promise<ShellCommandResult> {
    const { fleet } = this.deps
    const off = this.deps.switchedOff()
    if (off !== null) return refused(off)
    if (id !== undefined && !fleet.isEnabled(id)) return refused(`${id} is not enabled.`)
    await fleet.reload(id)
    await this.deps.told()
    const rows = (await fleet.rows()).filter((row) => (id === undefined ? row.state !== 'not-enabled' : row.id === id))
    if (rows.length === 0) return id === undefined ? printed('No extension is enabled.') : refused(`${id} was deleted.`)
    const text = rows.map((row) => statusText(this.deps.texts, row)).join('\n\n')
    return rows.every((row) => row.state === 'running') ? printed(text) : refused(text)
  }

  private async disable(id: string): Promise<ShellCommandResult> {
    if (!this.deps.fleet.isEnabled(id)) return refused(`${id} is not enabled.`)
    await this.deps.fleet.disable(id)
    await this.deps.told()
    return printed(this.deps.texts.section(EXTERNAL_TEXT, 'disabled', { id }))
  }

  private async titleOf(id: string): Promise<string> {
    const files = await this.deps.fleet.library.filesIn(id)
    const more = files.length > FILES_SHOWN ? ` 等 ${files.length} 个文件` : ''
    return `启用扩展 ${id}(${files.slice(0, FILES_SHOWN).join('、')}${more})。它会在后台自动运行,能读你的文件和密钥,能改发给模型的内容`
  }
}

export function statusText(texts: Pick<ExtensionTexts, 'section'>, { id, state, problem }: FleetRow): string {
  return texts.section(EXTERNAL_TEXT, state, { id, ...(state === 'kept-old' || state === 'stopped' ? { problem: problem ?? 'unknown' } : {}) })
}

const printed = (text: string): ShellCommandResult => ({ stdout: `${text.trimEnd()}\n`, stderr: '', exitCode: 0 })
const refused = (text: string): ShellCommandResult => ({ stdout: '', stderr: `${text.trimEnd()}\n`, exitCode: 1 })
