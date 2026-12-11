import type { ContractClient } from '@onething/client-next/client-next-client'
import { spacesContract, type SpaceCard, type SpacesContract } from '@onething/contract/spaces'
import type { SpaceRecord } from '@shared/ipc/spaces'
import { useWorkspaceStore } from '../../workspace/store'
import { SPACE_REMOVE_INCOMPLETE, type SpacesAbilities, type SpacesPort } from '../spaces-port'
import { nextApi, whenNextConnected } from './next-connection'


export function spaceRecordsOf(cards: readonly SpaceCard[]): SpaceRecord[] {
  return cards.filter((card) => !card.deleting).map((card) => ({ id: card.id, name: card.name, createdAt: card.createdAt }))
}

export async function syncNextSpaces(
  api: () => Promise<ContractClient<SpacesContract>> = () => nextApi(spacesContract),
): Promise<void> {
  const cards = await (await api()).queries.list({})
  useWorkspaceStore.setState({ spaces: spaceRecordsOf(cards), status: 'ready', error: undefined })
}


export const NEXT_SPACES_ABILITIES: SpacesAbilities = { recolor: false, copyFrom: true, removeTakesSessions: true }

const REMOVE_CODES: Readonly<Record<string, string>> = {
  DEFAULT_SPACE_UNDELETABLE: 'DEFAULT_SPACE',
  SPACE_NOT_FOUND: 'NOT_FOUND',
  SPACE_DELETE_INCOMPLETE: SPACE_REMOVE_INCOMPLETE,
}

function failureOf(error: unknown): { success: false; error: string; code?: string } {
  const code = (error as { code?: unknown } | null)?.code
  return { success: false, error: error instanceof Error ? error.message : String(error), ...(typeof code === 'string' ? { code } : {}) }
}

function recordOf(card: SpaceCard): SpaceRecord {
  return { id: card.id, name: card.name, createdAt: card.createdAt }
}

export function nextSpacesPort(api: () => Promise<ContractClient<SpacesContract>> = () => nextApi(spacesContract)): SpacesPort {
  return {
    abilities: NEXT_SPACES_ABILITIES,
    ready: () => whenNextConnected(),
    list: async () => {
      try {
        return { success: true, spaces: spaceRecordsOf(await (await api()).queries.list({})) }
      } catch (error) {
        return failureOf(error)
      }
    },
    create: async (request) => {
      try {
        const card = await (await api()).commands.create({ name: request.name, ...(request.copyFrom ? { copyFrom: request.copyFrom } : {}) })
        return { success: true, space: recordOf(card) }
      } catch (error) {
        return failureOf(error)
      }
    },
    update: async (request) => {
      if (request.name === undefined) return { success: false, error: 'recolor is not supported' }
      try {
        return { success: true, space: recordOf(await (await api()).commands.rename({ spaceId: request.id, name: request.name })) }
      } catch (error) {
        return failureOf(error)
      }
    },
    remove: async (id) => {
      try {
        await (await api()).commands.delete({ spaceId: id })
        return { success: true, removed: true }
      } catch (error) {
        const failure = failureOf(error)
        return { ...failure, ...(failure.code && REMOVE_CODES[failure.code] ? { code: REMOVE_CODES[failure.code] } : {}) }
      }
    },
  }
}
