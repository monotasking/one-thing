import type { ShowOpenDialogRequest, ShowOpenDialogResponse } from '@shared/contracts/client-action'
import { showNativeOpenDialog } from '../platform/host'

export interface DialogPort {
  showOpen(request: ShowOpenDialogRequest): Promise<ShowOpenDialogResponse>
}

let port: DialogPort | undefined

export function configureDialogPort(next: DialogPort | undefined): void {
  port = next
  pending = undefined
}

async function realPort(): Promise<DialogPort> {
  return { showOpen: (request) => showNativeOpenDialog(request) }
}

let pending: Promise<DialogPort> | undefined

export function dialogPort(): Promise<DialogPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}

export type PickDirectoryOutcome =
  | { kind: 'picked'; path: string }
  | { kind: 'canceled' }
  | { kind: 'unavailable' }

export async function pickDirectoryNative(
  options: { title?: string; defaultPath?: string } = {},
): Promise<PickDirectoryOutcome> {
  let response: ShowOpenDialogResponse
  try {
    const p = await dialogPort()
    response = await p.showOpen({
      properties: ['openDirectory', 'createDirectory'],
      title: options.title,
      defaultPath: options.defaultPath,
    })
  } catch {
    return { kind: 'unavailable' }
  }
  if (response.unavailable) return { kind: 'unavailable' }
  const path = response.filePaths[0]
  if (response.canceled || !path) return { kind: 'canceled' }
  return { kind: 'picked', path }
}
