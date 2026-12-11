
export interface BlockRunRequest {
  shell: 'bash'
  script: string
  sessionId?: string
  baseDir?: string
}

export interface BlockRunPort {
  run(request: BlockRunRequest): Promise<void>
}

let port: BlockRunPort | undefined

export function configureBlockRunPort(next: BlockRunPort | undefined): void {
  port = next
}

export function blockRunPort(): BlockRunPort | undefined {
  return port
}

export function hasBlockRunPort(): boolean {
  return port !== undefined
}
