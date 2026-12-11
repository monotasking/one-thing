import { nativeViewBridge } from '../../data/browser-port'
import { installWindowFocusSource, reportWindowBlur } from '../../focus/window-focus'

export function startWindowFocusDownlink(): () => void {
  const bridge = nativeViewBridge()
  if (!bridge) return () => {}
  const restore = installWindowFocusSource()
  const off = bridge.on((message) => {
    if (message.kind === 'window-blur') reportWindowBlur()
  })
  return () => {
    off()
    restore()
  }
}
