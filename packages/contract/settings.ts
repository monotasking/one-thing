import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const settingsSectionSchema = z.object({
  id: z.string(),
  version: z.number(),
  value: z.record(z.string(), z.unknown()),
  error: z.string().nullable(),
})

export type SettingsSection = z.infer<typeof settingsSectionSchema>

export const settingsContract = defineContract('settings', '用户亲手拍的偏好,按扩展分节落 settings.json、过各节自己的 schema;目录类数据(模型列表、价格)不在这里,走各自的查询。', {
  commands: {
    patch: {
      description: '改一节设置的若干顶层键(给的键覆盖、没给的不动),过那一节的 schema 再落盘;改了的键发 settings.changed',
      input: z.object({ id: z.string().min(1), patch: z.record(z.string(), z.unknown()) }),
      output: settingsSectionSchema,
    },
  },
  queries: {
    list: {
      description: '所有登记了 schema 的节:当前值、版本、校验错误(文件里那一节不合 schema 时值是缺省、error 说明原因)',
      input: z.object({}),
      output: z.array(settingsSectionSchema),
    },
    get: {
      description: '一节设置的当前值,加上它的 JSON Schema(界面按它画表单)',
      input: z.object({ id: z.string().min(1) }),
      output: settingsSectionSchema.extend({ schema: z.record(z.string(), z.unknown()) }),
    },
  },
  signals: {
    'settings.changed': { description: '一节设置变了(经命令改的或文件被人手改的)', payload: z.object({ id: z.string(), keys: z.array(z.string()) }), recover: 'get' },
  },
  errors: {
    SETTINGS_UNKNOWN_SECTION: '没有这一节设置:没有扩展登记这个 id 的 schema',
    SETTINGS_INVALID: '改完不合这一节的 schema,没有落盘',
    SETTINGS_TOO_LARGE: '一节设置超过 64KB:设置只放偏好,目录类数据走扩展存储',
  },
})

export type SettingsContract = typeof settingsContract
