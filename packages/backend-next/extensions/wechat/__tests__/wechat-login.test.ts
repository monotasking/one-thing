import { describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import type { IlinkQrcodeStatus } from '../wechat-ilink.js'
import { WechatLoginFlow, statusStep, type WechatGrant } from '../wechat-login.js'
import { startFakeIlink } from './wechat-fake-ilink.js'

const status = (fields: Partial<IlinkQrcodeStatus>): IlinkQrcodeStatus => ({ status: 'wait', botToken: null, baseUrl: null, botId: null, userId: null, redirectHost: null, ...fields })
const free = { base: 'https://ilinkai.weixin.qq.com', pinned: false }
const pinned = { base: 'http://127.0.0.1:9', pinned: true }

describe('扫码状态 statusStep', () => {
  it('confirmed 带令牌:用 iLink 给的 baseurl(没给就用当前轮询的地址);改道到本机假 iLink 时一律用改道的地址', () => {
    expect(statusStep(status({ status: 'confirmed', botToken: 't', baseUrl: 'https://idc.example', botId: 'b', userId: 'u' }), free.base, free)).toEqual({ kind: 'confirmed', grant: { botToken: 't', base: 'https://idc.example', botId: 'b', userId: 'u' } })
    expect(statusStep(status({ status: 'confirmed', botToken: 't' }), 'https://polled.example', free)).toMatchObject({ grant: { base: 'https://polled.example' } })
    expect(statusStep(status({ status: 'confirmed', botToken: 't', baseUrl: 'https://idc.example' }), pinned.base, pinned)).toMatchObject({ grant: { base: 'http://127.0.0.1:9' } })
  })

  it('confirmed 没令牌、expired、need_verifycode、verify_code_blocked 各是一句失败原因;wait / scaned 接着等', () => {
    expect(statusStep(status({ status: 'confirmed' }), free.base, free)).toEqual({ kind: 'failed', reason: '扫码确认了,但 iLink 没给机器人令牌' })
    expect(statusStep(status({ status: 'expired' }), free.base, free)).toEqual({ kind: 'failed', reason: '二维码过期了,重新 wechat login' })
    expect(statusStep(status({ status: 'need_verifycode' }), free.base, free).kind).toBe('failed')
    expect(statusStep(status({ status: 'verify_code_blocked' }), free.base, free).kind).toBe('failed')
    expect(statusStep(status({ status: 'scaned' }), free.base, free)).toEqual({ kind: 'wait' })
  })

  it('scaned_but_redirect 带 redirect_host:换到 https://<host> 接着问;改道到本机假 iLink 时不换', () => {
    expect(statusStep(status({ status: 'scaned_but_redirect', redirectHost: 'sz.ilink.example/' }), free.base, free)).toEqual({ kind: 'redirect', base: 'https://sz.ilink.example' })
    expect(statusStep(status({ status: 'scaned_but_redirect', redirectHost: 'sz.ilink.example' }), pinned.base, pinned)).toEqual({ kind: 'wait' })
    expect(statusStep(status({ status: 'scaned_but_redirect' }), free.base, free)).toEqual({ kind: 'wait' })
  })
})

describe('扫码登录流程的收尾', () => {
  it('close() 等正在存的扫码结果存完才结束:确认的处理还在跑时 close 不返回,处理一结束 close 才返回', async () => {
    const ilink = await startFakeIlink()
    try {
      const saving = { release: (): void => undefined, grants: [] as WechatGrant[] }
      const saved = new Promise<void>((resolve) => { saving.release = resolve })
      const flow = new WechatLoginFlow({
        api: { clock: createManualClock(0), log: noopLogger } as unknown as ExtensionApi,
        ilink: { base: ilink.base, pinned: true },
        confirmed: (grant) => {
          saving.grants.push(grant)
          return saved
        },
        failed: () => undefined,
      })
      ilink.confirm()
      await flow.start()
      while (saving.grants.length === 0) await new Promise((resolve) => setTimeout(resolve, 5))
      const closing = { done: false }
      const closed = Promise.resolve(flow.close()).then(() => { closing.done = true })
      for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve))
      expect(closing.done).toBe(false)
      saving.release()
      await closed
      expect(closing.done).toBe(true)
    } finally {
      await ilink.close()
    }
  })
})
