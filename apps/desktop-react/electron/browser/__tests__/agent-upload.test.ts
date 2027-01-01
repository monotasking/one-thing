import { describe, expect, it } from 'vitest'
import { uploadFiles, uploadMarkAttribute, type AgentDebugger, type AgentPageEval } from '../agent-upload.js'

type Listener = (event: unknown, method: string, params: unknown) => void

/** 调试器替身:按命令名答;点按钮时(带 userGesture 的那一下)按 `chooser` 决定弹不弹选文件窗口。 */
function fakeDebugger(answer: { element: 'file-one' | 'file-many' | 'button' | 'missing'; chooser?: { backendNodeId: number; mode: string } | null; attached?: boolean }) {
  const sent: string[] = []
  const listeners = new Set<Listener>()
  let attached = answer.attached ?? false
  const debug: AgentDebugger = {
    isAttached: () => attached,
    attach: () => { attached = true; sent.push('attach') },
    detach: () => { attached = false; sent.push('detach') },
    on: (_event, listener) => { listeners.add(listener) },
    removeListener: (_event, listener) => { listeners.delete(listener) },
    sendCommand: (method, params) => {
      const p = (params ?? {}) as Record<string, unknown>
      sent.push(method === 'DOM.setFileInputFiles' ? `${method} ${JSON.stringify(p.files)} ${'objectId' in p ? 'object' : `node${String(p.backendNodeId)}`}` : method)
      if (method === 'Runtime.evaluate') return Promise.resolve(answer.element === 'missing' ? { result: { type: 'object', subtype: 'null' } } : { result: { objectId: 'obj-1' } })
      if (method === 'Runtime.callFunctionOn' && p.userGesture !== true) {
        const kind = answer.element === 'file-one' ? 'one' : answer.element === 'file-many' ? 'many' : 'other'
        return Promise.resolve({ result: { value: kind } })
      }
      if (method === 'Runtime.callFunctionOn' && p.userGesture === true && answer.chooser) {
        const chooser = answer.chooser
        for (const listener of [...listeners]) listener({}, 'Page.fileChooserOpened', chooser)
      }
      return Promise.resolve({})
    },
  }
  return { debug, sent }
}

const log = { warn: () => undefined }

/** 隔离环境替身:记下跑过的脚本,按 `marks` 答挂没挂上一次性属性。 */
function fakePage(marks = true): AgentPageEval & { readonly scripts: string[] } {
  const scripts: string[] = []
  return { scripts, evaluate: (code) => { scripts.push(code); return Promise.resolve({ ok: true, value: marks }) } }
}

describe('upload 经调试协议交文件', () => {
  it('编号就是选文件的框:直接交给它;只收一个的只交第一个;用完摘掉调试器', async () => {
    const one = fakeDebugger({ element: 'file-one' })
    expect(await uploadFiles(one.debug, fakePage(), 'e1', ['/w/a.png', '/w/b.png'], log)).toBe('ok')
    expect(one.sent).toEqual(['attach', 'Runtime.evaluate', 'Runtime.callFunctionOn', 'DOM.setFileInputFiles ["/w/a.png"] object', 'detach'])
    const many = fakeDebugger({ element: 'file-many' })
    await uploadFiles(many.debug, fakePage(), 'e1', ['/w/a.png', '/w/b.png'], log)
    expect(many.sent).toContain('DOM.setFileInputFiles ["/w/a.png","/w/b.png"] object')
  })

  it('编号是「上传图片」按钮:拦下选文件窗口、点它、把文件交给弹出来的那一格,最后撤掉拦截', async () => {
    const { debug, sent } = fakeDebugger({ element: 'button', chooser: { backendNodeId: 42, mode: 'selectMultiple' } })
    expect(await uploadFiles(debug, fakePage(), 'e2', ['/w/a.png'], log)).toBe('ok')
    expect(sent).toEqual([
      'attach', 'Runtime.evaluate', 'Runtime.callFunctionOn', 'Page.enable', 'Page.setInterceptFileChooserDialog', 'Runtime.callFunctionOn',
      'DOM.setFileInputFiles ["/w/a.png"] node42', 'Page.setInterceptFileChooserDialog', 'detach',
    ])
  })

  it('点了没弹出选文件窗口答 no-chooser;找不到元素答 stale-ref;别人已经挂着调试器就不摘', async () => {
    const quiet = fakeDebugger({ element: 'button', chooser: null })
    expect(await uploadFiles(quiet.debug, fakePage(), 'e2', ['/w/a.png'], log, 5)).toBe('no-chooser')
    const missing = fakeDebugger({ element: 'missing' })
    expect(await uploadFiles(missing.debug, fakePage(), 'e9', ['/w/a.png'], log)).toBe('stale-ref')
    const shared = fakeDebugger({ element: 'file-one', attached: true })
    await uploadFiles(shared.debug, fakePage(), 'e1', ['/w/a.png'], log)
    expect(shared.sent).not.toContain('detach')
    expect(shared.sent).not.toContain('attach')
  })

  it('编号表在隔离环境里:先在那边挂一次性属性,调试协议按它找元素;挂不上就答 stale-ref,调试协议一条命令都不发', async () => {
    const page = fakePage()
    const { debug, sent } = fakeDebugger({ element: 'file-one' })
    const expressions: string[] = []
    const send = debug.sendCommand
    debug.sendCommand = (method, params) => {
      if (method === 'Runtime.evaluate') expressions.push(String((params as { expression?: unknown }).expression))
      return send(method, params)
    }
    expect(await uploadFiles(debug, page, 'e1', ['/w/a.png'], log)).toBe('ok')
    const attribute = /setAttribute\("(data-v-[0-9a-f]{8})"/.exec(page.scripts[0] ?? '')?.[1]
    expect(attribute).toBeDefined()
    expect(expressions[0]).toContain(`[${attribute ?? ''}]`)
    expect(expressions[0]).toContain('removeAttribute')
    expect(sent).toContain('Runtime.evaluate')

    const gone = fakeDebugger({ element: 'file-one' })
    expect(await uploadFiles(gone.debug, fakePage(false), 'e9', ['/w/a.png'], log)).toBe('stale-ref')
    expect(gone.sent).toEqual(['attach', 'detach'])
  })

  it('一次性属性名每次都换,长得像 Vue 自己挂的那种', () => {
    const a = uploadMarkAttribute()
    expect(a).toMatch(/^data-v-[0-9a-f]{8}$/)
    expect(uploadMarkAttribute()).not.toBe(a)
  })
})
