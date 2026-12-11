import type { BlockModel } from '../../model/blocks'


export type BlockId = string

export interface BlockOpenEvent {
  op: 'open'
  id: BlockId
  kind: string
  model: BlockModel
}

export interface BlockAppendEvent {
  op: 'append'
  id: BlockId
  model: BlockModel
}

export interface BlockTailEvent {
  op: 'tail'
  id: BlockId
  model: BlockModel
}

export interface BlockCloseEvent {
  op: 'close'
  id: BlockId
}

export interface BlockRetractEvent {
  op: 'retract'
  id: BlockId
}

export interface ContainerOpenEvent {
  op: 'open-container'
  id: BlockId
  kind: string
}

export interface ContainerCloseEvent {
  op: 'close-container'
  id: BlockId
}

export type BlockEvent =
  | BlockOpenEvent
  | BlockAppendEvent
  | BlockTailEvent
  | BlockCloseEvent
  | BlockRetractEvent
  | ContainerOpenEvent
  | ContainerCloseEvent

const STRUCTURAL = new Set<BlockEvent['op']>([
  'open',
  'append',
  'close',
  'retract',
  'open-container',
  'close-container',
])

export function isStructuralEvent(event: BlockEvent): boolean {
  return STRUCTURAL.has(event.op)
}
