import type { ComponentType } from 'react'
import type { BlockCtx } from '../blocks/registry'
import type { ToolCardModel } from '../model/segments'

export interface ToolCardFaceProps {
  readonly card: ToolCardModel
  readonly ctx: BlockCtx
}

const FACES = new Map<string, ComponentType<ToolCardFaceProps>>()

export function registerToolCardFace(face: string, View: ComponentType<ToolCardFaceProps>): () => void {
  FACES.set(face, View)
  return () => {
    if (FACES.get(face) === View) FACES.delete(face)
  }
}

export function toolCardFaceOf(face: string | undefined): ComponentType<ToolCardFaceProps> | undefined {
  return face === undefined ? undefined : FACES.get(face)
}
