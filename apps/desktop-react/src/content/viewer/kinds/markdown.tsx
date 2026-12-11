import { useMemo } from 'react'
import { parseMarkdown } from '../../markdown/parse'
import { blockKey } from '../../assemble/key'
import { BlockView } from '../../blocks/BlockView'
import chat from '../../ChatStream.module.css'
import { ReferenceHost } from '../../../references/host-context'
import { registerViewer, disposeRegistrations } from '../registry'
import type { ViewerBodyProps, ViewerViewMode } from '../registry'
import { CodeCanvas, splitLines } from './code'
import s from '../FileViewer.module.css'

export function MarkdownCanvas({ path, source }: { path: string; source: string }) {
  const parsed = useMemo(() => parseMarkdown(source), [source])
  const origin = `viewer:${path}`
  const baseDir = path.slice(0, path.lastIndexOf('/'))

  return (
    <ReferenceHost cwd={baseDir || undefined}>
      <div className={`${s.prose} ${chat.row} typeset`} data-testid="viewer-markdown">
        {parsed.map(({ block, offset }, index) => (
          <BlockView
            key={blockKey(origin, index, block, offset)}
            block={block}
            ctx={{ messageId: origin, streaming: false, baseDir: baseDir || undefined }}
          />
        ))}
      </div>
    </ReferenceHost>
  )
}

function MarkdownBody({ file, view }: ViewerBodyProps) {
  if (file.kind !== 'markdown') return null
  if (view.showSource) {
    return (
      <CodeCanvas
        source={file.content}
        lang="markdown"
        wrap={view.wrap}
        currentLine={view.currentLine}
      />
    )
  }
  return <MarkdownCanvas path={file.path} source={file.content} />
}

const MARKDOWN_VIEW_MODES = [
  { id: 'rendered', labelKey: 'viewer.mdRendered', on: (v) => !v.showSource, patch: { showSource: false } },
  { id: 'source', labelKey: 'viewer.mdSource', on: (v) => v.showSource, patch: { showSource: true } },
] as const satisfies readonly ViewerViewMode[]

registerViewer({
  id: 'markdown',
  match: (file) => file.kind === 'markdown',
  Body: MarkdownBody,
  viewModes: MARKDOWN_VIEW_MODES,
  viewModesLabelKey: 'viewer.mdView',
  editable: true,
  lineCount: ({ file, view }) =>
    file.kind === 'markdown' && view.showSource ? splitLines(file.content).length : undefined,
  statusItems: ({ view, onView }) =>
    view.showSource
      ? [
          {
            id: 'wrap',
            labelKey: 'viewer.wrap',
            on: view.wrap,
            onToggle: () => onView({ wrap: !view.wrap }),
          },
        ]
      : [],
  status: ({ file, view }) =>
    file.kind === 'markdown'
      ? [view.showSource ? 'markdown' : 'markdown · rendered', 'UTF-8'].join(' · ')
      : undefined,
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeRegistrations({ viewers: ['markdown'] }))
}
