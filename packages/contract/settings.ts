import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const SETTINGS_SCOPES = ['global', 'space'] as const

export type SettingsScope = (typeof SETTINGS_SCOPES)[number]

export const settingsSectionSchema = z.object({
  id: z.string(),
  version: z.number(),
  value: z.record(z.string(), z.unknown()),
  error: z.string().nullable(),
  scope: z.enum(SETTINGS_SCOPES),
  spaceId: z.string().nullable(),
})

export type SettingsSection = z.infer<typeof settingsSectionSchema>

const spaceIdInput = z.string().min(1).optional()

export const settingsContract = defineContract('settings', '用户亲手拍的偏好,按扩展分节、过各节自己的 schema;目录类数据(模型列表、价格)不在这里,走各自的查询。每一节在清单里声明 scope:global 是全局一份,存在 settings.json;space 是每个空间一份,缺省空间 default 的那份也存在 settings.json,别的空间存在 spaces/<id>/settings.json。读写按空间的节按入参的 spaceId(不给是 default);给了 spaceId 就必须是清单里没在删的空间,全局节不按它分。', {
  commands: {
    patch: {
      description: '改一节设置的若干顶层键(给的键覆盖、没给的不动),过那一节的 schema 再落盘;改了的键发 settings.changed。按空间的节改的是 spaceId 那个空间的(不给是 default),别的空间不变',
      input: z.object({ id: z.string().min(1), patch: z.record(z.string(), z.unknown()), spaceId: spaceIdInput }),
      output: settingsSectionSchema,
    },
  },
  queries: {
    list: {
      description: '所有登记了 schema 的节:当前值、版本、校验错误(文件里那一节不合 schema 时值是缺省、error 说明原因)、scope,以及值是哪个空间的(spaceId;全局节是 null,按空间的节是入参的 spaceId,不给是 default)',
      input: z.object({ spaceId: spaceIdInput }),
      output: z.array(settingsSectionSchema),
    },
    get: {
      description: '一节设置的当前值(按空间的节取 spaceId 那个空间的,不给是 default),加上它的 JSON Schema(界面按它画表单)',
      input: z.object({ id: z.string().min(1), spaceId: spaceIdInput }),
      output: settingsSectionSchema.extend({ schema: z.record(z.string(), z.unknown()) }),
    },
  },
  signals: {
    'settings.changed': { description: '一节设置变了(经命令改的或文件被人手改的);spaceId 是哪个空间的那一份变了,全局节是 null', payload: z.object({ id: z.string(), keys: z.array(z.string()), spaceId: z.string().nullable() }), recover: 'get' },
  },
  errors: {
    SETTINGS_UNKNOWN_SECTION: '没有这一节设置:没有扩展登记这个 id 的 schema',
    SETTINGS_INVALID: '改完不合这一节的 schema,没有落盘',
    SETTINGS_TOO_LARGE: '一节设置超过 64KB:设置只放偏好,目录类数据走扩展存储',
    SPACE_NOT_FOUND: '空间清单里没有这个空间(spaces.list)',
    SPACE_DELETING: '这个空间正在删,它的设置不能读写',
  },
})

export type SettingsContract = typeof settingsContract
