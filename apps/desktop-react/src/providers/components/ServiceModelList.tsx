import { AsyncButton } from '../../ui/AsyncButton'
import { Button } from '../../ui/Button'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/Item'
import { Card } from '../../ui/Card'
import { Select } from '../../ui/Select'
import { StatusDot } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { formatQuantity } from '../../format/quantity'
import { formatPrice } from '../projection'
import type { AsyncSource } from '../../data/kernel'
import type { ServiceModel, ServiceThinkingLevel } from '../../data/provider-settings'
import s from './ServiceModelList.module.css'

/**
 * **一种接法的型号表**(S4-c,新后端那一块模型服务面;旧页的目录 `ModelCatalog` 吃的是旧词汇 —— 勾选、覆盖、手填 ——
 * 新后端一样都没有,所以这里是一张只读的读数表加两格能改的)。
 *
 * 一行两段:左边是身份(型号 id 一行、读数一行 —— 上下文 / 最大输出 / 单价,不知道写破折号,不写 0),右边两件能改的:
 * 「思考」是这个工作区给这一型配的档(缺省 = 模型自带的那一档,选项上写明是哪一档;这一型不思考、或者只有一档没得选
 * (总在思考、不收档位的那几型)就不画);
 * 「新会话用它」是这个工作区以后新建会话用不用它(与模型抽屉里点一行同一格)。不做成多列的表:设置页常被摆进
 * 浮窗,窄到四五百宽时七列表只能横向滚动、型号名被挤成「gpt…」(真机门第一趟截图);两段式里唯一弯腰的是左边
 * 那一段(挤压纪律律一),右边两件不缩。
 *
 * 型号表的来处由上面递一句话进来(`note`,卡头下面那一行:从厂商拉的、什么时候,或者拉不到、为什么),「刷新」钮在卡头
 * 右端(`refresh` 那一口不交就不画)。厂商没说、资料表里也没有的读数是 null,画破折号。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 * ① 生命周期:随详情画出这一种接法时挂上,换一种接法 = 换一张表(行 key 是型号 id);自己不取数、无订阅、无计时器。
 *    刷新回来型号表换了,行按 id 就地增删,没变的那几行是同一批 DOM 节点。
 * ② UI 生命状态:empty(这种接法没有登记型号)一句话;ready 一行一型;刷新中旧的行留在屏上(钮自己变字);
 *    超量(OpenRouter、千问这类一拉几百型)列表在详情列的滚动层里,不设最大高度,型号那一格截断 + Tooltip 全名。
 * ③ UI 交互状态:思考那一格 `ui/Select`(rest/hover/focus 随件),在写时那一行的选择器禁灰(逐格,律③);
 *    「新会话用它」`ui/Button` ghost,点了即生效(写的是本机那一格,没有在飞);选中那一行换成一句读数;
 *    「刷新」`ui/AsyncButton`,在飞时变字 + 禁用,只禁这一颗。
 */

const LEVEL_LABEL: Readonly<Record<ServiceThinkingLevel, MessageKey>> = {
  off: 'composer.thinkOff',
  on: 'composer.thinkOn',
  minimal: 'composer.thinkMinimal',
  low: 'composer.thinkLow',
  medium: 'composer.thinkMedium',
  high: 'composer.thinkHigh',
  xhigh: 'composer.thinkXhigh',
  max: 'composer.thinkMax',
}

/** 思考那一格的「缺省」选项的值(不是一档,是「不配,跟着模型走」)。 */
const FALLBACK = ''

export function ServiceModelList({
  providerId,
  models,
  subscription,
  newSessionModel,
  pendingOf,
  onThinking,
  onUseForNewSessions,
  note,
  help,
  refresh,
}: {
  providerId: string
  models: readonly ServiceModel[]
  /** 订阅那一类:单价写「订阅内」(后端记 0,但它不是免费)。 */
  subscription: boolean
  /** 这个工作区的新会话用的那一型(在这一种接法里才有意义)。 */
  newSessionModel: string | null
  /** 这一型的思考档在写吗。 */
  pendingOf: (modelId: string) => boolean
  onThinking: (modelId: string, level: ServiceThinkingLevel | null) => void
  onUseForNewSessions: (modelId: string) => void
  /** 此刻要让人看见的那一句(正在获取 / 取不到为什么);缺席 = 不画那一行。 */
  note?: string
  /** 想知道时才看的那一句(列表从哪来、什么时候),收进标题旁的「?」;缺席 = 不画「?」。 */
  help?: string
  /** 「刷新」那一口(忙态读 `action` 的 `pendingKey` 那一格);缺席 = 不画那颗钮。 */
  refresh?: { readonly action: AsyncSource; readonly pendingKey: string; readonly label: string; readonly onRefresh: () => void }
}) {
  const t = useT()
  return (
    <Card
      title={t('providers.colModel')}
      note={note}
      notePlacement="below"
      {...(help ? { help } : {})}
      actions={
        refresh ? (
          <AsyncButton
            size="sm"
            variant="ghost"
            action={refresh.action}
            pendingKey={refresh.pendingKey}
            pendingLabel={t('modelServices.listRefreshPending')}
            aria-label={refresh.label}
            onClick={refresh.onRefresh}
            data-testid={`service-models-refresh-${providerId}`}
          >
            {t('modelServices.listRefresh')}
          </AsyncButton>
        ) : undefined
      }
      data-testid={`service-models-${providerId}`}
    >
      {models.length === 0 ? (
        <p className={s.empty}>{t('providers.catalogEmpty')}</p>
      ) : (
        <ItemGroup>
          {models.map((model) => {
            const chosen = newSessionModel === model.id
            const levels = model.thinking.levels
            const readings = [
              `${t('providers.colCtx')} ${model.contextWindow === null ? t('providers.unknownValue') : formatQuantity(model.contextWindow)}`,
              `${t('providers.colOut')} ${model.maxOutput === null ? t('providers.unknownValue') : formatQuantity(model.maxOutput)}`,
              subscription ? t('providers.priceIncluded') : model.price === null ? t('providers.unknownValue') : `${formatPrice(model.price.input)} / ${formatPrice(model.price.output)}`,
            ].join(' · ')
            return (
              <Item key={model.id} variant="outline" size="sm" data-testid={`service-model-${providerId}-${model.id}`}>
                <ItemContent className={s.identity}>
                  <ItemTitle>
                    <Tooltip content={model.id}>
                      <span className={s.modelId}>{model.id}</span>
                    </Tooltip>
                  </ItemTitle>
                  <ItemDescription className={s.readings}>{readings}</ItemDescription>
                </ItemContent>
                <ItemActions className={s.trail}>
                  {levels.length > 1 && (
                    <Select
                      size="sm"
                      value={model.thinking.configured ?? FALLBACK}
                      disabled={pendingOf(model.id)}
                      label={t('modelServices.thinkingFor', { model: model.id })}
                      options={[
                        { value: FALLBACK, label: t('modelServices.thinkingFallback', { level: t(LEVEL_LABEL[model.thinking.fallback]) }) },
                        ...levels.map((level) => ({ value: level, label: t(LEVEL_LABEL[level]) })),
                      ]}
                      onChange={(value) => onThinking(model.id, value === FALLBACK ? null : (value as ServiceThinkingLevel))}
                    />
                  )}
                  {chosen ? (
                    <span className={s.chosen} data-testid="service-model-new-session">
                      <StatusDot tone="ok" size="sm" />
                      {t('modelServices.newSessionUses')}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => onUseForNewSessions(model.id)}
                      aria-label={t('modelServices.useForNewSessionsFor', { model: model.id })}
                      data-testid={`service-model-use-${model.id}`}
                    >
                      {t('modelServices.useForNewSessions')}
                    </Button>
                  )}
                </ItemActions>
              </Item>
            )
          })}
        </ItemGroup>
      )}
    </Card>
  )
}
