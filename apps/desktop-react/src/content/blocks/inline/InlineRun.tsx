import { ReferenceCodeChip } from '../../../references/ReferenceCodeChip'
import { ReferenceTagChip } from '../../../references/ReferenceTagChip'
import type { InlineNode } from '../../model/inline'
import { InlineImage } from './InlineImage'
import { InlineLink } from './InlineLink'
import { InlineMath } from './InlineMath'
import { StreamingWords, useStreamingReveal } from './StreamingReveal'
import s from './InlineRun.module.css'

export function InlineRun({ nodes }: { nodes: readonly InlineNode[] }) {
  const reveal = useStreamingReveal()
  return <>{nodes.map((node, index) => renderInline(node, index, reveal))}</>
}

function renderInline(node: InlineNode, index: number, reveal: boolean) {
  switch (node.type) {
    case 'text':
      return reveal ? <StreamingWords key={index} text={node.text} /> : node.text
    case 'code':
      return <ReferenceCodeChip key={index} text={node.text} className={s.code} />
    case 'emphasis':
      return node.strong ? (
        <strong key={index}>
          <InlineRun nodes={node.children} />
        </strong>
      ) : (
        <em key={index}>
          <InlineRun nodes={node.children} />
        </em>
      )
    case 'strike':
      return (
        <s key={index}>
          <InlineRun nodes={node.children} />
        </s>
      )
    case 'link':
      return (
        <InlineLink key={index} href={node.href}>
          <InlineRun nodes={node.children} />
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
