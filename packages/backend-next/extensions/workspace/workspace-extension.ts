import os from 'node:os'
import path from 'node:path'
import { defineExtension } from '@onething/backend-next/extension'
import type { BackgroundCommandFact } from '@onething/contract/stages'

const PLATFORM_NAMES: Readonly<Record<string, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

export const PERMISSION_MODE_LINES = {
  normal: '普通模式:读文件、写工作目录不问;读 ~/.ssh 这类敏感目录、写工作目录以外要问;跑命令要问,用户放过的那类不问。',
  yolo: 'YOLO 模式:读写文件、跑命令都不问,直接做',
} as const

export const BACKGROUND_BLOCK_LIMIT = 10

export const BACKGROUND_COMMAND_CHARS = 80

export function backgroundLine(fact: BackgroundCommandFact): string {
  const command = fact.command.replace(/\s+/g, ' ').trim()
  const shown = command.length > BACKGROUND_COMMAND_CHARS ? `${command.slice(0, BACKGROUND_COMMAND_CHARS - 1)}…` : command
  return `#${fact.number}「${shown}」${backgroundState(fact)},进程号 ${fact.pid},输出 ${fact.outputFile}`
}

function backgroundState(fact: BackgroundCommandFact): string {
  if (!fact.running) return fact.signal === null ? `已退出(exit ${fact.exitCode})` : `已退出(signal ${fact.signal})`
  const minutes = fact.runningMinutes ?? 0
  if (minutes < 1) return '在跑不到 1 分钟'
  if (minutes < 60) return `在跑 ${minutes} 分钟`
  return `在跑 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

export function formatLocalDate(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function msUntilNextLocalMidnight(ms: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() - ms
}

export const workspaceExtension = defineExtension({
  manifest: {
    id: 'workspace',
    name: '工作区',
    version: '0.0.0',
    description: '环境块 workdir(路径、平台、shell)、permissions(这个会话现在是普通还是 YOLO 模式、各问不问;线程读的是项目的开关)、background(本会话的后台命令,一行一个:编号、命令截到 80 字、在跑多久或已退出与退出码、进程号、输出文件,最多最近 10 个,没有就不出)与 date(按天,过了本地午夜让环境重算):模型每轮知道自己在哪、能不能不问就动手、有哪些命令在后台跑、今天几号。workdir 与 permissions 只挂在有工作目录的会话上。',
  },
  activate(api) {
    const platform = PLATFORM_NAMES[os.platform()] ?? os.platform()
    const shell = path.basename(process.env.SHELL ?? 'sh')
    api.stages.transform('environment', (env) => ({
      promptTurn: [
        ...(env.workdir === null ? [] : [
          { key: 'workdir', text: `${env.workdir}(${platform},${shell})` },
          { key: 'permissions', text: env.yolo ? PERMISSION_MODE_LINES.yolo : PERMISSION_MODE_LINES.normal },
        ]),
        ...(env.background.length === 0 ? [] : [{ key: 'background', text: env.background.slice(-BACKGROUND_BLOCK_LIMIT).map(backgroundLine).join('\n') }]),
        { key: 'date', text: formatLocalDate(api.clock.now()) },
      ],
    }))
    const midnight = { cancel: () => {} }
    const schedule = (): void => {
      midnight.cancel = api.clock.setTimeout(() => {
        api.environment.invalidate()
        schedule()
      }, msUntilNextLocalMidnight(api.clock.now()) + 1)
    }
    schedule()
    api.onDispose(() => midnight.cancel())
  },
})
