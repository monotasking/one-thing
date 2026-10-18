import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { EXPORT_BUNDLE_VERSION, openExportBundle } from '../credentials-export.js'
import { CredentialsPool } from '../credentials-pool.js'

let root: string
const opened: CredentialsPool[] = []
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-credentials-export-')) })
afterEach(async () => {
  for (const pool of opened.splice(0)) await pool.close()
  await fs.rm(root, { recursive: true, force: true })
})

async function openStore(name: string): Promise<CredentialsPool> {
  const storage = new Storage({ root: path.join(root, name), log: noopLogger })
  await storage.ensureLayout()
  const pool = new CredentialsPool({ storage, signals: new SignalBus(), clock: createManualClock(42), log: noopLogger, keyring: 'file' })
  opened.push(pool)
  return pool
}

describe('口令导出 / 导入', () => {
  it('导出是一段 { version 1, kdf scrypt, salt, iv, tag, data } 的文本、搜不到明文;换一个 store 导入后卡片与钥匙逐条相等', async () => {
    const source = await openStore('a')
    await source.add({ providerId: 'acme', secret: 'sk-export-one', label: '一' })
    const disabled = await source.add({ providerId: 'other', secret: 'sk-export-two' })
    await source.setDisabled(disabled.id, true)
    const { bundle } = await source.exportWithPassphrase('correct horse')
    const parsed = JSON.parse(bundle) as Record<string, unknown>
    expect(Object.keys(parsed).sort()).toEqual(['data', 'iv', 'kdf', 'salt', 'tag', 'version'])
    expect(parsed).toMatchObject({ version: EXPORT_BUNDLE_VERSION, kdf: 'scrypt' })
    expect(bundle).not.toContain('sk-export')
    expect(bundle).not.toContain('acme')
    const target = await openStore('b')
    expect(await target.status()).toMatchObject({ state: 'absent' })
    expect(await target.importWithPassphrase(bundle, 'correct horse')).toEqual({ imported: 2 })
    expect(await target.list()).toEqual(await source.list())
    expect(await target.forProvider('acme')).toEqual(await source.forProvider('acme'))
    expect(await target.forProvider('other')).toEqual([])
    expect(await target.status()).toEqual({ keyring: 'file', state: 'ready' })
    const reopened = await openStore('b')
    expect(await reopened.list()).toEqual(await source.list())
  })

  it('口令错拒 CREDENTIALS_BAD_PASSPHRASE、空口令也拒;不是导出包拒 CREDENTIALS_BAD_BUNDLE;拒了池子不动', async () => {
    const source = await openStore('a')
    await source.add({ providerId: 'acme', secret: 'sk-guarded' })
    const { bundle } = await source.exportWithPassphrase('right')
    const target = await openStore('b')
    await expect(target.importWithPassphrase(bundle, 'wrong')).rejects.toMatchObject({ code: 'CREDENTIALS_BAD_PASSPHRASE' })
    await expect(target.importWithPassphrase(bundle, '')).rejects.toMatchObject({ code: 'CREDENTIALS_BAD_PASSPHRASE' })
    await expect(source.exportWithPassphrase('')).rejects.toMatchObject({ code: 'CREDENTIALS_BAD_PASSPHRASE' })
    await expect(target.importWithPassphrase('{"hello":1}', 'right')).rejects.toMatchObject({ code: 'CREDENTIALS_BAD_BUNDLE' })
    await expect(target.importWithPassphrase('not json', 'right')).rejects.toMatchObject({ code: 'CREDENTIALS_BAD_BUNDLE' })
    const tampered = JSON.stringify({ ...JSON.parse(bundle), data: Buffer.from('tampered').toString('base64') })
    await expect(openExportBundle(tampered, 'right')).rejects.toMatchObject({ code: 'CREDENTIALS_BAD_PASSPHRASE' })
    expect(await target.list()).toEqual([])
    expect(await target.status()).toMatchObject({ state: 'absent' })
  })

  it('同 id 覆盖、别的追加:导回改过的那一条换成导出时的样子,池子里原有的不删;通知受影响的那几家', async () => {
    const pool = await openStore('a')
    const kept = await pool.add({ providerId: 'acme', secret: 'sk-kept-0001' })
    const { bundle } = await pool.exportWithPassphrase('pass')
    await pool.setDisabled(kept.id, true)
    const local = await pool.add({ providerId: 'acme', secret: 'sk-local-0002' })
    const changes: string[] = []
    pool.onChange('acme', () => changes.push('acme'))
    expect(await pool.importWithPassphrase(bundle, 'pass')).toEqual({ imported: 1 })
    expect((await pool.list()).map((card) => [card.id, card.disabled])).toEqual([[kept.id, false], [local.id, false]])
    expect(changes).toEqual(['acme'])
  })
})
