import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronUp, ChevronDown, TriangleAlert } from '../../components/icons'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Tooltip } from '../../ui/Tooltip'
import { FocusScope } from '../../focus/FocusScope'
import { useT } from '../../i18n'
import { useQuery } from '../../data/kernel'
import {
  fileQueryOf,
  statusQuery,
  useChangesLive,
  useFileLive,
} from '../../data/changes-source'
import { CodeLines, splitLines } from '../code/CodeLines'
import { lineDiff } from '../code/line-diff'
import { ChangeMap } from './ChangeMap'
import { splitPath } from './ChangeList'
import type { GitChangedFile, GitFileText } from '../../data/changes-source'
import s from './ChangesPanel.module.css'
import { Alert, AlertAction, AlertDescription } from '../../ui/Alert'


export interface ChangeFileViewProps {
  root: string
  path: string
  owner?: string
}

export function ChangeFileView({ root, path, owner }: ChangeFileViewProps) {
  const t = useT()
  useChangesLive(root)
  useFileLive(root, path)

  const status = useQuery(statusQuery.get(root))
  const snapshot = useQuery(fileQueryOf(root, path))
  const view = snapshot.data
  const bodyRef = useRef<HTMLDivElement | null>(null)

  const row: GitChangedFile | undefined = status.data?.files?.find((f) => f.path === path)
  const gone = status.data !== undefined && row === undefined

  const diff = useMemo(() => {
    if (!view) return undefined
    if (view.head?.binary || view.work?.binary) return undefined
    return lineDiff(textLines(view.head), textLines(view.work))
  }, [view])

  const blocks = diff?.blocks ?? []
  const [active, setActive] = useState(0)

  const picked = useRef(false)
  useEffect(() => {
    picked.current = false
    setActive(0)
  }, [path])
  useEffect(() => {
    if (picked.current || blocks.length === 0) return
    picked.current = true
    setActive(0)
  }, [blocks.length])

  const at = blocks.length === 0 ? 0 : Math.min(active, blocks.length - 1)
  const currentRow = blocks.length === 0 ? -1 : blocks[at]

  const goTo = (next: number) => {
    setActive(next)
    const body = bodyRef.current
    const line = body?.querySelector<HTMLElement>(`[data-line-index="${blocks[next]}"]`)
    if (!body || !line) return
    body.scrollTop = Math.max(0, line.offsetTop - body.clientHeight / 2)
  }

  const step = (delta: number) => {
    if (blocks.length === 0) return
    goTo((at + delta + blocks.length) % blocks.length)
  }

  const name = splitPath(path)
  const binary = Boolean(view?.head?.binary || view?.work?.binary)
  const truncated = Boolean(view?.head?.truncated || view?.work?.truncated)
  const showDiff = !gone && !binary && diff !== undefined && diff.blocks.length > 0

  const body = (
    <>
      <div
        className={s.body}
        ref={bodyRef}
        tabIndex={-1}
        data-testid="changes-body"
        data-change-body-path={path}
      >
        
        <div className={s.bodyHead}>
          <Tooltip content={path}>
            <span className={s.bodyPath}>
              <span className={s.bodyPathDir}>{name.dir}</span>
              <span className={s.bodyPathName}>{name.name}</span>
            </span>
          </Tooltip>
          {row?.add ? <span className={s.statAdd}>{`+${row.add}`}</span> : null}
          {row?.del ? <span className={s.statDel}>{`−${row.del}`}</span> : null}
          {showDiff && blocks.length > 0 && (
            <span className={s.navGroup} data-testid="changes-nav">
              <IconButton
                icon={ChevronUp}
                size="xs"
                label={t('diff.prevChange')}
                testId="changes-prev"
                onClick={() => step(-1)}
              />
              
              <span
                className={s.navCount}
                data-testid="changes-nav-count"
                aria-label={t('diff.changeAt', { k: at + 1, n: blocks.length })}
              >
                {`${at + 1} / ${blocks.length}`}
              </span>
              <IconButton
                icon={ChevronDown}
                size="xs"
                label={t('diff.nextChange')}
                testId="changes-next"
                onClick={() => step(1)}
              />
            </span>
          )}
        </div>

        
        {snapshot.error && (
          <div className={s.notice}>
            <Alert variant="destructive" data-testid="changes-body-error">
              <TriangleAlert strokeWidth={1.75} aria-hidden="true" />
              <AlertDescription>{snapshot.error}</AlertDescription>
              <AlertAction>
                <Button size="xs" variant="outline" onClick={() => void fileQueryOf(root, path).refetch()}>
                  {t('diff.retry')}
                </Button>
              </AlertAction>
            </Alert>
          </div>
        )}

        {gone ? (
          <p className={s.bodyNote} data-testid="changes-body-gone">
            {t('diff.noDiff')}
          </p>
        ) : binary ? (
          <p className={s.bodyNote} data-testid="changes-body-binary">
            {t('diff.fileBinary')}
          </p>
        ) : showDiff && diff ? (
          <>
            <CodeLines
              lines={diff.lines}
              numbers="both"
              signs
              skip
              currentLine={0}
              rowAttrs={(_line, index) => ({
                'data-line-index': String(index),
                'data-current': index === currentRow ? 'true' : undefined,
              })}
            />
            {truncated && (
              <p className={s.bodyNote} data-testid="changes-body-truncated">
                {t('diff.fileTruncated')}
              </p>
            )}
          </>
        ) : snapshot.phase === 'initial' ? (
          <div className={s.skel} aria-hidden="true" data-testid="changes-body-skeleton">
            <span className={`${s.skelBar} ${s.skelBar1}`} />
            <span className={`${s.skelBar} ${s.skelBar2}`} />
            <span className={`${s.skelBar} ${s.skelBar3}`} />
          </div>
        ) : (
          !snapshot.error && (
            <p className={s.bodyNote} data-testid="changes-body-empty">
              {t('diff.noDiff')}
            </p>
          )
        )}
      </div>
      {showDiff && diff && <ChangeMap lines={diff.lines} blocks={blocks} active={at} onPick={goTo} />}
    </>
  )

  if (!owner) {
    return (
      <div className={s.fileArea} data-testid="changes-file-view" data-change-inline="true">
        {body}
      </div>
    )
  }

  return (
    <FocusScope
      scope="diff"
      owner={owner}
      restingTarget={() => bodyRef.current}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.fileArea} data-testid="changes-file-view">
          {body}
        </div>
      )}
    </FocusScope>
  )
}

function textLines(version: GitFileText | null | undefined): string[] {
  if (!version || version.binary) return []
  return version.text ? splitLines(version.text) : []
}
