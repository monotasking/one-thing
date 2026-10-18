import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const CREDENTIALS_KEYRINGS = ['keychain', 'file', 'none'] as const
export const CREDENTIALS_STATES = ['absent', 'ready', 'locked'] as const
export const CREDENTIALS_LOCK_REASONS = ['key-missing', 'key-mismatch', 'key-unreadable', 'pool-unreadable', 'keychain-timeout', 'keychain-denied', 'keychain-failed'] as const

export type CredentialsKeyring = (typeof CREDENTIALS_KEYRINGS)[number]
export type CredentialsState = (typeof CREDENTIALS_STATES)[number]
export type CredentialsLockReason = (typeof CREDENTIALS_LOCK_REASONS)[number]

export const credentialCardSchema = z.object({
  id: z.string(),
  providerId: z.string(),
  label: z.string().nullable(),
  last4: z.string(),
  addedAt: z.number(),
  disabled: z.boolean(),
})

export type CredentialCard = z.infer<typeof credentialCardSchema>

export const credentialsStatusSchema = z.object({
  keyring: z.enum(CREDENTIALS_KEYRINGS),
  state: z.enum(CREDENTIALS_STATES),
  reason: z.enum(CREDENTIALS_LOCK_REASONS).optional(),
})

export type CredentialsStatus = z.infer<typeof credentialsStatusSchema>

export const credentialsContract = defineContract('credentials', '服务商钥匙的池子:一份 credentials.json,条目整段用主密钥 AES-256-GCM 加密落盘;主密钥按档位放在登录钥匙串、store 里的 0600 文件或不加密(只给测试)。钥匙读不到时是「已锁定」:读答空、写拒绝。任何接口都不交出钥匙原文,导出交出的是口令封住的密文。', {
  commands: {
    add: {
      description: '往池子里加一条服务商钥匙(apiKey),答它的卡片(不含原文,只带末四位)',
      input: z.object({ providerId: z.string().min(1), secret: z.string().trim().min(1), label: z.string().trim().min(1).optional() }),
      output: credentialCardSchema,
    },
    remove: {
      description: '删掉一条钥匙',
      input: z.object({ id: z.string().min(1) }),
      output: z.object({ ok: z.literal(true) }),
    },
    setDisabled: {
      description: '停用或启用一条钥匙;停用的不交给服务商扩展',
      input: z.object({ id: z.string().min(1), disabled: z.boolean() }),
      output: credentialCardSchema,
    },
    export: {
      description: '用口令把整个池子封成一段文本(scrypt 派生钥匙、AES-256-GCM),换机器或钥匙丢了时用 import 读回',
      input: z.object({ passphrase: z.string().min(1) }),
      output: z.object({ bundle: z.string() }),
    },
    import: {
      description: '用口令拆开 export 出的那段文本,按条目 id 合并进池子(同 id 覆盖),答读进来几条',
      input: z.object({ bundle: z.string().min(1), passphrase: z.string().min(1) }),
      output: z.object({ imported: z.number() }),
    },
  },
  queries: {
    list: {
      description: '池子里每条钥匙的卡片(含停用的);已锁定时答空',
      input: z.object({}),
      output: z.array(credentialCardSchema),
    },
    status: {
      description: '主密钥档位与池子状态:absent(还没有池子文件)、ready、locked(带原因码)',
      input: z.object({}),
      output: credentialsStatusSchema,
    },
  },
  signals: {
    'credentials.locked': { description: '池子变成已锁定(钥匙读不到、超时、对不上)', payload: z.object({ reason: z.enum(CREDENTIALS_LOCK_REASONS) }), recover: 'status' },
    'credentials.unlocked': { description: '钥匙又读得到了,池子回到可读写', payload: z.object({}), recover: 'list' },
  },
  errors: {
    CREDENTIALS_LOCKED: '池子已锁定(主密钥读不到或对不上),写与导出都拒绝',
    CREDENTIAL_NOT_FOUND: '池子里没有这个 id 的钥匙',
    CREDENTIALS_BAD_PASSPHRASE: '口令为空或拆不开这段导出文本',
    CREDENTIALS_BAD_BUNDLE: '这段文本不是凭证导出包',
  },
})

export type CredentialsContract = typeof credentialsContract
