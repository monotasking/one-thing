import { useT } from '../../../i18n'
import { Tooltip } from '../../../ui/Tooltip'
import type { InlineNode } from '../../model/inline'
import { MathHtml } from '../math/MathHtml'
import { useRenderedMath } from '../math/useRenderedMath'
import s from './InlineRun.module.css'

export function InlineMath({ node }: { node: Extract<InlineNode, { type: 'math' }> }) {
  const t = useT()
  const rendered = useRenderedMath(node.tex, false)

  if (rendered.status === 'done') {
    return <MathHtml html={rendered.html} display={false} className={s.math} />
  }

  const source = `$${node.tex}$`
  if (rendered.status === 'pending') return <span className={s.mathSource}>{source}</span>

  return (
    <Tooltip content={t('block.math.renderFailed', { message: rendered.message })} side="top">
      <span className={s.mathSource} data-failed="">
        {source}
      </span>
    </Tooltip>
  )
}
