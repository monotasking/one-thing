/**
 * 打开对话框从哪个目录开始。
 *
 * Electron 43 起,`dialog.showOpenDialog` 没给 `defaultPath` 时一律从「下载」目录(没有就是家目录)开始,
 * 系统也不再替 app 记上一次停在哪里(官方 breaking changes「Dialog methods default to Downloads
 * directory」:要旧行为,app 自己记、自己递 `defaultPath`)。于是这里替壳记一份:
 *
 *  - 调用方给了 `defaultPath`(比如自动化页的「工作目录」按钮递当前目录)→ 照用,不改;
 *  - 没给 → 用上一次选中那一项**所在的目录**(选文件夹也取它的上一级:下次打开看得到它的兄弟,
 *    和系统从前记住的那个位置一样);那个目录已经不在了就不递,回到 Electron 的缺省;
 *  - 用户取消不更新。
 *
 * 记在 userData 的 `dialog-directory.json`,所以重开 app 也接得上。零 electron import,vitest 里量得到。
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export interface DialogDirectoryMemory {
  /** 这一次该递给对话框的 `defaultPath`;`undefined` = 不递。 */
  defaultPathFor(requested: string | undefined): string | undefined
  /** 对话框答完之后调。 */
  remember(result: { readonly canceled: boolean; readonly filePaths: readonly string[] }): void
}

export function createDialogDirectoryMemory(file: string): DialogDirectoryMemory {
  let remembered = readRemembered(file)
  return {
    defaultPathFor(requested) {
      if (requested !== undefined) return requested
      return remembered !== undefined && isDirectory(remembered) ? remembered : undefined
    },
    remember(result) {
      const first = result.filePaths[0]
      if (result.canceled || !first) return
      const directory = path.dirname(first)
      if (directory === remembered) return
      remembered = directory
      try {
        writeFileSync(file, JSON.stringify({ directory }))
      } catch {
        // 写不下只是下次重开 app 记不住,这一程照样记在内存里。
      }
    },
  }
}

function isDirectory(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isDirectory()
  } catch {
    return false
  }
}

function readRemembered(file: string): string | undefined {
  try {
    const { directory } = JSON.parse(readFileSync(file, 'utf8')) as { directory?: unknown }
    return typeof directory === 'string' && path.isAbsolute(directory) ? directory : undefined
  } catch {
    return undefined
  }
}
