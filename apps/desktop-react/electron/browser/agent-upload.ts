/**
 * agent 浏览器的 upload:把本地文件交给网页(12-31 用户拍定放开、不问;后端已核对文件在会话工作目录里)。
 *
 * 走 Chromium 调试协议(`webContents.debugger`),与自动化工具交文件同一条路:
 * - 编号指的就是选文件的框 → `DOM.setFileInputFiles` 直接交给它(框藏着也行);
 * - 编号指的是「上传图片」这类按钮 → 先拦下选文件窗口(`Page.setInterceptFileChooserDialog`),
 *   以一次可信的点击点它,等页面弹出选文件窗口(`Page.fileChooserOpened`),把文件交给那一格。
 * 系统的选文件窗口从头到尾不出现,用户的屏幕上什么都不弹。
 *
 * 零 electron import:调试器经 `AgentDebugger` 注入,单测用替身。
 */

import { elementScript } from './agent-page.js'

/** `webContents.debugger` 上用到的那几口。 */
export interface AgentDebugger {
  isAttached(): boolean
  attach(protocolVersion?: string): void
  detach(): void
  sendCommand(method: string, params?: object): Promise<unknown>
  on(event: 'message', listener: (event: unknown, method: string, params: unknown) => void): unknown
  removeListener(event: 'message', listener: (event: unknown, method: string, params: unknown) => void): unknown
}

export type AgentUploadOutcome = 'ok' | 'stale-ref' | 'no-chooser' | 'upload-failed'

/** 点了按钮之后最多等多久等页面弹出选文件窗口。 */
export const UPLOAD_CHOOSER_WAIT_MS = 5_000

const FILE_KIND = 'function () { return this.tagName === "INPUT" && String(this.type).toLowerCase() === "file" ? (this.multiple ? "many" : "one") : "other" }'
const CLICK_IT = 'function () { this.scrollIntoView({ block: "center", behavior: "instant" }); this.click(); return true }'

interface LogLike {
  warn(message: string, fields?: Record<string, unknown>, error?: unknown): void
}

export async function uploadFiles(debug: AgentDebugger, ref: string, files: readonly string[], log: LogLike, waitMs = UPLOAD_CHOOSER_WAIT_MS): Promise<AgentUploadOutcome> {
  let attachedHere = false
  try {
    if (!debug.isAttached()) {
      debug.attach('1.3')
      attachedHere = true
    }
  } catch (error) {
    log.warn('agent browser upload could not attach the debugger', {}, error)
    return 'upload-failed'
  }
  let intercepting = false
  try {
    const found = await debug.sendCommand('Runtime.evaluate', { expression: elementScript(ref), returnByValue: false }) as { result?: { objectId?: string; subtype?: string } }
    const objectId = found.result?.objectId
    if (objectId === undefined || found.result?.subtype === 'null') return 'stale-ref'
    const kind = await debug.sendCommand('Runtime.callFunctionOn', { objectId, functionDeclaration: FILE_KIND, returnByValue: true }) as { result?: { value?: unknown } }
    const fileKind = kind.result?.value
    if (fileKind === 'one' || fileKind === 'many') {
      await debug.sendCommand('DOM.setFileInputFiles', { objectId, files: fileKind === 'one' ? files.slice(0, 1) : [...files] })
      return 'ok'
    }
    await debug.sendCommand('Page.enable')
    await debug.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
    intercepting = true
    const opened = new Promise<{ readonly backendNodeId?: number; readonly mode?: string } | null>(resolve => {
      const onMessage = (_event: unknown, method: string, params: unknown): void => {
        if (method !== 'Page.fileChooserOpened') return
        done()
        resolve((params ?? {}) as { backendNodeId?: number; mode?: string })
      }
      const timer = setTimeout(() => { done(); resolve(null) }, waitMs)
      const done = (): void => {
        clearTimeout(timer)
        debug.removeListener('message', onMessage)
      }
      debug.on('message', onMessage)
    })
    await debug.sendCommand('Runtime.callFunctionOn', { objectId, functionDeclaration: CLICK_IT, userGesture: true, returnByValue: true })
    const chooser = await opened
    if (chooser === null || typeof chooser.backendNodeId !== 'number') return 'no-chooser'
    await debug.sendCommand('DOM.setFileInputFiles', { backendNodeId: chooser.backendNodeId, files: chooser.mode === 'selectSingle' ? files.slice(0, 1) : [...files] })
    return 'ok'
  } catch (error) {
    log.warn('agent browser upload failed', { ref }, error)
    return 'upload-failed'
  } finally {
    if (intercepting) await debug.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => undefined)
    if (attachedHere) {
      try { debug.detach() } catch { /* 页面已经没了 */ }
    }
  }
}
