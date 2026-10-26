import { useSessionChapters, useSessionMarkers, useSessionsSource } from './sessions-source'
import type { TocBackend } from './toc-backend'

/**
 * 目录 rail 的**旧后端**那一套(判词在 `toc-backend.ts`):键与章是 `sessions-source.ts` 那两族 query,取数时机由 rail 自己排
 * (首屏之后、空闲里)。从 `toc/TocPanel.tsx` / `toc/useChatToc.ts` 原样搬来,一个字的行为都没改。
 */
export const legacyTocBackend = (): TocBackend => ({
  ensure: (sessionId) => {
    const source = useSessionsSource.getState()
    void source.ensureChapters(sessionId)
    void source.ensureMarkers(sessionId)
  },
  reads: {
    useMarkers: (sessionId) => useSessionMarkers(sessionId).data,
    useChapters: (sessionId) => useSessionChapters(sessionId).data,
  },
})
