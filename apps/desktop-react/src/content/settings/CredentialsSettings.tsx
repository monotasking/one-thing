import { useEffect, useRef, useState } from 'react'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { Spinner } from '../../ui/Spinner'
import { plural, useT } from '../../i18n'
import { credentialsPort } from '../../data/credentials-port'
import { useCredentialsLoading, useCredentialsLocked, useCredentialsTier } from '../../data/credentials-lock-source'
import { notify } from '../../services/notify'
import { downloadJsonFile } from '../../keymap/profile-file'
import { IconButton } from '../../ui/IconButton'
import { Download, KeyRound, Upload } from '../../components/icons'
import { Row, RowGroup } from '../../ui/RowGroup'
import s from './SettingsLayout.module.css'

type Mode = { kind: 'export' } | { kind: 'import'; data: string }

export function CredentialsSettings() {
  const t = useT()
  const tier = useCredentialsTier()
  const locked = useCredentialsLocked()
  const loading = useCredentialsLoading()
  const fileRef = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<Mode | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [wrongPassphrase, setWrongPassphrase] = useState(false)
  const [omitsLogins, setOmitsLogins] = useState(false)
  useEffect(() => {
    let live = true
    void credentialsPort().then((port) => {
      if (live) setOmitsLogins(port.exportOmitsLogins === true)
    })
    return () => {
      live = false
    }
  }, [])

  function close(): void {
    setMode(null)
    setPassphrase('')
    setFailed(false)
    setWrongPassphrase(false)
    setBusy(false)
  }

  async function onFile(file: File): Promise<void> {
    try {
      setMode({ kind: 'import', data: await file.text() })
      setFailed(false)
    } catch {
    }
  }

  async function submit(): Promise<void> {
    if (!mode || !passphrase || busy) return
    setBusy(true)
    setFailed(false)
    setWrongPassphrase(false)
    try {
      const port = await credentialsPort()
      if (mode.kind === 'export') {
        const response = await port.exportCredentials(passphrase)
        if (response.success && response.data && response.fileName && downloadJsonFile(response.fileName, response.data)) {
          close()
          notify({ level: 'success', source: 'credentials', title: t('credentials.exported') })
          return
        }
      } else {
        const response = await port.importCredentials(passphrase, mode.data)
        if (response.success) {
          const n = response.imported ?? 0
          close()
          notify({
            level: 'success',
            source: 'credentials',
            title: t(plural(n, 'credentials.importedOne', 'credentials.importedMany'), { n }),
          })
          return
        }
        if (response.code === 'WRONG_PASSPHRASE') setWrongPassphrase(true)
      }
      setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const title = mode?.kind === 'import' ? t('credentials.import') : t('credentials.export')
  const tierNote = loading
    ? t('credentials.loading')
    : tier === 'file' ? t('credentials.tierFile') : tier === 'none' ? t('credentials.tierNone') : null

  return (
    <>
      <RowGroup>
        <Row
          icon={KeyRound}
          label={t('credentials.keys')}
          help={[t('credentials.keysHelp'), omitsLogins ? t('credentials.exportOmitsLogins') : ''].filter(Boolean).join(' ')}
          note={tierNote}
        >
          <IconButton icon={Upload} label={t('credentials.import')} onClick={() => fileRef.current?.click()} data-testid="credentials-import" />
          <IconButton icon={Download} label={t('credentials.export')} disabled={locked} onClick={() => setMode({ kind: 'export' })} data-testid="credentials-export" />
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className={s.hiddenFile}
            tabIndex={-1}
            aria-hidden="true"
            data-testid="credentials-import-file"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void onFile(file)
            }}
          />
        </Row>
      </RowGroup>

      <Dialog
        open={mode !== null}
        onClose={close}
        title={title}
        footer={
          <>
            <Button onClick={close} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={!passphrase || busy}
              aria-busy={busy || undefined}
              onClick={() => void submit()}
              data-testid="credentials-confirm"
            >
              
              {busy ? <Spinner size="sm" /> : null}
              {title}
            </Button>
          </>
        }
      >
        <Field
          label={t('credentials.passphraseNote')}
          hint={
            mode?.kind === 'export' && omitsLogins ? (
              <span data-testid="credentials-export-note">{t('credentials.exportOmitsLogins')}</span>
            ) : undefined
          }
          error={wrongPassphrase ? t('credentials.wrongPassphrase') : undefined}
        >
          <Input
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onValueChange={(value) => {
              setPassphrase(value)
              setFailed(false)
              setWrongPassphrase(false)
            }}
            invalid={failed}
            data-testid="credentials-passphrase"
          />
        </Field>
      </Dialog>
    </>
  )
}
