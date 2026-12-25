import { promises as fs } from 'node:fs'
import os from 'node:os'

interface FlushableHandle {
  readonly fd: number
  sync(): Promise<void>
  datasync(): Promise<void>
}

async function skipPhysicalDiskFlush(this: FlushableHandle): Promise<void> {
  if (this.fd < 0) throw Object.assign(new Error('file closed'), { code: 'EBADF' })
}

const probe = await fs.open(os.devNull, 'r')
const fileHandle = Object.getPrototypeOf(probe) as FlushableHandle
await probe.close()
fileHandle.sync = skipPhysicalDiskFlush
fileHandle.datasync = skipPhysicalDiskFlush
process.env.ONETHING_NEXT_MODEL_LISTS = 'off'
process.env.ONETHING_NEXT_MODELS_DEV = 'off'
for (const name of Object.keys(process.env)) if (/_API_KEY$|^HF_TOKEN$|^LM_API_TOKEN$/.test(name)) delete process.env[name]
