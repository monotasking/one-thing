import { useMemo } from 'react'
import '../references'
import { ReferenceChip } from '../references/ReferenceChip'
import { segmentReferenceParts, segmentReferenceText } from '../references/segment'
import type { ResolvedSegment, TextSegmentValue } from '../references/segment'
import type { ReferencePart } from '../references/kind'


export type UserContentPart = ReferencePart

export type UserSegment = { kind: string } & Record<string, string | undefined>

export function segmentUserMessage(text: string): UserSegment[] {
  return segmentReferenceText(text).map((seg) => seg.value as UserSegment)
}

export function segmentUserParts(parts: readonly UserContentPart[]): UserSegment[] {
  return segmentReferenceParts(parts).map((seg) => seg.value as UserSegment)
}

function SegmentView({ seg }: { seg: ResolvedSegment }) {
  if (seg.kindId === null) return <>{(seg.value as TextSegmentValue).text}</>
  return <ReferenceChip kindId={seg.kindId} value={seg.value} />
}

export function SegmentsView({ segments }: { segments: readonly ResolvedSegment[] }) {
  return (
    <>
      {segments.map((seg, i) => (
        <SegmentView key={i} seg={seg} />
      ))}
    </>
  )
}

export function UserMessageBody({
  text,
  parts,
  segments,
}: {
  text?: string
  parts?: readonly UserContentPart[]
  segments?: readonly ResolvedSegment[]
}) {
  const resolved = useMemo(
    () =>
      segments
      ?? (parts && parts.length > 0
        ? segmentReferenceParts(parts)
        : segmentReferenceText(text ?? '')),
    [segments, text, parts],
  )
  return <SegmentsView segments={resolved} />
}
