import { ContractError } from '@onething/contract/contract-define'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { WechatSettings } from './wechat-settings.js'

export interface WechatLandingSpot {
  readonly configured: string
  readonly spaceId: string
  readonly problem: string | null
}

const SPACE_GONE: ReadonlySet<string> = new Set(['SPACE_NOT_FOUND', 'SPACE_DELETING'])

export function unavailableReason(configured: string): string {
  return `设置的空间 ${configured} 不在空间清单里或正在删,新会话先落在缺省空间 ${DEFAULT_SPACE_ID}`
}

export class WechatLanding {
  private readonly open = new Set<string>()

  constructor(private readonly api: ExtensionApi) {}

  async watch(changed: () => void): Promise<void> {
    await this.api.spaces.each((space) => {
      this.open.add(space.spaceId)
      changed()
      space.onDispose(() => {
        this.open.delete(space.spaceId)
        changed()
      })
    })
  }

  spot(): WechatLandingSpot {
    const configured = this.api.settings.get<WechatSettings>().space
    if (this.open.has(configured)) return { configured, spaceId: configured, problem: null }
    return { configured, spaceId: DEFAULT_SPACE_ID, problem: unavailableReason(configured) }
  }

  async create(make: (spaceId: string) => Promise<string>): Promise<{ readonly id: string; readonly spaceId: string }> {
    const spot = this.spot()
    if (spot.problem !== null) this.unavailable(spot.configured)
    try {
      return { id: await make(spot.spaceId), spaceId: spot.spaceId }
    } catch (err) {
      if (spot.spaceId === DEFAULT_SPACE_ID || !(err instanceof ContractError) || !SPACE_GONE.has(err.code)) throw err
      this.unavailable(spot.configured)
      return { id: await make(DEFAULT_SPACE_ID), spaceId: DEFAULT_SPACE_ID }
    }
  }

  private unavailable(configured: string): void {
    this.api.log.warn('wechat landing space unavailable, using the default space', { configured, spaceId: DEFAULT_SPACE_ID })
  }
}
