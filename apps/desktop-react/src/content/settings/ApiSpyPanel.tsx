import { useEffect } from 'react'
import { useAsyncPending, useQuery } from '../../data/kernel'
import { ENABLED_SETTING_KEY, settingKey, type ExtensionsBackend } from '../../data/extensions-backend'
import { extensionsBackend } from '../../data/extensions-source'
import { isMessageKey, useT, type TFn } from '../../i18n'
import { openExternal } from '../../platform/open-external'
import { Button } from '../../ui/Button'
import { Switch } from '../../ui/Switch'
import { useCurrentSpaceId } from '../../workspace/current'
import { SettingsSchemaForm } from './SettingsSchemaForm'
import { settingsFieldsOf, type SchemaProperty, type SettingsFieldWords } from './settings-schema-fields'
import shared from './Settings.module.css'
import s from './ApiSpyPanel.module.css'

/**
 * 扩展页「API 观测台」那只扩展的详情(2026-12-04;登记在 `extension-panels.tsx`)。
 *
 * 自动画的表单画不出它最要紧的那一件事:**地址与入口**。这一块给出开关、两个客户端
 * 要填的 base URL,以及一颗「打开观测台」(走系统浏览器,不占桌面窗口)。
 * 端口为 0(系统挑)时没有固定地址,这里说明要改成固定端口。
 */
export function ApiSpyPanel() {
  const backend = extensionsBackend()
  const spaceId = useCurrentSpaceId()
  const t = useT()
  if (!backend) return null
  return <ApiSpyBody backend={backend} spaceId={spaceId} t={t} />
}

function ApiSpyBody({ backend, spaceId, t }: { backend: ExtensionsBackend; spaceId: string; t: TFn }) {
  const query = backend.section('api-spy', spaceId)
  const { data, error } = useQuery(query)
  const busy = useAsyncPending(backend.setEnabled, 'api-spy')
  useEffect(() => {
    void query.ensure()
  }, [query])

  if (!data) {
    return <div className={shared.sectionNote} role="status">{error ?? t('apiSpy.loading')}</div>
  }

  const enabled = data.value.enabled === true
  const port = typeof data.value.port === 'number' ? data.value.port : 0
  const base = port > 0 ? `http://127.0.0.1:${port}` : null
  const setEnabled = (next: boolean): void => {
    void backend.setEnabled.run({
      id: 'api-spy',
      enabled: next,
      viewSpaceId: spaceId,
      ...(data.scope === 'space' ? { spaceId } : {}),
    })
  }
  const commit = async (key: string, value: unknown): Promise<string | undefined> => {
    const done = await backend.patchSetting.run({
      id: 'api-spy',
      key,
      value,
      viewSpaceId: spaceId,
      ...(data.scope === 'space' ? { spaceId } : {}),
    })
    return done === undefined ? backend.patchSetting.get().error : undefined
  }
  const fields = settingsFieldsOf(data.schema, fieldWordsOf(t), [ENABLED_SETTING_KEY])

  return (
    <div className={s.panel} data-testid="api-spy-panel">
      <div className={shared.settingRow}>
        <div>
          <div className={shared.settingRowLabel}>{t('apiSpy.enabled')}</div>
          <div className={shared.settingRowHint}>{t('apiSpy.enabledHelp')}</div>
        </div>
        <Switch label={t('apiSpy.enabled')} checked={enabled} disabled={busy} onChange={setEnabled} />
      </div>

      {fields.length > 0 ? (
        <SettingsSchemaForm
          fields={fields}
          value={data.value}
          source={backend.patchSetting}
          pendingKeyOf={(key) => settingKey('api-spy', key)}
          commit={commit}
        />
      ) : null}

      {base === null ? (
        <div className={shared.sectionNote}>{t('apiSpy.randomPort')}</div>
      ) : (
        <div className={s.urls}>
          <div className={s.url}>
            <span className={s.tagOpenai}>OpenAI</span>
            <code className={s.code}>{base}/v1</code>
          </div>
          <div className={s.url}>
            <span className={s.tagAnthropic}>Anthropic</span>
            <code className={s.code}>{base}</code>
          </div>
        </div>
      )}

      <div className={s.actions}>
        <Button
          variant="secondary"
          data-testid="api-spy-open"
          disabled={!enabled || base === null}
          onClick={() => { if (base !== null) void openExternal(`${base}/`) }}
        >
          {t('apiSpy.open')}
        </Button>
        {!enabled ? <span className={shared.settingRowHint}>{t('apiSpy.offHint')}</span> : null}
      </div>
    </div>
  )
}

/** 这一节表单里的格子怎么说:字典(`extensionSetting.api-spy.<键>`)优先,没有就用 schema 自带的 `title`。 */
function fieldWordsOf(t: TFn) {
  return (key: string, prop: SchemaProperty): SettingsFieldWords => {
    const labelKey = `extensionSetting.api-spy.${key}`
    if (isMessageKey(labelKey)) {
      const helpKey = `${labelKey}.help`
      return { label: t(labelKey), ...(isMessageKey(helpKey) ? { help: t(helpKey) } : {}) }
    }
    if (typeof prop.title === 'string' && prop.title.trim() !== '') {
      return { label: prop.title, ...(typeof prop.description === 'string' ? { help: prop.description } : {}) }
    }
    return {}
  }
}
