import { useEffect, type KeyboardEvent } from 'react'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { Globe } from '../../components/icons'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { useMutation, useQuery } from '../../data/kernel'
import {
  editNetworkProxy,
  flushNetworkProxy,
  networkSettingsQuery,
  proxyValidation,
  saveNetworkProxyMutation,
  testNetworkProxyMutation,
  useProxyEditor,
} from '../../data/network-settings-source'
import { useT } from '../../i18n'
import s from './SettingsLayout.module.css'

const saveNow = {
  onBlur: () => { void flushNetworkProxy() },
  onKeyDown: (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) void flushNetworkProxy()
  },
}

export function NetworkSettings() {
  const t = useT()
  const { data, error, inflight } = useQuery(networkSettingsQuery)
  const saving = useMutation(saveNetworkProxyMutation)
  const testing = useMutation(testNetworkProxyMutation)
  const { draft, testResult } = useProxyEditor()
  const proxy = draft ?? data
  const invalid = proxy && proxyValidation(proxy)

  useEffect(() => { void networkSettingsQuery.ensure() }, [])

  const progress = !data
    ? error ? null : t('network.loading')
    : saving.pending ? t('common.saving')
      : draft && !invalid && !saving.error ? t('network.pending')
        : data.fromEnvironment && data.enabled ? t('network.environmentStatus') : null

  return (
    <RowGroup data-testid="network-settings">
      <Row icon={Globe} label={t('network.enable')} note={progress}>
        <Switch
          label={t('network.enable')}
          checked={proxy?.enabled ?? false}
          disabled={!data}
          onChange={(enabled) => editNetworkProxy({ enabled }, true)}
        />
      </Row>
      {error ? (
        <Row label={t('network.loadFailed')} note={error} noteTone="danger">
          <Button disabled={inflight} onClick={() => { void networkSettingsQuery.refetch() }}>{t('network.retry')}</Button>
        </Row>
      ) : null}
      {saving.error ? (
        <Row label={t('network.saveFailed')} note={saving.error} noteTone="danger">
          <Button disabled={saving.pending || !!invalid} onClick={() => { void flushNetworkProxy() }}>{t('network.retrySave')}</Button>
        </Row>
      ) : null}
      {proxy?.enabled ? (
        <>
          <Row label={t('network.url')} help={t('network.urlHelp')} note={invalid ? t(invalid) : null} noteTone="danger" wrap>
            <Input
              {...saveNow}
              className={s.input}
              aria-label={t('network.url')}
              value={proxy.url ?? ''}
              disabled={!data}
              invalid={!!invalid}
              placeholder="http://127.0.0.1:7890"
              autoComplete="off"
              spellCheck={false}
              onValueChange={(url) => editNetworkProxy({ url })}
            />
          </Row>
          <Row label={t('network.bypass')} help={t('network.bypassHelp')} wrap>
            <Input
              {...saveNow}
              className={s.input}
              aria-label={t('network.bypass')}
              value={proxy.bypassRules ?? ''}
              disabled={!data}
              placeholder={t('network.bypassPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              onValueChange={(bypassRules) => editNetworkProxy({ bypassRules })}
            />
          </Row>
          <Row
            label={
              testResult ? (
                <span role={testResult.success ? 'status' : 'alert'} className={testResult.success ? s.ok : s.danger}>
                  {t(testResult.success ? 'network.testSuccess' : 'network.testFailed')}
                  {testResult.error ? ` · ${testResult.error}` : ''}
                </span>
              ) : null
            }
          >
            <Button
              disabled={!data || !!invalid || !!draft || saving.pending || testing.pending}
              onClick={() => { void testNetworkProxyMutation.run() }}
            >
              {t(testing.pending ? 'network.testing' : 'network.test')}
            </Button>
          </Row>
        </>
      ) : null}
    </RowGroup>
  )
}
