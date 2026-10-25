import { randomBytes, scrypt } from 'node:crypto'
import { ContractError } from '@onething/contract/contract-define'
import { z } from 'zod'
import { CIPHER_KEY_BYTES, openText, sealText } from './credentials-cipher.js'
import { credentialEntrySchema, parseJsonOrNull, withoutFailure, type CredentialEntry, type ProviderEntry } from './credentials-entry.js'

export const EXPORT_BUNDLE_VERSION = 1
const EXPORT_AAD = 'onething-next-credentials-export/v1'
const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const

const bundleSchema = z.object({
  version: z.literal(EXPORT_BUNDLE_VERSION),
  kdf: z.literal('scrypt'),
  salt: z.string(),
  iv: z.string(),
  tag: z.string(),
  data: z.string(),
})

const payloadSchema = z.object({ entries: z.array(credentialEntrySchema) })

export type ExportBundle = z.infer<typeof bundleSchema>

export async function sealExportBundle(entries: readonly CredentialEntry[], passphrase: string): Promise<string> {
  requirePassphrase(passphrase)
  const salt = randomBytes(16)
  const sealed = sealText(await deriveKey(passphrase, salt), JSON.stringify({ entries: portableEntries(entries) }), EXPORT_AAD)
  const bundle: ExportBundle = { version: EXPORT_BUNDLE_VERSION, kdf: 'scrypt', salt: salt.toString('base64'), ...sealed }
  return JSON.stringify(bundle)
}

export async function openExportBundle(text: string, passphrase: string): Promise<readonly CredentialEntry[]> {
  requirePassphrase(passphrase)
  const bundle = bundleSchema.safeParse(parseJsonOrNull(text))
  if (!bundle.success) throw new ContractError('CREDENTIALS_BAD_BUNDLE', '这段文本不是凭证导出包(version 1、kdf scrypt、salt / iv / tag / data)')
  const plaintext = await openWith(bundle.data, passphrase)
  const payload = payloadSchema.safeParse(parseJsonOrNull(plaintext))
  if (!payload.success) throw new ContractError('CREDENTIALS_BAD_BUNDLE', '导出包拆开了,但里面的条目形状不对')
  return payload.data.entries
}

export function portableEntries(entries: readonly CredentialEntry[]): ProviderEntry[] {
  return entries.flatMap((entry): ProviderEntry[] => {
    if (entry.kind === 'secret') return []
    return [withoutFailure(entry.kind === 'oauth' ? { ...entry, token: null } : entry)]
  })
}

async function openWith(bundle: ExportBundle, passphrase: string): Promise<string> {
  const key = await deriveKey(passphrase, Buffer.from(bundle.salt, 'base64'))
  try {
    return openText(key, bundle, EXPORT_AAD)
  } catch {
    throw new ContractError('CREDENTIALS_BAD_PASSPHRASE', '口令拆不开这段导出文本')
  }
}

function requirePassphrase(passphrase: string): void {
  if (passphrase.length === 0) throw new ContractError('CREDENTIALS_BAD_PASSPHRASE', '口令不能为空')
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase.normalize('NFC'), salt, CIPHER_KEY_BYTES, SCRYPT_PARAMS, (err, key) => {
      if (err instanceof Error) reject(err)
      else resolve(key)
    })
  })
}
