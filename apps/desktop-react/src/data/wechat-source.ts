import { chooseBackend } from './backends'
import type { WechatBackend } from './wechat-backend'
import { NextWechatBackend } from './next/wechat-next'

const builtNext: { current?: NextWechatBackend } = {}

const nextWechat = (): WechatBackend => {
  builtNext.current = new NextWechatBackend()
  return builtNext.current
}

export function wechatBackend(): WechatBackend | undefined {
  return chooseBackend({ next: nextWechat })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
