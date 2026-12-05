import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const ICON_SLOTS = {
  folder: 'folder',
  folderOpen: 'folder.open',
  linkWeb: 'link.web',
  linkMail: 'link.mail',
  linkUnknown: 'link.unknown',
} as const

export type IconSlot = (typeof ICON_SLOTS)[keyof typeof ICON_SLOTS]

export const iconSlotPatternSchema = z.string().regex(
  /^[a-zA-Z][a-zA-Z0-9]*(?:[.-][a-zA-Z0-9]+)*$/,
  '槽位名要像 folder、folder.open、file.brand.ts',
)

export const iconAssetSchema = z.object({
  kind: z.enum(['mask', 'image']),
  src: z.string()
    .max(96_000)
    .regex(/^data:image\/(?:svg\+xml|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/, '图标要是 data:image/(svg+xml|png|webp);base64 地址'),
}).refine(
  (asset) => asset.kind !== 'mask' || asset.src.startsWith('data:image/svg+xml;base64,'),
  { message: 'mask 只收 SVG', path: ['src'] },
)

export type IconAsset = z.infer<typeof iconAssetSchema>

export const iconPackInputSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, '图标包 id 要小写字母起头,只含小写字母、数字与连字符'),
  name: z.string().min(1).max(80),
  slots: z.record(iconSlotPatternSchema, iconAssetSchema),
})

export type IconPackInput = z.infer<typeof iconPackInputSchema>

export const iconPackSchema = iconPackInputSchema.extend({
  revision: z.string().min(1),
})

export type IconPack = z.infer<typeof iconPackSchema>

export const iconPackSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  revision: z.string(),
  slotCount: z.number().int().nonnegative(),
})

export type IconPackSummary = z.infer<typeof iconPackSummarySchema>

export const iconsActiveSchema = z.object({
  active: iconPackSchema,
  requested: z.string(),
  missing: z.boolean(),
})

export type IconsActive = z.infer<typeof iconsActiveSchema>

export const ICONS_ERRORS = {
  ICON_PACK_NOT_FOUND: '没有这个图标包',
} as const

export const iconsContract = defineContract('icons', '界面图标包(扩展 icons 的):槽位到图标的登记表。图标包是纯数据 —— 每个槽位一张 data:image 地址,mask 形由壳染色、image 形原样画,第三方内容不进 DOM。内置包 builtin 由壳自带(目录、正文链接的默认脸),这里答它时 slots 为空;装着的包扩展在自己的 activate 里经 api.extensions.use("icons") 登记,选中哪一个存在设置 icons 的 pack 一格(全局一份)。settings 改了发 icons.changed,壳据此重取。', {
  commands: {
    select: {
      description: '选中一个图标包。id 必须是 list 里有的(ICON_PACK_NOT_FOUND);builtin 永远在。改设置 icons.pack,发 icons.changed,答改完的 active',
      input: z.object({ id: z.string().min(1) }),
      output: iconsActiveSchema,
    },
  },
  queries: {
    list: {
      description: '装着的图标包,builtin 排第一,其余按登记顺序。每行只有 id、名字、内容摘要与槽位数;要图标本身问 active',
      input: z.object({}),
      output: z.object({ packs: z.array(iconPackSummarySchema) }),
    },
    active: {
      description: '此刻生效的包与它的全部槽位。设置里选的包不在登记表里(被停用、卸载了)时退回 builtin,missing 为 true,requested 仍是原来选的那个 id',
      input: z.object({}),
      output: iconsActiveSchema,
    },
  },
  signals: {
    'icons.changed': {
      description: '生效的图标包变了:选了别的包、登记表增删、设置文件被人手改。payload 是新的 active;recover 是 active',
      payload: iconsActiveSchema,
      recover: 'active',
    },
  },
  errors: ICONS_ERRORS,
})

export type IconsContract = typeof iconsContract
