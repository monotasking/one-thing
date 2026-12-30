import type { FleetRow } from './external-fleet.js'

const keyOf = ({ state, version, problem }: FleetRow): string => JSON.stringify([state, version, problem])

export class ExternalNews {
  private told = new Map<string, string>()

  since(rows: readonly FleetRow[]): FleetRow[] {
    const fresh = rows.filter((row) => this.told.get(row.id) !== keyOf(row))
    this.told = new Map(rows.map((row) => [row.id, keyOf(row)]))
    return fresh
  }
}
