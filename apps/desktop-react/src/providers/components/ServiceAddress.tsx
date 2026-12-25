import { useEffect, useState, type KeyboardEvent } from 'react'
import s from '../../content/settings/SettingsLayout.module.css'
import { useAsyncPending } from '../../data/kernel'
import type { ProviderSettingsBackend, ServiceProvider } from '../../data/provider-settings'
import { useT, type MessageKey } from '../../i18n'
import { Input } from '../../ui/Input'
import { Row, RowGroup } from '../../ui/RowGroup'
import { isServiceAddress } from '../model-services'

export function ServiceAddress({ backend, spaceId, member }: { backend: ProviderSettingsBackend; spaceId: string; member: ServiceProvider }) {
  const t = useT()
  const custom = member.custom
  const stored = custom ? custom.baseUrl : member.baseUrl?.value ?? ''
  const saving = useAsyncPending(backend.providerWrites, backend.providerKey(custom ? 'endpoint' : 'address', member.id))
  const [draft, setDraft] = useState(stored)
  const [problem, setProblem] = useState<MessageKey | null>(null)
  useEffect(() => {
    setDraft(stored)
    setProblem(null)
  }, [stored])
  if (!custom && !member.baseUrl) return null

  const save = async (): Promise<MessageKey | null> => {
    const baseUrl = draft.trim()
    if (custom) {
      if (baseUrl === '') return 'modelServices.endpointBaseUrlRequired'
      if (!isServiceAddress(baseUrl)) return 'modelServices.baseUrlInvalid'
      return (await backend.updateEndpoint(spaceId, member.id, { name: member.name, baseUrl })) ? null : 'modelServices.baseUrlFailed'
    }
    const result = await backend.setBaseUrl(spaceId, member.id, baseUrl)
    return result === 'saved' ? null : result === 'invalid' ? 'modelServices.baseUrlInvalid' : 'modelServices.baseUrlFailed'
  }
  const commit = async () => {
    if (saving) return
    setProblem(draft.trim() === stored ? null : await save())
  }
  const commitOnEnter = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void commit()
  }
  return (
    <RowGroup>
      <Row
        label={t('modelServices.baseUrl')}
        help={t(custom ? 'modelServices.endpointBaseUrlHelp' : 'modelServices.baseUrlHelp')}
        note={problem ? t(problem) : saving ? t('common.saving') : null}
        {...(problem ? { noteTone: 'danger' as const } : {})}
        wrap
        data-testid={`service-address-${member.id}`}
      >
        <Input
          className={s.input}
          value={draft}
          onValueChange={setDraft}
          onBlur={() => void commit()}
          onKeyDown={commitOnEnter}
          placeholder={custom ? '' : member.baseUrl?.fallback}
          aria-label={t('modelServices.baseUrl')}
          aria-invalid={problem ? true : undefined}
          spellCheck={false}
          autoComplete="off"
        />
      </Row>
    </RowGroup>
  )
}
