import { FolderOpen, RotateCw } from '../../components/icons'
import { extensionDisplayName } from '../../data/extension-name'
import type { ExtensionRowFacts, ExtensionsBackend } from '../../data/extensions-backend'
import { useAsyncPending } from '../../data/kernel'
import { externalSecretKey, type ExternalCard, type ExternalListing, type NextExternalBackend } from '../../data/next/external-next'
import { useT, type TFn } from '../../i18n'
import { canRunClientActions, openLocalPath } from '../../platform/host'
import { AsyncButton } from '../../ui/AsyncButton'
import { useConfirm } from '../../ui/Dialog'
import { IconButton } from '../../ui/IconButton'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Switch } from '../../ui/Switch'
import { ExtensionSectionForm, NothingToSet } from './ExtensionSectionForm'
import { reportPath } from './report-path'
import { DetailHead, type RosterItem } from './Roster'
import { SecretRow } from './SecretRow'
import s from './SettingsLayout.module.css'

export const externalNameOf = (card: ExternalCard): string => card.name ?? card.id

const replacedNamesOf = (t: TFn, card: ExternalCard): string => card.wantsToReplace.map((target) => extensionDisplayName(t, target)).join(t('external.fileSeparator'))

const isEnabled = (card: ExternalCard): boolean => card.state !== 'not-enabled'

export function externalItemOf(t: TFn, card: ExternalCard): RosterItem {
  const missing = isEnabled(card) && card.secrets.some((secret) => !secret.filled)
  const tone = card.state === 'stopped' ? 'danger' : card.state === 'kept-old' || missing ? 'warn' : undefined
  const status = { 'not-enabled': t('extensions.off'), stopped: t('extensions.notRunning'), 'kept-old': t('external.briefKeptOld'), running: missing ? t('external.briefMissingSecret') : undefined, resting: missing ? t('external.briefMissingSecret') : undefined }[card.state]
  return {
    id: card.id,
    name: externalNameOf(card),
    off: !isEnabled(card),
    status,
    ...(tone ? { tone } : {}),
    data: { 'data-testid': 'extension-row', 'data-extension-id': card.id, 'data-external-state': card.state },
  }
}

export function ExternalDetail({ external, extensions, card, row, switchedOff }: { external: NextExternalBackend; extensions: ExtensionsBackend; card: ExternalCard; row: ExtensionRowFacts | undefined; switchedOff: boolean }) {
  const t = useT()
  const confirm = useConfirm()
  const toggling = useAsyncPending(external.setEnabled, card.id)
  const reloading = useAsyncPending(external.reload, card.id)
  const name = externalNameOf(card)
  const on = isEnabled(card)
  const toggle = async (enabled: boolean) => {
    if (enabled && !(await confirm({ title: t('external.enableTitle', { name }), description: <EnableWarning card={card} />, confirmLabel: t('external.enable') }))) return
    const after = cardIn(await external.setEnabled.run({ id: card.id, enabled }))
    const replaced = after !== undefined && after.wantsToReplace.length > 0 ? await askToReplace(after) : after
    if (replaced !== undefined && replaced.wantsToTakeOver.length > 0) await askToTakeOver(replaced)
  }
  const cardIn = (listing: ExternalListing | undefined): ExternalCard | undefined => listing?.extensions.find(({ id }) => id === card.id)
  const askToReplace = async (asking: ExternalCard): Promise<ExternalCard | undefined> => {
    const names = { name: externalNameOf(asking), targets: replacedNamesOf(t, asking) }
    if (!(await confirm({ title: t('external.replaceTitle', names), description: t('external.replaceWarning', names), confirmLabel: t('external.takeoverAllow') }))) return undefined
    return cardIn(await external.allowTakeover.run({ id: asking.id, stages: [], replaces: asking.wantsToReplace.map(({ id }) => id) }))
  }
  const askToTakeOver = async (asking: ExternalCard) => {
    if (await confirm({ title: t('external.takeoverTitle', { name: externalNameOf(asking) }), description: t('external.takeoverWarning'), confirmLabel: t('external.takeoverAllow') })) await external.allowTakeover.run({ id: asking.id, stages: asking.wantsToTakeOver, replaces: [] })
  }
  return (
    <div className={s.stack} data-testid="extension-detail" data-extension-id={card.id}>
      <DetailHead title={name} {...(card.description ? { help: card.description } : {})}>
        {canRunClientActions() ? <IconButton icon={FolderOpen} label={t('external.openFolder')} testId="external-open-folder" onClick={() => void reportPath(openLocalPath(card.folder), 'settings.external', t)} /> : null}
        {on ? <IconButton icon={RotateCw} label={t('external.reload')} testId="external-reload" turning={reloading} disabled={reloading || toggling || switchedOff} onClick={() => void external.reload.run(card.id)} /> : null}
        <Switch label={t('extensions.toggleOf', { name })} checked={on} disabled={toggling || reloading || switchedOff} onChange={(enabled) => void toggle(enabled)} />
      </DetailHead>
      {switchedOff ? <p className={s.quiet}>{t('external.switchedOff')}</p> : null}
      {card.state === 'stopped' || card.state === 'kept-old' ? <Problem title={t(card.state === 'stopped' ? 'extensions.notRunning' : 'external.keptOld')} problem={card.problem === null ? null : withinFolder(card.problem, card.id)} /> : null}
      {card.state === 'resting' ? <p className={s.quiet}>{t('external.resting')}</p> : null}
      {card.wantsToReplace.length > 0 ? (
        <RowGroup>
          <Row data-testid="external-replace" label={t('external.replaceWaiting', { targets: replacedNamesOf(t, card) })}>
            <AsyncButton action={external.allowTakeover} pendingKey={card.id} pendingLabel={t('external.takeoverAllow')} data-testid="external-replace-allow" onClick={() => void askToReplace(card)}>
              {t('external.takeoverAllow')}
            </AsyncButton>
          </Row>
        </RowGroup>
      ) : null}
      {card.wantsToTakeOver.length > 0 ? (
        <RowGroup>
          <Row data-testid="external-takeover" label={t('external.takeoverWaiting')}>
            <AsyncButton action={external.allowTakeover} pendingKey={card.id} pendingLabel={t('external.takeoverAllow')} data-testid="external-takeover-allow" onClick={() => void askToTakeOver(card)}>
              {t('external.takeoverAllow')}
            </AsyncButton>
          </Row>
        </RowGroup>
      ) : null}
      {card.secrets.length > 0 ? (
        <RowGroup>
          {card.secrets.map((secret) => <ExternalSecret key={secret.name} external={external} id={card.id} secret={secret} />)}
        </RowGroup>
      ) : null}
      {row?.settings ? <ExtensionSectionForm backend={extensions} id={card.id} nameless="by-key" /> : card.state === 'running' && card.secrets.length === 0 ? <NothingToSet /> : null}
    </div>
  )
}

function EnableWarning({ card }: { card: ExternalCard }) {
  const t = useT()
  const files = card.files.join(t('external.fileSeparator'))
  return <>{t('external.enableWarning')}<br />{t(card.fileCount > card.files.length ? 'external.filesAndMore' : 'external.files', { files, count: String(card.fileCount) })}</>
}

function withinFolder(problem: string, id: string): string {
  return problem.replaceAll(new RegExp(`(file://)?/\\S*/extensions/${id}/`, 'g'), '')
}

function Problem({ title, problem }: { title: string; problem: string | null }) {
  return (
    <div data-testid="external-problem">
      <p className={`${s.quiet} ${s.danger}`} role="alert">{title}</p>
      {problem ? <pre className={s.problem}>{problem}</pre> : null}
    </div>
  )
}

function ExternalSecret({ external, id, secret }: { external: NextExternalBackend; id: string; secret: ExternalCard['secrets'][number] }) {
  const saving = useAsyncPending(external.writeSecret, externalSecretKey(id, secret.name))
  const save = async (value: string | null) => (await external.writeSecret.run({ id, name: secret.name, value })) !== undefined
  return <SecretRow name={secret.name} title={secret.title} help={secret.description} filled={secret.filled} saving={saving} save={save} />
}
