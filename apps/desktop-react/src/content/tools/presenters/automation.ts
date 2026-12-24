import { isAutomationProposalCall } from '../../../data/next/proposal-call-next'
import { defaultToolPresenter, type ToolPresenter } from '../presenter'
import { argString } from '../result'
import { baseToolRow, partialArgString } from '../row'

export const automationPresenter: ToolPresenter = {
  match: isAutomationProposalCall,
  row: (call) => {
    const text = argString(call, 'text')
    return baseToolRow(call, {
      icon: 'Clock',
      workingLabel: { key: 'chat.tool.working.automation' },
      workingCountLabel: { key: 'chat.tool.count.automation' },
      workingSummaryLabel: { one: 'chat.tool.summary.automation.one', many: 'chat.tool.summary.automation.many' },
      ...(text ? { name: text, title: text } : {}),
    })
  },
  partial: (call) => {
    const text = partialArgString(call, 'text')
    return text ? { name: text } : {}
  },
  detail: (call) => defaultToolPresenter.detail(call),
}
