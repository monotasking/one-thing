import { chooseBackend } from './backends'
import type { WechatBackend } from './wechat-backend'
import { NextWechatBackend } from './next/wechat-next'

/**
 * 扩展页「微信」详情用哪套实现(接缝 `wechat-backend.ts`)。只有新后端有微信 —— 只交 `next`,旧后端下答 undefined。判据只在
 * `backends.ts`。
 */
const builtNext: { current?: NextWechatBackend } = {}

const nextWechat = (): WechatBackend => {
  builtNext.current = new NextWechatBackend()
  return builtNext.current
}

export function wechatBackend(): WechatBackend | undefined {
  return chooseBackend({ next: nextWechat })
}

/** **HMR 退役**:复用新后端那一份的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
