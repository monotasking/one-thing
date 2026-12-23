import { useRef, useState } from 'react'
import { useMutation } from '../../data/kernel'
import { createBranchMutation } from '../../data/git-source'
import type { GitRefs } from '../../data/git-source'
import { useT } from '../../i18n'
import { announce } from '../../ui/a11y/live-region'
import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Combobox } from '../../ui/Combobox'
import { Dialog } from '../../ui/Dialog'
import { Field, useFieldControlProps } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { branchNameProblem } from './git-branch-name'
import s from './GitPanel.module.css'

export interface BranchStart {
  readonly rev: string
  readonly name: string
}

function NameInput({ value, onChange, onSubmit }: { value: string; onChange: (value: string) => void; onSubmit: () => void }) {
  const control = useFieldControlProps()
  return (
    <Input
      {...control}
      value={value}
      onValueChange={onChange}
      autoComplete="off"
      spellCheck={false}
      data-testid="git-new-branch-name"
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        onSubmit()
      }}
    />
  )
}

function StartInput({ value, options, onChange }: { value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) {
  const t = useT()
  return <Combobox {...useFieldControlProps()} value={value} options={options} onChange={onChange} emptyText={t('git.noBranch')} label={t('git.startAt')} />
}

export function NewBranchDialog({ workdir, refs, start, onClose }: { workdir: string; refs: GitRefs; start: BranchStart; onClose: () => void }) {
  const t = useT()
  const [name, setName] = useState('')
  const [from, setFrom] = useState(start.rev)
  const [refused, setRefused] = useState<{ name: string; from: string; why: string } | null>(null)
  const formRef = useRef<HTMLDivElement>(null)
  const creating = useMutation(createBranchMutation)

  const trimmed = name.trim()
  const problem = trimmed === '' ? null : branchNameProblem(trimmed, refs)
  const said = refused && refused.name === trimmed && refused.from === from ? refused.why : undefined
  const error = problem === 'invalid' ? t('git.nameInvalid') : problem === 'taken' ? t('git.nameTaken', { name: trimmed }) : said
  const ready = trimmed !== '' && problem === null && from !== '' && !creating.pending

  const options = refs.refs.map((ref) => ({ value: ref.ref, label: ref.name }))
  if (!options.some((option) => option.value === start.rev)) options.unshift({ value: start.rev, label: start.name })

  const create = async () => {
    if (!ready) return
    const made = await createBranchMutation.run({ workdir, name: trimmed, from })
    if (made === undefined) {
      setRefused({ name: trimmed, from, why: createBranchMutation.get().error ?? t('git.openFailed') })
      return
    }
    announce(t('git.switched', { name: trimmed }))
    onClose()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('git.newBranch')}
      restingTarget={() => formRef.current?.querySelector('input') ?? null}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <AsyncButton variant="primary" action={createBranchMutation} pendingKey={workdir} pendingLabel={t('git.creating')} disabled={!ready} onClick={() => void create()}>
            {t('git.createAndSwitch')}
          </AsyncButton>
        </>
      }
    >
      <div ref={formRef} className={s.form} data-testid="git-new-branch">
        <Field label={t('git.branchName')} error={error}>
          <NameInput value={name} onChange={setName} onSubmit={() => void create()} />
        </Field>
        <Field label={t('git.startAt')}>
          <StartInput value={from} options={options} onChange={setFrom} />
        </Field>
      </div>
    </Dialog>
  )
}
