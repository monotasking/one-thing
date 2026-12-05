export function downloadTextFile(filename: string, text: string, type: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false
  if (typeof URL.createObjectURL !== 'function') return false
  try {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
    return true
  } catch {
    return false
  }
}
