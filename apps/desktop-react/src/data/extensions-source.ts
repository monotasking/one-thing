import { chooseBackend } from './backends'
import type { ExtensionsBackend } from './extensions-backend'
import { NextExtensionsBackend } from './next/extensions-next'

/**
 * 设置页「扩展」用哪套实现(S4-c;接缝 `extensions-backend.ts`)。只有新后端有扩展这件事 —— 只交 `next`,旧后端下答
 * undefined(页表那一行自述 `nextOnly`,旧后端下导航里根本不列这一页)。判据只在 `backends.ts`。
 */

/** 新后端那一份(热更时退掉它订的推送;一个 `const` 持有器,不是模块级 `let`)。 */
const builtNext: { current?: NextExtensionsBackend } = {}

/** 工厂是模块级常量 —— `chooseBackend` 按工厂的身份记住造出来的那一份(用到时才造)。 */
const nextExtensions = (): ExtensionsBackend => {
  builtNext.current = new NextExtensionsBackend()
  return builtNext.current
}

export function extensionsBackend(): ExtensionsBackend | undefined {
  return chooseBackend({ next: nextExtensions })
}

/** **HMR 退役**:新后端那一份订的推送住在这个模块实例上;复用它自己的 `close()`,不写第二套。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
