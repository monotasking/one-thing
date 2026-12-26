const SHELLS: ReadonlySet<string> = new Set(['zsh', 'bash', 'fish', 'sh', 'dash', 'ksh', 'tcsh', 'nu', 'pwsh'])
const PLACE = /^(?:[^\s@]+@[^\s:]+:\s*)?((?:~|\/|\.\.)\S*)$/

function lastPart(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() || path
}

export function terminalTabName(title: string, cwd: string | undefined): { text: string; note?: string } {
  const shown = title.trim()
  const place = PLACE.exec(shown)?.[1]
  if (place) return { text: lastPart(place) }
  if (!cwd) return { text: shown }
  const text = lastPart(cwd)
  const idle = !shown || shown === text || SHELLS.has(shown.replace(/^-/, ''))
  return idle ? { text } : { text, note: shown }
}
