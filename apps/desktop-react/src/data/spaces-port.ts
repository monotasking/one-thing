import { chooseBackend } from './backends'
import type {
  SpacesCreateRequest,
  SpacesCreateResponse,
  SpacesListResponse,
  SpacesRemoveResponse,
  SpacesUpdateRequest,
  SpacesUpdateResponse,
} from '@shared/ipc/spaces'

export interface SpacesAbilities {
  readonly recolor: boolean
  readonly copyFrom: boolean
  readonly removeTakesSessions: boolean
}

export const LEGACY_SPACES_ABILITIES: SpacesAbilities = { recolor: true, copyFrom: false, removeTakesSessions: false }

export const SPACE_REMOVE_INCOMPLETE = 'INCOMPLETE'

export interface SpacesPort {
  readonly abilities?: SpacesAbilities
  ready(): Promise<unknown>
  list(): Promise<SpacesListResponse>
  create(request: SpacesCreateRequest & { readonly copyFrom?: string }): Promise<SpacesCreateResponse>
  update(request: SpacesUpdateRequest): Promise<SpacesUpdateResponse>
  remove(id: string): Promise<SpacesRemoveResponse>
}

let port: SpacesPort | undefined

export function configureSpacesPort(next: SpacesPort | undefined): void {
  port = next
}

const legacyPort = (): Promise<SpacesPort> => import('./spaces-port-legacy').then((m) => m.legacySpacesPort())
const nextPort = (): Promise<SpacesPort> => import('./next/spaces-next').then((m) => m.nextSpacesPort())

export function spacesPort(): Promise<SpacesPort> {
  if (port) return Promise.resolve(port)
  return chooseBackend({ legacy: legacyPort, next: nextPort })
}
