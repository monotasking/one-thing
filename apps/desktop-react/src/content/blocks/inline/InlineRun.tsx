import { ReferenceTagChip } from '../../../references/ReferenceTagChip'
import { inlineText } from '../../model/inline'
import type { InlineNode } from '../../model/inline'
import { mentionPieces, wholeMention } from '../../inline-mentions'
import { InlineCode } from './InlineCode'
import { InlineImage } from './InlineImage'
import { InlineLink } from './InlineLink'
import { InlineMath } from './InlineMath'
import { MentionChip } from './MentionChip'
import { dropAnimation, revealWordClass, StreamingWords, useStreamingReveal } from './StreamingReveal'
import s from './InlineRun.module.css'

export function InlineRun({ nodes, plain = false }: { nodes: readonly InlineNode[]; plain?: boolean }) {
  const reveal = useStreamingReveal()
  return <>{nodes.flatMap((node, index) => (node.type === 'text' ? renderText(node.text, index, reveal, plain) : renderInline(node, index, reveal, plain)))}</>
}

function renderText(text: string, index: number, reveal: boolean, plain: boolean) {
  return mentionPieces(text, reveal).map((piece, at) => {
    const key = at === 0 ? index : `${index}.${at}`
    if ('match' in piece) return <MentionChip key={key} match={piece.match} plain={plain} />
    return reveal ? <StreamingWords key={key} text={piece.text} /> : piece.text
  })
}

function renderInline(node: Exclude<InlineNode, { type: 'text' }>, index: number, reveal: boolean, plain: boolean) {
  switch (node.type) {
    case 'code': {
      const mention = reveal ? null : wholeMention(node.text)
      if (mention !== null) return <MentionChip key={index} match={mention} plain={plain} />
      if (!reveal) return <InlineCode key={index} text={node.text} plain={plain} />
      return (
        <code key={index} className={`${s.code} ${revealWordClass}`} onAnimationEnd={dropAnimation}>
          {node.text}
        </code>
      )
    }
    case 'emphasis':
      return node.strong ? (
        <strong key={index}>
          <InlineRun nodes={node.children} plain={plain} />
        </strong>
      ) : (
        <em key={index}>
          <InlineRun nodes={node.children} plain={plain} />
        </em>
      )
    case 'strike':
      return (
        <s key={index}>
          <InlineRun nodes={node.children} plain={plain} />
        </s>
      )
    case 'link':
      return (
        <InlineLink key={index} href={node.href} text={inlineText(node.children)}>
          <InlineRun nodes={node.children} plain />
        </InlineLink>
      )
    case 'image':
      return <InlineImage key={index} node={node} />
    case 'math':
      return <InlineMath key={index} node={node} />
    case 'citation':
      return (
        <sup key={index} className={s.citation}>
          {node.index}
        </sup>
      )
    case 'ref':
      return <ReferenceTagChip key={index} tag={node.tag} />
  }
}
