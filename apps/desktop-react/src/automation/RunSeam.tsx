import { Seam, SeamLabel, SeamLine } from '../content/seam/Seam'
import { useT } from '../i18n'
import { momentText } from './automation-words'

export function RunSeam({ at }: { at: number }) {
  const t = useT()
  return (
    <Seam data-state="settled" data-testid="automation-run">
      <SeamLine />
      <SeamLabel>{momentText(at, Date.now(), t)}</SeamLabel>
      <SeamLine />
    </Seam>
  )
}
