import type { ProjectedExtensionMarks } from '../../data/chat-view-types'
import { useT } from '../../i18n'
import s from './MessageChrome.module.css'

export function ExtensionNotice({ marks: { modelSwap, inactive } }: { marks: ProjectedExtensionMarks }) {
  const t = useT()
  return (
    <>
      {modelSwap && (
        <div className={s.readout} role="status" data-testid="chat-model-swap">
          <span>{t('chat.modelSwapped', { model: modelSwap.model, by: modelSwap.by, instead: modelSwap.instead })}</span>
        </div>
      )}
      {inactive.length > 0 && (
        <div className={s.readout} role="status" data-testid="chat-extension-inactive">
          <span>{t('chat.extensionInactive', { names: inactive.join(t('chat.nameSeparator')) })}</span>
        </div>
      )}
    </>
  )
}
