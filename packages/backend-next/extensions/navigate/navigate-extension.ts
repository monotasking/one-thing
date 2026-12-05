import { defineExtension } from '@onething/backend-next/extension'
import { navigateContract } from '@onething/contract/navigate'
import { NavigateDesk } from './navigate-desk.js'
import { navigateRoutes } from './navigate-routes.js'

export const navigateExtension = defineExtension({
  manifest: {
    id: 'navigate',
    name: '导航',
    version: '0.0.0',
    description: '那台开着的壳的「后退 / 前进」遥控器(契约 navigate,判词在 packages/contract/navigate.ts):hello / bye 管壳的在线表,'
      + 'facts / current 记与读「它此刻在看哪一格」,back / forward 把意图推给壳(信号 navigate.requested)、等壳 report 回执,'
      + '最多等 3 秒。后端不存 tab、不认识任何一种内容;没壳 / 多壳 / 超时各有具名错误。',
  },
  activate(api) {
    const desk = new NavigateDesk({
      clock: api.clock,
      log: api.log,
      emit: (name, payload) => api.signals.emit(name, payload),
    })
    api.http.mount(navigateRoutes(desk), [navigateContract])
    api.onDispose(() => desk.dispose())
  },
})
