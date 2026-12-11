import type { InlineNode } from './inline'


export interface DiffHunk {
  oldStart?: number
  newStart?: number
  header?: string
  lines: DiffLine[]
}

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx'
  text: string
}

export type BlockModel =
  | { kind: 'paragraph'; inline: InlineNode[] }
  | { kind: 'heading'; level: 1 | 2 | 3; inline: InlineNode[] }
  | { kind: 'list'; ordered: boolean; items: ListItemModel[] }
  | { kind: 'quote'; blocks: BlockModel[] }
  | { kind: 'code'; lang: string | null; source: string; file?: string; closed: boolean; numbers?: 'single' }
  | { kind: 'table'; caption?: string; head: InlineNode[][]; rows: InlineNode[][][] }
  | { kind: 'figure'; figKind: string; source: string; title?: string }
  | { kind: 'math'; source: string; closed: boolean }
  | { kind: 'image'; ref: ImageRef; alt: string; title?: string }
  | { kind: 'diff'; file?: string; source: string; hunks: DiffHunk[]; stat: { add: number; del: number } }
  | {
      kind: 'terminal'
      command: string
      cwd?: string
      output: string
      status?: { text: string; tone: 'ok' | 'bad' }
    }
  | { kind: 'sources'; items: readonly { title: string; url: string; domain?: string }[] }
  | { kind: 'divider' }
  | { kind: 'properties'; entries: PropertyEntry[]; source: string }
  | { kind: 'source-fallback'; reason: string; source: string }

export type ImageRef = { kind: 'url'; url: string } | { kind: 'embed'; target: string }

export type PropertyValue =
  | { type: 'text'; text: string }
  | { type: 'number'; text: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'list'; items: string[] }

export interface PropertyEntry {
  readonly key: string
  readonly value: PropertyValue
}

export type BlockKind = BlockModel['kind']

export const SOURCE_FALLBACK_KIND = 'source-fallback' satisfies BlockKind

export interface ListItemModel {
  readonly blocks: BlockModel[]
  readonly checked: boolean | null
}
