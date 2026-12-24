import { useT } from '../i18n'
import { Input } from '../ui/Input'
import { Segmented } from '../ui/Segmented'
import { Select } from '../ui/Select'
import { ToggleGroup, ToggleGroupItem } from '../ui/ToggleGroup'
import { AUTOMATION_REPEATS, DEFAULT_PLAN, LAST_SAFE_MONTHDAY, WEEK_ORDER, nextRuns, sortWeekdays, type AutomationPlan, type AutomationRepeat } from './automation-plan'
import { REPEAT_LABEL, WEEKDAY_NAME, WEEKDAY_SHORT, clockIn, clockText, momentText } from './automation-words'
import s from './WhenPicker.module.css'

const MONTHDAYS = Array.from({ length: LAST_SAFE_MONTHDAY }, (_, index) => index + 1)
const HOUR_MARKS = Array.from({ length: 12 }, (_, index) => index * 5)
const UPCOMING = 3

export function WhenPicker({ plan, paused = false, onChange }: { plan: AutomationPlan | null; paused?: boolean; onChange: (plan: AutomationPlan) => void }) {
  const t = useT()
  const now = Date.now()
  const shown = plan ?? DEFAULT_PLAN
  const change = (part: Partial<AutomationPlan>) => onChange({ ...shown, ...part })
  const upcoming = plan && !paused ? nextRuns(plan, now, UPCOMING) : []
  const minutes = HOUR_MARKS.includes(shown.minute) ? HOUR_MARKS : [...HOUR_MARKS, shown.minute].sort((a, b) => a - b)
  return (
    <div className={s.picker} data-testid="automation-when-picker">
      <Segmented<AutomationRepeat | ''>
        label={t('automation.repeat')}
        options={AUTOMATION_REPEATS.map((repeat) => ({ value: repeat, label: t(REPEAT_LABEL[repeat]) }))}
        value={plan?.repeat ?? ''}
        onChange={(repeat) => {
          if (repeat) change({ repeat })
        }}
      />
      {plan?.repeat === 'weekly' && (
        <ToggleGroup
          type="multiple"
          variant="outline"
          size="sm"
          spacing={1}
          aria-label={t('automation.weekdays')}
          value={plan.weekdays.map(String)}
          onValueChange={(days) => change({ weekdays: sortWeekdays(days.map(Number)) })}
        >
          {WEEK_ORDER.map((day) => (
            <ToggleGroupItem key={day} value={String(day)} className={s.day} aria-label={t(WEEKDAY_NAME[day]!)} data-testid={`automation-day-${day}`}>
              {t(WEEKDAY_SHORT[day]!)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {plan && (
        <div className={s.line}>
          {plan.repeat === 'monthly' && (
            <Select
              label={t('automation.monthday')}
              options={MONTHDAYS.map((day) => ({ value: String(day), label: t('automation.monthdayOption', { day }) }))}
              value={String(plan.monthday)}
              onChange={(day) => change({ monthday: Number(day) })}
            />
          )}
          {plan.repeat === 'hourly' ? (
            <Select
              label={t('automation.minute')}
              options={minutes.map((minute) => ({ value: String(minute), label: t('automation.minuteOption', { minute: String(minute).padStart(2, '0') }) }))}
              value={String(plan.minute)}
              onChange={(minute) => change({ minute: Number(minute) })}
            />
          ) : (
            <Input
              type="time"
              className={s.time}
              aria-label={t('automation.time')}
              value={clockText(plan)}
              onValueChange={(text) => {
                const clock = clockIn(text)
                if (clock) change(clock)
              }}
              data-testid="automation-time"
            />
          )}
        </div>
      )}
      {upcoming.length > 0 && (
        <p className={s.upcoming} data-testid="automation-upcoming">
          {t('automation.upcoming', { times: upcoming.map((at) => momentText(at, now, t)).join(t('automation.daySeparator')) })}
        </p>
      )}
    </div>
  )
}
