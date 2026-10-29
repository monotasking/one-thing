import { useRef } from 'react'
import type { ReactNode } from 'react'
import type { ModelParameterSuggestion } from '@shared/ipc/providers'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Checkbox } from '../../ui/Checkbox'
import { IconButton } from '../../ui/IconButton'
import { Tooltip } from '../../ui/Tooltip'
import { SlidersHorizontal, X } from '../../components/icons'
import type { MessageKey, TFn } from '../../i18n'
import { formatQuantity } from '../../format/quantity'
import { formatPrice, suggestedCapsOf, suggestionSourceOf } from '../projection'
import type { SuggestionField } from '../projection'
import { CAPABILITY_KEYS, CAP_OF_KEY, CATALOG_CONTEXT_FALLBACK, MODEL_CAPS } from '../types'
import type { CapabilityKey, CatalogRow, ModelCap, ModelOverridePatch } from '../types'
import { CAP_ICONS, CAP_LABELS } from './model-capability-icons'
import { ModelOverridePopover } from './ModelOverridePopover'
import s from './ModelCatalog.module.css'

/**
 * 目录里的**一行**(09-02 批 9a 从 ModelCatalog.tsx 出文件,切线 A)。
 *
 * 出文件是**搬家不是改造**:props 八格一字未改、JSX 的 DOM 层级与 key 一字未动。
 * 理由写在这里而不是提交信息里 —— `__tests__/model-catalog-state.test.tsx` 有
 * 四对「零重挂 / 零位移」断言(`getByTestId('model-row-a')` 前后必须是**同一个
 * DOM 节点**),多包一层 div、或者把这件包进 memo 换了身份,当场红。
 *
 * 皮肤仍然读 `./ModelCatalog.module.css`:那份样式表是**这张七列表**的产地
 * (轨道单产地那条由 `model-catalog-layout.test.tsx` 逐条钉着),
 * 行搬了家不等于表拆成两张。
 *
 * ── 三张状态表(这件那一份)──────────────────────────────────────────────
 *   生命周期:随所属分区挂载 / 卸载;**收起的组不渲染行**(收起还渲染就等于
 *             没折叠),所以这件的卸载是常态而不是异常。无订阅、无计时器、
 *             无模块级副作用 → 不需要 HMR dispose。
 *   UI 生命状态:每一格都可能是「不知道」—— 目录没填就画破折号,不画 0、
 *             不画「免费」;能力一项都没有画破折号而不是六个灰图标
 *             (不知道 ≠ 都不支持);手填的行标出来(它的容量是**没人给过**的)。
 *             **第四种读数(09-09):人填的**——上下文格与最大输出格换笔迹
 *             (虚线下划)+ 悬停出目录原值;被关掉的那一枚能力**画出来但划掉**
 *             (09-10:从工具一枚泛化到能覆盖的五枚)。
 *             三者不能混:破折号 = 不知道,正常读数 = 目录说的,虚线 = 人说的。
 *   UI 交互状态:rest / hover(行底,CSS 画)/ focus(勾选框与三颗钮各自的
 *             全局焦点环)/ **pending 逐行**(只禁这一行,别的行一个都不许动)/
 *             当前模型那一行没有「设为当前」钮,画的是读数 /
 *             滑杆钮多一格 `aria-expanded`(覆盖浮层开着没有)。
 *
 * ── 09-09 加了第三颗钮,而 DOM 层级与 key 一个字没动 ──────────────────────
 * 覆盖浮层由 `ui/Popover` portal 到 body,所以它在这一行的 DOM 里不占任何位置;
 * 加进 `.actions` 的只有那一颗 `ui/IconButton`。零重挂断言因此照旧绿
 * (`__tests__/model-catalog-state.test.tsx`:同一个 `model-row-a` 节点)。
 * 动作列的宽跟着从 116 加到 142(账在 tokens.css,连同两条 @container 阈值一起重算);
 * 09-09 再晚一笔又到 162 —— 「设为当前」与「当前模型」共读 `--pv-btn-current-w`
 * 的宽下限(用户报障「对齐」:同一列上下相邻的两颗药丸左边线对不上)。
 */

/*
 * 能力 → 图标 + 全名的那张表 09-10 出文件到 `./model-capability-icons`:
 * 覆盖浮层的「能力」五行是它的第二个读者,两处必须是同一枚图标同一个名字。
 */

/** 能力图标位 → 它的覆盖键(没有覆盖键的那一位答 undefined,如 `audioIn`)。 */
const KEY_OF_CAP: Partial<Record<ModelCap, CapabilityKey>> = Object.fromEntries(
  CAPABILITY_KEYS.map((key) => [CAP_OF_KEY[key], key]),
)

/**
 * 一枚能力图标。**图标 + 悬停出全名** —— 图标自己说不出「图像输入」四个字,
 * 所以名字在两处都得有:`aria-label` 给读屏的人,`Tooltip` 给用眼睛的人。
 * 少任何一处,这一格就只对写它的人有意义。
 */
/**
 * 窗口 / 最大输出这两格的读数。数怎么进位由 `format/quantity` 那一个产地说
 * (§5.7 收口:从前这里另有一份 `formatTokens`,大写 K、不带小数,与输入框
 * 读数里的小写 k 各说各话);这里只剩本地那一条合同 —— **「没填」不是 0**,
 * null 原样交回去,画什么由调用方决定(它画的是破折号,不是 `0`)。
 */
function formatCatalogTokens(value: number | null): string | null {
  return value === null ? null : formatQuantity(value)
}

function CapIcon({ cap, label, skin }: { cap: ModelCap; label: string; skin?: string }) {
  const Icon = CAP_ICONS[cap]
  return (
    <Tooltip content={label}>
      {/* **不进 Tab 序**:一行六枚、一屏几十行,把它们都变成落焦点就等于
          把键盘走一遍这张表的成本乘以六。名字给读屏的人靠 aria-label,
          那一路本来就不需要焦点。 */}
      <span
        className={skin ? `${s.cap} ${skin}` : s.cap}
        role="img"
        aria-label={label}
        data-testid={`cap-${cap}`}
      >
        <Icon size={14} aria-hidden="true" />
      </span>
    </Tooltip>
  )
}

/**
 * 一枚被**人**说过话的能力,它的名字(= aria-label = Tooltip 一句话)。
 * 六句整话:自定开 / 自定关 × 目录支持 / 目录不支持 / 目录没填,能力名走 `{cap}`。
 *
 * 句子整着,只有**能力名**是变量 —— 「目录:支持」在英文里是另一套语序与括号,
 * 拼装等于换一门语言就赌一次;而能力名在两门语言里都只是句中的一个名词短语,
 * 它是这六句里唯一能安全变的那一格(09-10 从 tools 专用泛化到五项时的判据)。
 */
function capOverrideTipKey(custom: boolean, catalog: boolean | null): MessageKey {
  if (custom) {
    if (catalog === null) return 'providers.overrideCapOnTipUnknown'
    return catalog ? 'providers.overrideCapOnTipCatalogOn' : 'providers.overrideCapOnTipCatalogOff'
  }
  if (catalog === null) return 'providers.overrideCapOffTipUnknown'
  return catalog ? 'providers.overrideCapOffTipCatalogOn' : 'providers.overrideCapOffTipCatalogOff'
}

/**
 * 这一行的能力串**画哪几枚**。与 `row.caps` 差的只有被关掉的那些:
 * `override.caps[key] === false` 时那一位不在 `caps` 里(它此刻真的不支持),
 * 但仍要**画一枚划掉的图标** —— 「消失」是不知道,「划掉」是人说不。
 * 顺序仍照 `MODEL_CAPS`,一行六枚从同一条竖线起笔。
 */
function capsDrawnOf(row: CatalogRow): ModelCap[] {
  return MODEL_CAPS.filter((cap) => {
    if (row.caps.includes(cap)) return true
    const key = KEY_OF_CAP[cap]
    return key !== undefined && row.override.caps[key] === false
  })
}

/**
 * 参数建议芯片(批 3 §6.3)。只画在「不知道」的那一格里(那一格本来画的是破折号),
 * 小字、虚线框、前面一个「≈」:它说的是「大概是这个数」,不是这一型的读数。
 * 悬停出「按 {provider} {model} 填」;点 = 把**这一格**写进覆盖表(与浮层手填同一条写路),
 * 写了之后那一格不再 unknown,后端下一次投影就不再给它 —— 芯片自然消失。
 *
 * ③ 类结构交互件(皮肤归本地)→ `ui/ButtonBase`;焦点环走全局载体。
 */
function SuggestChip({
  t,
  suggestion,
  valueText,
  disabled,
  testId,
  onApply,
  children,
}: {
  t: TFn
  suggestion: ModelParameterSuggestion
  /** 读屏那一半:芯片上画的是图标时,这里是它们的全名。 */
  valueText: string
  disabled: boolean
  testId: string
  onApply: () => void
  children: ReactNode
}) {
  const tip = t('providers.suggestFrom', suggestionSourceOf(suggestion))
  return (
    <Tooltip content={tip}>
      <ButtonBase
        className={s.suggest}
        disabled={disabled}
        aria-label={`${tip} · ${valueText}`}
        data-testid={testId}
        onClick={onApply}
      >
        {children}
      </ButtonBase>
    </Tooltip>
  )
}

/** 这一枚上人说过什么。`undefined` = 没说过(照目录画);`audioIn` 恒 undefined。 */
function overrideOnCap(row: CatalogRow, cap: ModelCap): boolean | undefined {
  const key = KEY_OF_CAP[cap]
  return key === undefined ? undefined : row.override.caps[key]
}

export function ModelCatalogRow({
  t,
  row,
  providerId,
  included,
  pending,
  skip,
  overrideOpen,
  onToggle,
  onSetCurrent,
  onRemoveManual,
  onRenameManual,
  onOverrideOpen,
  onWriteOverride,
  onApplySuggestion,
}: {
  t: TFn
  row: CatalogRow
  /** 这一坑是谁。只往覆盖浮层里传 —— 这一行自己不用它。 */
  providerId: string
  included: boolean
  /**
   * **这一行**此刻在写吗。只禁这一行 —— 别的行一个都不许动
   * (零重挂断言在 `__tests__/model-catalog-state.test.tsx`:
   *  A 行在飞时 B 行的勾选框既不禁用,也还是操作前那个 DOM 节点)。
   */
  pending: boolean
  /** 长组里的行跳过视口外排版。 */
  skip: boolean
  /** 这一行的覆盖浮层开着吗。**一次只开一个**,所以状态住在目录那一层。 */
  overrideOpen: boolean
  onToggle: (modelId: string, selected: boolean) => void
  onSetCurrent: (modelId: string) => void
  onRemoveManual: (modelId: string) => void
  /** 改一个**手填**模型的 id。返回一句错误原文 = 没改成。 */
  onRenameManual: (oldId: string, newId: string) => string | undefined
  onOverrideOpen: (open: boolean) => void
  onWriteOverride: (modelId: string, patch: ModelOverridePatch) => void
  /** 应用这一行的参数建议(`fields` 缺席 = 全部)。 */
  onApplySuggestion: (
    modelId: string,
    suggestion: ModelParameterSuggestion,
    fields?: readonly SuggestionField[],
  ) => void
}) {
  /* 覆盖浮层的锚 = 行尾那颗滑杆钮的活矩形(矩锚跟滚,见 ui/float 的裁定)。 */
  const configureRef = useRef<HTMLButtonElement>(null)

  const custom = row.override.contextLength
  const contextTip =
    custom == null
      ? undefined
      : row.catalog.contextLength != null
        ? t('providers.overrideContext', {
            value: formatQuantity(custom),
            catalog: formatQuantity(row.catalog.contextLength),
          })
        : t('providers.overrideContextNoCatalog', {
            value: formatQuantity(custom),
            fallback: formatQuantity(CATALOG_CONTEXT_FALLBACK),
          })

  /*
   * 最大输出那一格与上下文那一格**同一手**:人填过就换笔迹 + 悬停说出目录原话。
   * 目录没填时括号里说的是**清空这一格会发生什么**,而这一格与上一格不同:
   * 上下文永远有个 128k 可说,最大输出**一个数都没有** —— 目录没填时引擎请求里
   * 干脆不带 `max_tokens`(09-09 裁定,那个编出来的 4096 连同产地一起删了;
   * 同日全局 `chat.maxTokens` 整格退役,这一档从两句收回一句)。
   * 注意 `.out` 在最窄那一档**整列退场**,这枚标记跟着它一起走,不另找地方画:
   * 一列已经不在了,还在别处画它的覆盖标记就是把一个读不到的数说成正在生效。
   */
  const customOut = row.override.maxOutput
  const outTip =
    customOut == null
      ? undefined
      : row.catalog.maxOutput != null
        ? t('providers.overrideOutput', {
            value: formatQuantity(customOut),
            catalog: formatQuantity(row.catalog.maxOutput),
          })
        : t('providers.overrideOutputNoCatalog', { value: formatQuantity(customOut) })

  const capsDrawn = capsDrawnOf(row)
  const contextText = formatCatalogTokens(row.contextLength) ?? t('providers.unknownValue')
  const outText = formatCatalogTokens(row.maxOutput) ?? t('providers.unknownValue')

  /*
   * 建议芯片只长在「本来画破折号」的格子里 —— 有读数的格子一个字都不动。三格各自判:
   * 后端只在那一格 unknown 时给值,壳这里再看一眼屏上那一格确实是空的。
   */
  const suggestion = row.suggestion
  const suggestContext =
    suggestion && row.contextLength === null && suggestion.contextLength ? suggestion.contextLength : null
  const suggestOut =
    suggestion && row.maxOutput === null && suggestion.maxOutput ? suggestion.maxOutput : null
  const suggestCaps = suggestion && capsDrawn.length === 0 ? suggestedCapsOf(suggestion) : []

  return (
    <div
      className={`${s.grid} ${s.row} ${skip ? s.rowSkip : ''}`}
      data-testid={`model-row-${row.id}`}
    >
      <Checkbox
        checked={row.selected}
        onChange={(next) => onToggle(row.id, next)}
        disabled={pending}
        label={t('providers.pickModel', { model: row.id })}
      />
      <span className={s.cell}>
        <span className={`${s.name} ${row.selected ? '' : s.nameOff}`}>{row.name}</span>
        <span className={s.idLine}>
          <span className={s.id}>{row.id}</span>
          {/* 手填的行标出来:它的能力与容量是**没人给过**的,不是「都不支持」。 */}
          {row.manual && <span className={s.manual}>{t('providers.manualModel')}</span>}
        </span>
      </span>
      <span className={s.caps}>
        {capsDrawn.length === 0 && suggestion && suggestCaps.length > 0 ? (
          <SuggestChip
            t={t}
            suggestion={suggestion}
            valueText={suggestCaps.map((key) => t(CAP_LABELS[CAP_OF_KEY[key]])).join('·')}
            disabled={pending}
            testId={`suggest-caps-${row.id}`}
            onApply={() => onApplySuggestion(row.id, suggestion, ['capabilities'])}
          >
            <span aria-hidden="true">≈</span>
            {suggestCaps.map((key) => {
              const Icon = CAP_ICONS[CAP_OF_KEY[key]]
              return <Icon key={key} size={12} aria-hidden="true" />
            })}
          </SuggestChip>
        ) : capsDrawn.length === 0 ? (
          <span className={s.capNone}>{t('providers.unknownValue')}</span>
        ) : (
          capsDrawn.map((cap) => {
            // 被人说过话的那几位换名字换皮肤;没被说过的一个字不动。
            const custom = overrideOnCap(row, cap)
            const name = t(CAP_LABELS[cap])
            if (custom === undefined) return <CapIcon key={cap} cap={cap} label={name} />
            const key = KEY_OF_CAP[cap]
            return (
              <CapIcon
                key={cap}
                cap={cap}
                label={t(capOverrideTipKey(custom, key ? row.catalog.caps[key] : null), {
                  cap: name,
                })}
                skin={custom ? s.ovr : `${s.ovr} ${s.capOff}`}
              />
            )
          })
        )}
      </span>
      {/* 「这个数是人填的」= 换笔迹(虚线下划)+ 悬停出目录原值。禁 native title=。 */}
      {contextTip ? (
        <Tooltip content={contextTip}>
          <span className={`${s.num} ${s.ovr}`} data-testid={`ctx-${row.id}`}>
            {contextText}
          </span>
        </Tooltip>
      ) : suggestion && suggestContext !== null ? (
        <span className={s.num} data-testid={`ctx-${row.id}`}>
          <SuggestChip
            t={t}
            suggestion={suggestion}
            valueText={formatQuantity(suggestContext)}
            disabled={pending}
            testId={`suggest-ctx-${row.id}`}
            onApply={() => onApplySuggestion(row.id, suggestion, ['contextLength'])}
          >
            ≈ {formatQuantity(suggestContext)}
          </SuggestChip>
        </span>
      ) : (
        <span className={s.num} data-testid={`ctx-${row.id}`}>
          {contextText}
        </span>
      )}
      {outTip ? (
        <Tooltip content={outTip}>
          <span className={`${s.out} ${s.ovr}`} data-testid={`out-${row.id}`}>
            {outText}
          </span>
        </Tooltip>
      ) : suggestion && suggestOut !== null ? (
        <span className={s.out} data-testid={`out-${row.id}`}>
          <SuggestChip
            t={t}
            suggestion={suggestion}
            valueText={formatQuantity(suggestOut)}
            disabled={pending}
            testId={`suggest-out-${row.id}`}
            onApply={() => onApplySuggestion(row.id, suggestion, ['maxOutput'])}
          >
            ≈ {formatQuantity(suggestOut)}
          </SuggestChip>
        </span>
      ) : (
        <span className={s.out} data-testid={`out-${row.id}`}>
          {outText}
        </span>
      )}
      <span className={s.price}>
        {included
          ? t('providers.priceIncluded')
          : row.price
            ? `${formatPrice(row.price.input)} / ${formatPrice(row.price.output)}`
            : t('providers.unknownValue')}
      </span>
      <span className={s.actions}>
        {row.current ? (
          <span className={s.current}>{t('providers.current')}</span>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => onSetCurrent(row.id)}
            className={s.setCurrent}
            data-testid={`set-current-${row.id}`}
          >
            {t('providers.setCurrent')}
          </Button>
        )}
        {/*
          逐型配置。**所有行都有** —— 覆盖是给「目录没填」与「目录说错了」两种
          情况准备的,不只给手填(转发站把不支持工具的型标成支持,是后一种)。
          浮层 portal 出去,所以这一行的 DOM 层级与 key 一个字没变(零重挂断言)。
        */}
        <IconButton
          ref={configureRef}
          size="sm"
          icon={SlidersHorizontal}
          label={t('providers.configureModel', { model: row.name })}
          disabled={pending}
          aria-haspopup="dialog"
          aria-expanded={overrideOpen}
          onClick={() => onOverrideOpen(!overrideOpen)}
          testId={`configure-${row.id}`}
        />
        {overrideOpen && (
          <ModelOverridePopover
            row={row}
            providerId={providerId}
            anchor={() => configureRef.current?.getBoundingClientRect() ?? null}
            pending={pending}
            onClose={() => onOverrideOpen(false)}
            onWrite={(patch) => onWriteOverride(row.id, patch)}
            onApplySuggestion={
              row.suggestion
                ? () => onApplySuggestion(row.id, row.suggestion as ModelParameterSuggestion)
                : undefined
            }
            /*
              改 id **只给手填行**(09-11):目录里有的行,它的 id 是目录说的,
              改了就对不上目录 —— 所以那一档连这个 prop 都不传,浮层头部
              因此连笔都不画(不是画一颗禁着的笔,见浮层文件头)。
            */
            onRename={
              row.manual ? (newId) => onRenameManual(row.id, newId) : undefined
            }
          />
        )}
        {/*
          ✕ 只有手填行才有(批 2 起它删的是那一条手填目录条目,行随之消失;取消勾选
          只动勾选、行留着),悬停 / 焦点落进这一行才亮出来(`.remove`)。它的**位置**每一行都占着:09-09 报障「手填那一行的
          Set current 与滑杆钮比别的行靠左」—— 右对齐的 flex 里多一件就把前面两件
          整体推左。没有 ✕ 的行摆一个同宽的空位(`.slot`),滑杆钮就在每一行落在
          同一个 x 上。同批把 ✕ 从 `ui/Button iconOnly`(28 方)换成 `ui/IconButton`
          (22 方):同一行上两颗图标钮两种尺寸,空位也没法按一个数占。
        */}
        {row.manual ? (
          <IconButton
            size="sm"
            icon={X}
            label={t('providers.removeModel', { model: row.id })}
            disabled={pending}
            onClick={() => onRemoveManual(row.id)}
            className={s.remove}
            testId={`remove-${row.id}`}
          />
        ) : (
          <span className={s.slot} aria-hidden="true" data-testid={`remove-slot-${row.id}`} />
        )}
      </span>
    </div>
  )
}
