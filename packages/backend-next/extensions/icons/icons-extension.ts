import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { ICONS_ERRORS, iconsContract, type IconPack, type IconPackInput } from '@onething/contract/icons'
import { defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { BUILTIN_ICON_PACK, normalizeIconPack, summaryOf } from './icons-pack.js'
import { ICONS_SETTINGS_VERSION, iconsSettingsSchema, type IconsSettings } from './icons-settings.js'

export type { IconPackHost } from './icons-pack.js'
export type { IconPack, IconPackInput, IconPackSummary } from '@onething/contract/icons'

export const iconsExtension: ExtensionDefinition = defineExtension({
  manifest: {
    id: 'icons',
    name: '图标包',
    version: '0.0.0',
    description: '界面图标包的登记表:每个包是「槽位 → data:image 地址」的纯数据,壳拿 mask 形染色、image 形原样画。目录与正文链接先占 folder / folder.open / link.web / link.mail / link.unknown 五个槽位,文件类型按 file.brand.<brand> 与 file.icon.<icon>.<tone> 由壳算出来。内置包 builtin 由壳自带(它的默认脸在渲染层),这里只把它放进表里当缺省与兜底;别的包扩展在自己 activate 里经 api.extensions.use("icons").register(...) 登记,id 重复拒、槽位数据不收 http(s) 地址。选中哪个包存在设置 icons 的 pack 一格(全局一份),它不在表里(被停用、卸载)时退回 builtin 并答 missing。契约 icons:list / active / select,信号 icons.changed。',
    settings: { version: ICONS_SETTINGS_VERSION, schema: iconsSettingsSchema },
  },
  activate(api) {
    const packs = new Map<string, IconPack>([[BUILTIN_ICON_PACK.id, BUILTIN_ICON_PACK]])
    const settings = (): IconsSettings => api.settings.get<IconsSettings>()
    const active = () => {
      const requested = settings().pack
      const selected = packs.get(requested)
      return { active: selected ?? BUILTIN_ICON_PACK, requested, missing: selected === undefined }
    }
    const emit = (): void => {
      api.signals.emit('icons.changed', active())
    }

    const register = (input: IconPackInput): (() => void) => {
      const pack = normalizeIconPack(input)
      if (packs.has(pack.id)) throw new Error(`图标包 id 已存在:${pack.id}`)
      packs.set(pack.id, pack)
      api.log.info('icon pack registered', { pack: pack.id, slots: Object.keys(pack.slots).length })
      emit()
      return () => {
        if (packs.get(pack.id) !== pack) return
        packs.delete(pack.id)
        emit()
      }
    }

    api.settings.onChange((_value, keys) => {
      if (keys.includes('pack')) emit()
    })

    const routes = new Hono()
    routes.post('/api/icons/list', zValidator('json', iconsContract.queries.list.input, invalidInput), (c) => {
      return c.json({ packs: [...packs.values()].map(summaryOf) })
    })
    routes.post('/api/icons/active', zValidator('json', iconsContract.queries.active.input, invalidInput), (c) => c.json(active()))
    routes.post('/api/icons/select', zValidator('json', iconsContract.commands.select.input, invalidInput), async (c) => {
      const { id } = c.req.valid('json')
      if (!packs.has(id)) throw new ContractError('ICON_PACK_NOT_FOUND', ICONS_ERRORS.ICON_PACK_NOT_FOUND)
      await api.settings.patch({ pack: id })
      return c.json(active())
    })
    api.http.mount(routes, [iconsContract])

    return { register }
  },
})
