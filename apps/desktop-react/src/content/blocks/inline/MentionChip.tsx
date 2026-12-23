import { useReferenceHost } from '../../../references/host-context'
import { inlineMention } from '../../inline-mentions'

export function MentionChip({ match, plain = false }: { match: RegExpExecArray; plain?: boolean }) {
  const { sessionId } = useReferenceHost()
  const Mention = inlineMention()?.Component
  if (Mention === undefined || sessionId === undefined) return <>{match[0]}</>
  return <Mention sessionId={sessionId} match={match} plain={plain} />
}
