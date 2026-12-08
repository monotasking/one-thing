import { useEffect, useState } from 'react'

type HostFullScreenBridge = {
  onFullScreenChange?: (handler: (fullScreen: boolean) => void) => () => void
}

export function useHostFullScreen(): boolean {
  const [fullScreen, setFullScreen] = useState(false)

  useEffect(() => {
    const host = (window as unknown as { onethingHost?: HostFullScreenBridge }).onethingHost
    if (!host?.onFullScreenChange) return
    return host.onFullScreenChange(setFullScreen)
  }, [])

  return fullScreen
}
