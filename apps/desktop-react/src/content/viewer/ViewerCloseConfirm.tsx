import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import type { TFn } from '../../i18n'
import { viewerSaveMutation } from '../../data/viewer-source'
import { AlertDialog } from '../../ui/AlertDialog'

export interface ViewerCloseConfirmProps {
  t: TFn
  open: boolean
  name: string
  saveKey: string | undefined
  onCancel: () => void
  onDiscard: () => void
  onSave: () => Promise<{ ok: boolean }>
  onSaved: () => void
}

export function ViewerCloseConfirm({
  t,
  open,
  name,
  saveKey,
  onCancel,
  onDiscard,
  onSave,
  onSaved,
}: ViewerCloseConfirmProps) {
  return (
    <AlertDialog
      open={open}
      onClose={onCancel}
      title={t('viewer.confirmTitle')}
      description={t('viewer.confirmBody', { name })}
      footer={
        <>
          <Button variant="outline" size="md" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" size="md" onClick={onDiscard}>
            {t('viewer.discard')}
          </Button>
          <AsyncButton
            variant="primary"
            size="md"
            action={viewerSaveMutation}
            pendingKey={saveKey}
            pendingLabel={t('common.saving')}
            onClick={() => {
              void onSave().then((outcome) => {
                if (!outcome.ok) return
                onSaved()
              })
            }}
          >
            {t('viewer.saveAndClose')}
          </AsyncButton>
        </>
      }
    />
  )
}
