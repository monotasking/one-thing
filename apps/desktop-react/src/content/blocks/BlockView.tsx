import { memo } from 'react'
import type { BlockModel } from '../model/blocks'
import { resolveBlock, type BlockCtx } from './registry'
import { BlockShell } from './shell/BlockShell'
import './index'

export const BlockView = memo(function BlockView({
  block,
  ctx,
}: {
  block: BlockModel
  ctx: BlockCtx
}) {
  return <BlockShell def={resolveBlock(block.kind)} model={block} ctx={ctx} />
})
