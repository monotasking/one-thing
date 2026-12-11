import { useCallback, useRef } from 'react'
import type { CSSProperties } from 'react'
import { Unlink } from '../../components/icons'
import { useT } from '../../i18n'
import { IconButton } from '../../ui/IconButton'
import { Splitter } from '../../ui/Splitter'
import { ContentSlot } from '../../workbench/PaneLeaf'
import { unpairTab } from '../../workbench/drop-commit'
import { contentKindOf, refId, registerContentKind, residencyLevelOf } from '../../workbench/kinds'
import {
  PAIR_RATIO_DEFAULT,
  PAIR_RATIO_MAX,
  PAIR_RATIO_MIN,
  useWorkbenchStore,
} from '../../workbench/store'
import { leavesOf } from '../../workbench/tree'
import { useLiveTitleStore } from '../../stage/live-title'
import { titleTipText } from '../model/title-tip'
import { PAIR_JOIN, PAIR_KIND, pairPartsOf, pairRefOf } from './pair-ref'
import type { LiveTitle } from '../../stage/live-title'
import type { ContentKind, ContentRef } from '../../workbench/kinds'
import type { PaneNode } from '../../workbench/tree'
import s from './pair.module.css'


function titleOfPart(part: ContentRef, titles: Record<string, LiveTitle>): LiveTitle {
  const live = titles[refId(part)]
  const still = contentKindOf(part.kind)?.title(part)
  return {
    text: live?.text ?? still?.text ?? part.key,
    dirty: live?.dirty ?? still?.dirty ?? false,
    tip: live?.tip ?? still?.tip,
  }
}

function liveTitles(): Record<string, LiveTitle> {
  return useLiveTitleStore.getState().titles
}

function seatOfPair(regions: Readonly<Record<string, PaneNode>>, id: string):
  | { leafId: string; index: number }
  | null {
  for (const tree of Object.values(regions)) {
    for (const leaf of leavesOf(tree)) {
      const at = leaf.tabs.findIndex((tab) => refId(tab) === id)
      if (at >= 0) return { leafId: leaf.id, index: at }
    }
  }
  return null
}

function PairPane({ contentRef }: { contentRef: ContentRef }) {
  const tr = useT()
  const id = refId(contentRef)
  const parts = pairPartsOf(contentRef)
  const titles = useLiveTitleStore((st) => st.titles)
  const ratio = useWorkbenchStore((st) => st.pairRatios[id] ?? PAIR_RATIO_DEFAULT)
  const setPairRatio = useWorkbenchStore((st) => st.setPairRatio)
  const boxRef = useRef<HTMLDivElement>(null)

  const unpair = useCallback(() => {
    const seat = seatOfPair(useWorkbenchStore.getState().regions, id)
    if (seat) unpairTab(seat.leafId, seat.index)
  }, [id])

  if (!parts) {
    return <p className={s.head}>{tr('workbench.pairBroken')}</p>
  }

  return (
    <div
      ref={boxRef}
      className={s.pair}
      data-testid={`pair:${id}`}
      style={{ '--pair-split': `${ratio}` } as CSSProperties}
    >
      <PairSide part={parts[0]} titles={titles} side="left" />
      <div className={s.seam}>
        <Splitter
          containerRef={boxRef}
          value={ratio}
          min={PAIR_RATIO_MIN}
          max={PAIR_RATIO_MAX}
          defaultValue={PAIR_RATIO_DEFAULT}
          label={tr('workbench.pairSplitter')}
          liveVar="--pair-split"
          liveTarget={boxRef}
          testId={`pair-splitter:${id}`}
          onCommit={(next) => setPairRatio(id, next)}
        />
        
        <IconButton
          icon={Unlink}
          size="xs"
          className={s.seamHandle}
          label={tr('workbench.unpair')}
          testId={`pair-unpair:${id}`}
          onClick={unpair}
        />
      </div>
      <PairSide part={parts[1]} titles={titles} side="right" />
    </div>
  )
}

function PairSide({
  part,
  titles,
  side,
}: {
  part: ContentRef
  titles: Record<string, LiveTitle>
  side: 'left' | 'right'
}) {
  const title = titleOfPart(part, titles)
  const id = refId(part)
  return (
    <section className={s.pane} aria-label={title.text} data-pair-side={side}>
      
      <div className={s.body}>
        <ContentSlot id={id} />
      </div>
    </section>
  )
}

export const pairContentKind: ContentKind = {
  id: PAIR_KIND,
  singleton: false,
  composite: {
    parts: (ref) => pairPartsOf(ref) ?? [],
    compose: (a, b) => {
      if (a.kind === PAIR_KIND || b.kind === PAIR_KIND) return null
      if (a.kind === b.kind && a.key === b.key) return null
      if (residencyLevelOf(a) !== residencyLevelOf(b)) return null
      return pairRefOf(a, b)
    },
  },
  title: (ref) => {
    const parts = pairPartsOf(ref)
    if (!parts) return { text: ref.key }
    const titles = liveTitles()
    const a = titleOfPart(parts[0], titles)
    const b = titleOfPart(parts[1], titles)
    return {
      text: `${a.text}${PAIR_JOIN}${b.text}`,
      dirty: a.dirty === true || b.dirty === true,
      tip: `${titleTipText(a.tip) ?? a.text}${PAIR_JOIN}${titleTipText(b.tip) ?? b.text}`,
    }
  },
  level: (ref) => {
    const left = pairPartsOf(ref)?.[0]
    return left ? residencyLevelOf(left) : 'space'
  },
  icon: (ref) => {
    const parts = pairPartsOf(ref)
    const left = parts?.[0]
    return (left && contentKindOf(left.kind)?.icon(left)) ?? 'Columns2'
  },
  render: (ref) => <PairPane contentRef={ref} />,
  beforeClose: async (ref) => {
    for (const part of pairPartsOf(ref) ?? []) {
      const answer = await contentKindOf(part.kind)?.beforeClose?.(part)
      if (answer === 'cancel') return 'cancel'
    }
    return 'close'
  },
  dispose: (ref) => {
    for (const part of pairPartsOf(ref) ?? []) contentKindOf(part.kind)?.dispose?.(part)
  },
  tabWide: true,
}

registerContentKind(pairContentKind, import.meta.hot)
