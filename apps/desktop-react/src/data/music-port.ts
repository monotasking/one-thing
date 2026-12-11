import { ResourcePortSlot, type ResourceEventFact, type ResourcePort } from './resource-port'



export type MusicResourceEvent = ResourceEventFact

export type MusicPort = ResourcePort

const slot = new ResourcePortSlot()

export function configureMusicPort(next: MusicPort | undefined): void {
  slot.configure(next)
}

export function musicPort(): Promise<MusicPort> {
  return slot.get()
}
