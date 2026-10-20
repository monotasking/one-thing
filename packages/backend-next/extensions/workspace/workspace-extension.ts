import os from 'node:os'
import path from 'node:path'
import { defineExtension } from '@onething/backend-next/extension'

const PLATFORM_NAMES: Readonly<Record<string, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

export const PERMISSION_MODE_LINES = {
  normal: '普通模式:读文件不问(~/.ssh 这类敏感目录除外);写工作目录不问,写别处要问一次;命令在沙箱里跑、不问(沙箱里只能写工作目录、本会话临时目录与工具缓存),要出沙箱就给 bash 带 outsideSandbox 与 reason,会问一次',
  normalWithoutSandbox: '普通模式:读文件不问(~/.ssh 这类敏感目录除外);写工作目录不问,写别处要问一次;本机没有沙箱,命令每条都问',
  yolo: 'YOLO 模式:读写文件、跑命令都不问,直接做',
} as const

function permissionModeLine(env: { readonly yolo: boolean; readonly sandbox: boolean }): string {
  if (env.yolo) return PERMISSION_MODE_LINES.yolo
  return env.sandbox ? PERMISSION_MODE_LINES.normal : PERMISSION_MODE_LINES.normalWithoutSandbox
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
    description: '环境块 workdir(路径、平台、shell)、permissions(这个会话现在是普通还是 YOLO 模式、各问不问,普通模式下命令在不在沙箱里跑;线程读的是项目的开关)与 date(按天,过了本地午夜让环境重算):模型每轮知道自己在哪、能不能不问就动手、今天几号。workdir 与 permissions 只挂在有工作目录的会话上。',
  },
  activate(api) {
    const platform = PLATFORM_NAMES[os.platform()] ?? os.platform()
    const shell = path.basename(process.env.SHELL ?? 'sh')
    api.stages.transform('environment', (env) => ({
      promptTurn: [
        ...(env.workdir === null ? [] : [
          { key: 'workdir', text: `${env.workdir}(${platform},${shell})` },
          { key: 'permissions', text: permissionModeLine(env) },
        ]),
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
