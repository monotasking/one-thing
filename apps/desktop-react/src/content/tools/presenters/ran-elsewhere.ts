import { t } from '../../../i18n'
import { defaultToolPresenter, type ToolPresenter } from '../presenter'
import { baseToolRow } from '../row'

export const ranElsewherePresenter: ToolPresenter = {
  match: (call) => call.ranBy !== undefined,
  row: (call) => baseToolRow(call, { summary: t('chat.tool.ranBy', { name: call.ranBy ?? '' }) }),
  detail: (call) => defaultToolPresenter.detail(call),
}
