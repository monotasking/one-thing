import type { AnswerStage } from '@onething/contract/stages'
import { ToolDeniedError, type AnsweringCommand, type ExtensionTexts, type ShellCommandContext, type ShellCommandRequest, type ShellCommandResult } from '@onething/backend-next/extension'
import { EXTERNAL_API_TOOLS, type ExternalApiPages } from './external-api.js'
import type { ExternalFleet, FleetRow } from './external-fleet.js'
import { FILES_SHOWN } from './external-panel.js'

export const EXTERNAL_TEXT = 'external-status.md'
export const EXTENSION_ENABLE_ACTION = 'extension_enable'

const TAKEOVER_TITLES: { readonly [S in AnswerStage]: (id: string) => string } = {
  compact: (id) => `让扩展 ${id} 接管所有对话的历史压缩。长对话压缩成什么样、什么时候压,都由它决定`,
}

const replaceTitle = (id: string, targets: FleetRow['wantsToReplace']): string => `让扩展 ${id} 换掉自带的${targets.map(({ name }) => `「${name}」`).join('')}。自带的会停用,关掉 ${id} 它就回来`

export interface ExternalCommandDeps {
  readonly fleet: ExternalFleet
  readonly api: Pick<ExternalApiPages, 'page'>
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
    if (action === 'api' && rest.length === 0) return this.api(id, ctx.runId)
    if (action === 'reload' && rest.length === 0) return this.reload(id)
    if (id === undefined || rest.length > 0) return refused(this.usage())
    if (action === 'enable') return this.enable(id, ctx)
    if (action === 'disable') return this.disable(id)
    if (action === 'log') return printed(this.deps.fleet.outputOf(id) || `${id} has printed nothing.`)
    return refused(this.usage())
  }

  private api(name: string | undefined, runId: string): ShellCommandResult {
    const page = this.deps.api.page(name, runId)
    if (page !== null) return printed(page)
    return refused(name === EXTERNAL_API_TOOLS ? this.deps.texts.section(EXTERNAL_TEXT, 'no-tools') : `There is no page ${name}.\n\n${this.deps.api.page(undefined, runId)}`)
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
      if (!await this.agrees(ctx, await this.titleOf(id))) return refused(texts.section(EXTERNAL_TEXT, 'denied', { id }))
    }
    await fleet.enable(id)
    const replacing = (await this.rowOf(id))?.wantsToReplace ?? []
    if (replacing.length > 0 && await this.agrees(ctx, replaceTitle(id, replacing))) await fleet.allow(id, { stages: [], replaces: replacing.map((target) => target.id) })
    for (const stage of (await this.rowOf(id))?.wantsToTakeOver ?? []) {
      if (await this.agrees(ctx, TAKEOVER_TITLES[stage](id))) await fleet.allow(id, { stages: [stage], replaces: [] })
    }
    await this.deps.told()
    const row = await this.rowOf(id)
    if (row === undefined) return refused(`${id} was deleted.`)
    return isLoaded(row) ? printed(statusText(texts, row)) : refused(statusText(texts, row))
  }

  private async rowOf(id: string): Promise<FleetRow | undefined> {
    return (await this.deps.fleet.rows()).find((row) => row.id === id)
  }

  private async agrees(ctx: ShellCommandContext, title: string): Promise<boolean> {
    try {
      await ctx.sys.ask({ kind: EXTENSION_ENABLE_ACTION, title, waivable: false })
      return true
    } catch (err) {
      if (err instanceof ToolDeniedError) return false
      throw err
    }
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
    return rows.every(isLoaded) ? printed(text) : refused(text)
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

export function statusText(texts: Pick<ExtensionTexts, 'section'>, { id, state, problem, wantsToTakeOver, wantsToReplace }: FleetRow): string {
  const status = texts.section(EXTERNAL_TEXT, state, { id, ...(state === 'kept-old' || state === 'stopped' ? { problem: problem ?? 'unknown' } : {}) })
  const replacing = wantsToReplace.length === 0 ? [] : [texts.section(EXTERNAL_TEXT, 'not-replaced', { id, targets: wantsToReplace.map((target) => target.id).join(', ') })]
  return [status, ...replacing, ...wantsToTakeOver.map((stage) => texts.section(EXTERNAL_TEXT, `not-taken-over-${stage}`, { id }))].join('\n\n')
}

const isLoaded = ({ state }: FleetRow): boolean => state === 'running' || state === 'resting'

const printed = (text: string): ShellCommandResult => ({ stdout: `${text.trimEnd()}\n`, stderr: '', exitCode: 0 })
const refused = (text: string): ShellCommandResult => ({ stdout: '', stderr: `${text.trimEnd()}\n`, exitCode: 1 })
