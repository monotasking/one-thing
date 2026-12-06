import path from 'node:path'
import { NOTICE_ATTACHMENT_MAX_BYTES } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import { FileTool, insideWorkdir } from '../toolkit-file-tool.js'
import { NO_WORKDIR_REFUSAL, type ToolContext } from '../toolkit-tool.js'

interface SendFileArgs {
  readonly path: string
  readonly caption: string | null
}

export class SendFileTool extends FileTool<SendFileArgs> {
  readonly id = 'send_file'
  readonly textFile = 'toolkit/tools/toolkit-tool-send-file.md'
  readonly textValues = { maxMb: NOTICE_ATTACHMENT_MAX_BYTES / 1024 / 1024 }
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string' }, caption: { type: 'string' } }, required: ['path'] }
  readonly effects = ['fs_read']
  protected readonly access = 'read'

  override refusal(workdir: string | null): string | null {
    return workdir === null ? NO_WORKDIR_REFUSAL : null
  }

  protected override resolve(workdir: string | null, relativeOrAbsolute: string): string {
    if (workdir === null) throw new Error(NO_WORKDIR_REFUSAL)
    const relative = insideWorkdir(workdir, relativeOrAbsolute)
    if (relative === null) throw this.argsError(`路径 ${relativeOrAbsolute} 在工作目录之外`)
    return path.join(path.resolve(workdir), relative)
  }

  parse(args: unknown): SendFileArgs {
    const caption = (args as Record<string, unknown> | null)?.caption
    if (caption !== undefined && typeof caption !== 'string') throw this.argsError('caption 要是字符串')
    return { path: this.requireString(args, 'path'), caption: caption === undefined || caption.length === 0 ? null : caption }
  }

  async run(args: SendFileArgs, ctx: ToolContext): Promise<ToolResultData> {
    const delivered = await ctx.deliver({ path: args.path, caption: args.caption })
    return { text: `已把 ${delivered.name}(${delivered.bytes} 字节)交给发起这一轮的人` }
  }
}

export const sendFileTool = new SendFileTool()
