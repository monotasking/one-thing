import { useEffect, useState } from 'react'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Input } from '../../ui/Input'
import { useT } from '../../i18n'
import { notifyDirOpenFailed, openDirectoryPanel } from '../dir-open'
import { useOpenDirDialog } from './open-dir-hub'

export function OpenDirDialog() {
  const t = useT()
  const open = useOpenDirDialog((st) => st.open)
  const setOpen = useOpenDirDialog((st) => st.setOpen)
  const [path, setPath] = useState('')

  useEffect(() => {
    if (open) setPath('')
  }, [open])

  const onPick = useOpenDirDialog((st) => st.onPick)

  const submit = () => {
    const next = path.trim()
    if (!next) return
    const pick = onPick
    setOpen(false)
    if (pick) {
      pick(next)
      return
    }
    void openDirectoryPanel(next).then((ok) => {
      if (!ok) notifyDirOpenFailed(next)
    })
  }

  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      title={t('files.openDirTitle')}
      footer={
        <>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={path.trim().length === 0} onClick={submit}>
            {t('files.openDirConfirm')}
          </Button>
        </>
      }
    >
      
      <Input
        value={path}
        onValueChange={setPath}
        placeholder={t('files.openDirPlaceholder')}
        aria-label={t('files.openDirTitle')}
        data-testid="open-dir-input"
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            submit()
          }
        }}
      />
    </Dialog>
  )
}
