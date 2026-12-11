import { NOOP_GEOMETRY_REPORT, type GeometryReport } from '../geometry-report'

const ports = new Map<string, GeometryReport>()

export function registerGeometryPort(sessionId: string, report: GeometryReport): () => void {
  ports.set(sessionId, report)
  return () => {
    if (ports.get(sessionId) === report) ports.delete(sessionId)
  }
}

export function geometryPortOf(sessionId: string): GeometryReport {
  return ports.get(sessionId) ?? NOOP_GEOMETRY_REPORT
}

export function resetGeometryPorts(): void {
  ports.clear()
}

if (import.meta.hot) import.meta.hot.dispose(() => resetGeometryPorts())
