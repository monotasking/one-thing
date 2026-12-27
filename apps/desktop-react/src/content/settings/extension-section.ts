import { useCallback, useEffect } from 'react'
import type { ExtensionsBackend, SettingsSectionFacts } from '../../data/extensions-backend'
import { useQuery } from '../../data/kernel'
import { useCurrentSpaceId } from '../../workspace/current'

export interface ExtensionSection {
  readonly backend: ExtensionsBackend
  readonly data: SettingsSectionFacts | undefined
  readonly error: string | undefined
  readonly commit: (key: string, value: unknown) => Promise<string | undefined>
}

export function useExtensionSection(backend: ExtensionsBackend, id: string): ExtensionSection {
  const spaceId = useCurrentSpaceId()
  const query = backend.section(id, spaceId)
  const { data, error } = useQuery(query)
  const scope = data?.scope
  useEffect(() => {
    void query.ensure()
  }, [query])
  const commit = useCallback(
    async (key: string, value: unknown): Promise<string | undefined> => {
      const done = await backend.patchSetting.run({ id, key, value, viewSpaceId: spaceId, ...(scope === 'space' ? { spaceId } : {}) })
      return done === undefined ? backend.patchSetting.get().error : undefined
    },
    [backend, id, scope, spaceId],
  )
  return { backend, data, error, commit }
}
