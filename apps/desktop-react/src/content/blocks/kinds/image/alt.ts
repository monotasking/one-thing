const MEDIA_ID_MARK = /\s*\|\s*mediaId:[^|\s]*/g

export function displayAlt(alt: string): string {
  if (!alt.includes('mediaId:')) return alt
  return alt.replace(MEDIA_ID_MARK, '').trim()
}
