export const BLOCK_STREAM = readBlockStreamFlag()

function readBlockStreamFlag(): boolean {
  try {
    return globalThis.localStorage?.getItem('onething.blockStream') !== 'off'
  } catch {
    return true
  }
}
