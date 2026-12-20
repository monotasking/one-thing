import type { MessageKey } from '../../../i18n'
import type { BlockAction } from '../registry'
import { exportSvgAsPng } from './export-png'
import { hasBlockRunPort, type BlockRunRequest } from './run-port'
import { getLogger } from '../../../services/log'


export type ZoomContent = { svg: string } | { image: { src: string; alt: string } }

export interface BlockActionRuntime {
  toggleSource(): void
  openZoom(content: ZoomContent): void
  runScript(request: BlockRunRequest): Promise<void>
}

export function blockActionLabelKey(action: BlockAction, sourceOpen: boolean): MessageKey | undefined {
  switch (action.verb) {
    case 'copy':
      if (action.what === 'source') return 'block.action.copySource'
      if (action.what === 'markdown') return 'block.action.copyMarkdown'
      if (action.what === 'csv') return 'block.action.copyCsv'
      return undefined
    case 'view-source':
      return sourceOpen ? 'block.action.hideSource' : 'block.action.viewSource'
    case 'download':
      if (action.what === 'png') return 'block.action.downloadPng'
      if (action.what === 'csv') return 'block.action.downloadCsv'
      if (action.what === 'markdown') return 'block.action.downloadMarkdown'
      return undefined
    case 'zoom':
      return 'block.action.zoom'
    case 'run':
      return 'block.action.run'
  }
}

export function blockActionIconName(action: BlockAction, sourceOpen: boolean): string {
  switch (action.verb) {
    case 'copy':
      return 'Copy'
    case 'view-source':
      return sourceOpen ? 'EyeOff' : 'Eye'
    case 'download':
      return 'Download'
    case 'zoom':
      return 'Maximize2'
    case 'run':
      return 'Play'
  }
}

export function isBlockActionRunnable(action: BlockAction): boolean {
  switch (action.verb) {
    case 'copy':
    case 'view-source':
      return true
    case 'download':
      if (action.text !== undefined) return true
      return action.what === 'png' && action.svg !== undefined
    case 'zoom':
      return action.svg !== undefined || action.image !== undefined
    case 'run':
      return hasBlockRunPort()
  }
}

export async function runBlockAction(
  action: BlockAction,
  runtime: BlockActionRuntime,
): Promise<boolean | undefined> {
  switch (action.verb) {
    case 'copy': {
      const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
      if (!clipboard?.writeText) return false
      return clipboard.writeText(action.text).then(() => true, () => false)
    }
    case 'view-source':
      runtime.toggleSource()
      return
    case 'download': {
      if (action.text !== undefined) {
        downloadText(action.text, action.filename, action.what === 'csv' ? 'text/csv' : 'text/markdown')
        return
      }
      const svg = action.svg?.()
      if (svg) await exportSvgAsPng(svg, action.filename)
      return
    }
    case 'zoom': {
      const svg = action.svg?.()
      if (svg) {
        runtime.openZoom({ svg })
        return
      }
      const image = action.image?.()
      if (image) runtime.openZoom({ image })
      return
    }
    case 'run': {
      await runtime
        .runScript({ shell: action.shell, script: action.script })
        .catch((error: unknown) => {
          getLogger('content.blocks.run').warn('跑这段脚本没成功', undefined, error)
        })
      return
    }
  }
}

function downloadText(text: string, filename: string, type: string): void {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}
