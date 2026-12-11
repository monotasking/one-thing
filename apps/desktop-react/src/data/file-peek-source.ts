import { createQueryFamily, useQuery } from './kernel'
import type { QuerySnapshot } from './kernel'
import { baseNameOf, classifyFileFailure, filesBackend } from './files-source'
import { resolveViewerSpec, specOf, specOfPath } from './viewer-kinds'
import type { ViewerFile } from './viewer-kinds'


export const PEEK_BYTES = 64 * 1024

const CACHE_KEYS = 12
const recent: string[] = []

function remember(path: string): void {
  const at = recent.indexOf(path)
  if (at >= 0) recent.splice(at, 1)
  recent.push(path)
  while (recent.length > CACHE_KEYS) {
    const oldest = recent.shift()
    if (oldest !== undefined) filePeekQuery.drop(oldest)
  }
}

export const filePeekQuery = createQueryFamily<ViewerFile>(
  'search.filePeek',
  async (ctx) => {
    const path = ctx.key
    const name = baseNameOf(path)
    const spec = specOfPath(path)
    if (spec.direct) return spec.build({ path, name, content: '', size: 0, want: 0 })

    const response = await filesBackend().readText(path, PEEK_BYTES)
    if (!response.ok) {
      return specOf('error').build({
        path,
        name,
        content: '',
        size: 0,
        want: PEEK_BYTES,
        failure: classifyFileFailure(response.error),
        error: response.error,
      })
    }
    const { content, size } = response
    return resolveViewerSpec({ path, size, isBinary: response.isBinary, content }).build({
      path,
      name,
      content,
      size,
      want: PEEK_BYTES,
      ...(response.mtimeMs === undefined ? {} : { mtimeMs: response.mtimeMs }),
    })
  },
)

export function ensureFilePeek(path: string): Promise<void> {
  if (!path) return Promise.resolve()
  remember(path)
  return filePeekQuery.get(path).ensure()
}

export function useFilePeek(path: string): QuerySnapshot<ViewerFile> {
  return useQuery(filePeekQuery.get(path))
}

export function resetFilePeek(): void {
  filePeekQuery.reset()
  recent.length = 0
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetFilePeek()
  })
}
