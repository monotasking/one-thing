import type { ExtensionApi } from '@onething/backend-next/extension'
import type { ComputerDriver, ComputerDriverAvailability, ComputerDriverProvider } from './computer-driver.js'

export const COMPUTER_DRIVER_AUTO = 'auto'

export interface ComputerDriverRow {
  readonly id: string
  readonly name: string
  readonly priority: number
  readonly availability: ComputerDriverAvailability
}

export class ComputerDriverUnavailableError extends Error {
  override readonly name = 'ComputerDriverUnavailableError'
}

/**
 * 驱动登记表:每家驱动自述一行(id、优先级、怎么判断可用),扩展按设置选。
 * 选定的那家不可用就报错,不偷偷换一家;auto 选可用的里面优先级最高的。
 */
export class ComputerDrivers {
  private readonly providers = new Map<string, ComputerDriverProvider>()
  private current: { readonly id: string; readonly driver: ComputerDriver } | null = null

  constructor(private readonly api: ExtensionApi) {}

  register(provider: ComputerDriverProvider): () => void {
    if (this.providers.has(provider.id)) throw new Error(`电脑操控驱动重名:${provider.id}`)
    this.providers.set(provider.id, provider)
    return () => {
      if (this.providers.get(provider.id) !== provider) return
      this.providers.delete(provider.id)
      if (this.current?.id === provider.id) void this.drop()
    }
  }

  async rows(): Promise<readonly ComputerDriverRow[]> {
    const sorted = [...this.providers.values()].sort((a, b) => b.priority - a.priority)
    return Promise.all(sorted.map(async (provider) => ({ id: provider.id, name: provider.name, priority: provider.priority, availability: await detectQuietly(provider) })))
  }

  /** 当前在用的驱动 id;还没建过时为 null。 */
  activeId(): string | null {
    return this.current?.id ?? null
  }

  async driverFor(choice: string): Promise<ComputerDriver> {
    return (await this.picked(choice)).driver
  }

  /** 与 driverFor 同一家,多交 id 与名字(设置页说「此刻用的是哪一家」)。 */
  async picked(choice: string): Promise<{ readonly id: string; readonly name: string; readonly driver: ComputerDriver }> {
    const provider = await this.pick(choice)
    if (this.current?.id !== provider.id) {
      await this.drop()
      this.current = { id: provider.id, driver: provider.create(this.api) }
      this.api.log.info('computer driver selected', { driver: provider.id, choice })
    }
    return { id: provider.id, name: provider.name, driver: this.current.driver }
  }

  async drop(): Promise<void> {
    const current = this.current
    this.current = null
    await current?.driver.close().catch((err: unknown) => { this.api.log.warn('computer driver close failed', { driver: current.id, err }) })
  }

  private async pick(choice: string): Promise<ComputerDriverProvider> {
    if (choice !== COMPUTER_DRIVER_AUTO) {
      const provider = this.providers.get(choice)
      if (provider === undefined) throw new ComputerDriverUnavailableError(`设置里选的电脑操控驱动 ${choice} 不存在`)
      const availability = await detectQuietly(provider)
      if (!availability.available) throw new ComputerDriverUnavailableError(`电脑操控驱动 ${provider.name} 不可用:${availability.reason ?? '原因不明'}`)
      return provider
    }
    const rows = await this.rows()
    const usable = rows.find((row) => row.availability.available)
    if (usable === undefined) {
      const reasons = rows.map((row) => `${row.name}:${row.availability.reason ?? '不可用'}`)
      throw new ComputerDriverUnavailableError(reasons.length === 0 ? '没有登记任何电脑操控驱动' : `没有可用的电脑操控驱动(${reasons.join(';')})`)
    }
    const provider = this.providers.get(usable.id)
    if (provider === undefined) throw new ComputerDriverUnavailableError(`电脑操控驱动 ${usable.id} 刚被拿掉`)
    return provider
  }
}

async function detectQuietly(provider: ComputerDriverProvider): Promise<ComputerDriverAvailability> {
  try {
    return await provider.detect()
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : String(err) }
  }
}
