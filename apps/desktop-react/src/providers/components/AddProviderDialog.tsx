import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useT } from '../../i18n'
import { useListSelection } from '../../ui/a11y/list-selection'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '../../ui/Command'
import { Dialog } from '../../ui/Dialog'
import type { ServiceFamily } from '../model-services'
import { ProviderGlyph } from './ProviderGlyph'
import s from './AddProviderDialog.module.css'

const LIST_ID = 'add-provider-list'

export function AddProviderDialog({ families, hasKey, onPick, onAddEndpoint, onClose }: {
  families: readonly ServiceFamily[]
  hasKey?: (family: ServiceFamily) => boolean
  onPick: (family: ServiceFamily) => void
  onAddEndpoint?: () => void
  onClose: () => void
}) {
  const t = useT()
  const input = useRef<HTMLInputElement | null>(null)
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase()
  const hits = useMemo(
    () => families.filter((family) => [family.name, ...family.members.flatMap((member) => [member.id, member.name])].some((text) => text.toLocaleLowerCase().includes(term))),
    [families, term],
  )
  const { active, select, handleKey, rowRef } = useListSelection({ count: hits.length, loop: true })
  useEffect(() => { select(0) }, [term, select])

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (handleKey(event.key)) {
      event.preventDefault()
      return
    }
    const hit = hits[active]
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || hit === undefined) return
    event.preventDefault()
    onPick(hit)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('modelServices.addTitle')}
      restingTarget={() => input.current}
      footer={onAddEndpoint && (
        <Button onClick={onAddEndpoint} data-testid="provider-add-endpoint">
          {t('modelServices.endpointAdd')}
        </Button>
      )}
    >
      <Command className={s.command} data-testid="add-provider">
        <CommandInput
          ref={input}
          value={query}
          onValueChange={setQuery}
          onKeyDown={onKeyDown}
          placeholder={t('providers.searchPlaceholder')}
          aria-label={t('providers.searchPlaceholder')}
          aria-controls={LIST_ID}
          data-testid="add-provider-search"
        />
        <CommandList id={LIST_ID} className={s.list} aria-label={t('modelServices.addTitle')}>
          {hits.length === 0 && <CommandEmpty>{t('providers.railEmpty')}</CommandEmpty>}
          {hits.map((family, index) => (
            <CommandItem
              key={family.id}
              ref={rowRef(index)}
              active={index === active}
              onClick={() => onPick(family)}
              data-testid={`add-provider-row-${family.id}`}
            >
              <ProviderGlyph familyId={family.id} label={family.name} />
              {family.name}
              {hasKey?.(family) && <Badge variant="secondary" data-testid={`add-provider-key-${family.id}`}>{t('modelServices.addHasKey')}</Badge>}
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </Dialog>
  )
}
