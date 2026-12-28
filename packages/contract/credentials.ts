import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const CREDENTIALS_KEYRINGS = ['keychain', 'file', 'none'] as const
export const CREDENTIALS_STATES = ['absent', 'ready', 'locked'] as const
export const CREDENTIALS_LOCK_REASONS = ['key-missing', 'key-mismatch', 'key-unreadable', 'pool-unreadable', 'keychain-timeout', 'keychain-denied', 'keychain-failed'] as const

export const CREDENTIAL_FAULTS = ['invalid', 'forbidden', 'quota', 'rate-limited'] as const

export type CredentialsKeyring = (typeof CREDENTIALS_KEYRINGS)[number]
export type CredentialsState = (typeof CREDENTIALS_STATES)[number]
export type CredentialsLockReason = (typeof CREDENTIALS_LOCK_REASONS)[number]
export type CredentialFault = (typeof CREDENTIAL_FAULTS)[number]

export const credentialFailureSchema = z.object({
  fault: z.enum(CREDENTIAL_FAULTS),
  at: z.number(),
  retryAt: z.number().nullable(),
})

export type CredentialFailure = z.infer<typeof credentialFailureSchema>

export const apiKeyCardSchema = z.object({
  id: z.string(),
  providerId: z.string(),
  kind: z.literal('apiKey'),
  label: z.string().nullable(),
  last4: z.string(),
  addedAt: z.number(),
  disabled: z.boolean(),
  inUse: z.boolean().optional(),
  failure: credentialFailureSchema.optional(),
})

export const oauthCardSchema = z.object({
  id: z.string(),
  providerId: z.string(),
  kind: z.literal('oauth'),
  label: z.string().nullable(),
  account: z.string(),
  expiresAt: z.number().nullable(),
  needsLogin: z.boolean(),
  addedAt: z.number(),
  disabled: z.boolean(),
  inUse: z.boolean().optional(),
  failure: credentialFailureSchema.optional(),
})

export const secretCardSchema = z.object({
  id: z.string(),
  kind: z.literal('secret'),
  owner: z.string(),
  name: z.string(),
  addedAt: z.number(),
})

export const credentialCardSchema = z.discriminatedUnion('kind', [apiKeyCardSchema, oauthCardSchema, secretCardSchema])

export type ApiKeyCard = z.infer<typeof apiKeyCardSchema>
export type OAuthCard = z.infer<typeof oauthCardSchema>
export type SecretCard = z.infer<typeof secretCardSchema>
export type CredentialCard = z.infer<typeof credentialCardSchema>

export const LOGIN_PHASES = ['pending', 'completed', 'failed', 'expired', 'cancelled'] as const

export type LoginPhase = (typeof LOGIN_PHASES)[number]

export const loginRowSchema = z.object({
  flowId: z.string(),
  spaceId: z.string(),
  providerId: z.string(),
  phase: z.enum(LOGIN_PHASES),
  error: z.string().nullable(),
  credentialId: z.string().nullable(),
  expiresAt: z.number(),
})

export type LoginRow = z.infer<typeof loginRowSchema>

export const loginSignalSchema = z.object({
  flowId: z.string(),
  spaceId: z.string(),
  providerId: z.string(),
  phase: z.enum(LOGIN_PHASES),
  error: z.string().nullable(),
  credentialId: z.string().nullable(),
})

export type LoginSignal = z.infer<typeof loginSignalSchema>

export const credentialsStatusSchema = z.object({
  keyring: z.enum(CREDENTIALS_KEYRINGS),
  state: z.enum(CREDENTIALS_STATES),
  reason: z.enum(CREDENTIALS_LOCK_REASONS).optional(),
})

export type CredentialsStatus = z.infer<typeof credentialsStatusSchema>

export const BALANCE_FAILURES = ['unauthorized', 'http', 'network', 'timeout', 'malformed'] as const

export type BalanceFailure = (typeof BALANCE_FAILURES)[number]

export const balanceAmountSchema = z.string().regex(/^-?\d+(\.\d+)?$/)

export const balanceItemSchema = z.object({
  currency: z.string().min(1),
  total: balanceAmountSchema,
  granted: balanceAmountSchema.nullable(),
  toppedUp: balanceAmountSchema.nullable(),
})

export type BalanceItem = z.infer<typeof balanceItemSchema>

export const USAGE_WINDOWS = ['fiveHour', 'week', 'month'] as const

export type UsageWindow = (typeof USAGE_WINDOWS)[number]

export const usageLimitSchema = z.object({
  window: z.enum(USAGE_WINDOWS),
  percent: z.number().min(0).max(100),
  resetsAt: z.number().nullable(),
})

export type UsageLimit = z.infer<typeof usageLimitSchema>

export const credentialBalanceSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ok'), credentialId: z.string(), providerId: z.string(), checkedAt: z.number(), available: z.boolean(), items: z.array(balanceItemSchema), limits: z.array(usageLimitSchema), topUpUrl: z.url().nullable() }),
  z.object({ state: z.literal('failed'), credentialId: z.string(), providerId: z.string(), checkedAt: z.number(), failure: z.enum(BALANCE_FAILURES), httpStatus: z.number().nullable() }),
])

export type CredentialBalance = z.infer<typeof credentialBalanceSchema>

const spaceIdInput = z.string().min(1).optional()

export const credentialsContract = defineContract('credentials', '服务商凭证的池子:每个空间一个池子,缺省空间 default 的是根下的 credentials.json,别的空间是 spaces/<id>/credentials.json;条目整段用同一把主密钥 AES-256-GCM 加密落盘;主密钥按档位放在登录钥匙串、store 里的 0600 文件或不加密(只给测试)。命令与查询的 spaceId 不给是 default,给了必须是清单里没在删的空间(SPACE_NOT_FOUND / SPACE_DELETING);空间之间严格隔离,不回落;凭证 id 只在一个空间里唯一(复制空间、导入会让两个空间有同 id 的条目)。apiKey 凭证能查服务商那边的余额(balance;哪家能查由那家的扩展登记查法)。同一家有几条能用的凭证(没停用的 apiKey、没停用且登着的 oauth)时按先后用:一次请求用排在前面的那条失败,是这条凭证自己的问题(钥匙无效或登录失效、没有权限或被封、额度用完、被限流,由那家服务商的协议按状态码与错误体判),而且回答还一个字都没吐,就换下一条重发,都失败才把最后那个错交出去;连不上、超时、服务商 5xx 不换。出过错的那条记下原因与时刻(卡片的 failure)、排到还好用的那几条后面:额度用完的一小时后、被限流的一分钟后回到原位,无效与被封的一直排在最后。凭证有三种:apiKey(一把钥匙)、oauth(用订阅账号经浏览器登录拿到的令牌;login 在 127.0.0.1 起一个回调监听、答授权地址,浏览器回调到了就换令牌存进池子,令牌快过期时发请求前自动刷新,刷新令牌失效就把这条标成要重新登录)与 secret(扩展经 api.secrets 存的密文,比如 IM 机器人的令牌;owner 是 ext:<扩展 id>,同一 owner 下 name 唯一,只有那只扩展读得到;secret 全局一份,存在根下的 credentials.json,任何空间的 list 都列上,remove 给哪个空间都删得到)。钥匙读不到时是「已锁定」:读答空、写拒绝。交出原文的接口只有 reveal 一个(只给 apiKey,人在设置里核对与改那把钥匙用),别的都不带;登录令牌与扩展的密文任何接口都不交出,导出交出的是口令封住的密文(一次一个空间;oauth 条目只带账号与登记,不带令牌;secret 条目整条不带,换机器后重新登录那只扩展)。复制空间时拷的也是这一份(oauth 条目在新空间要重新登录,secret 不拷);删空间只删本地,不去服务商那边撤销登录。', {
  commands: {
    add: {
      description: '往池子里加一条服务商钥匙(apiKey),答它的卡片(kind apiKey,不含原文,只带末四位)',
      input: z.object({ providerId: z.string().min(1), secret: z.string().trim().min(1), label: z.string().trim().min(1).optional(), spaceId: spaceIdInput }),
      output: credentialCardSchema,
    },
    remove: {
      description: '删掉 spaceId 那个空间的一条凭证(钥匙或登录),或一条扩展存的密文(全局的,给哪个空间都删得到)',
      input: z.object({ id: z.string().min(1), spaceId: spaceIdInput }),
      output: z.object({ ok: z.literal(true) }),
    },
    setDisabled: {
      description: '停用或启用一条服务商凭证;停用的不再用来调模型(不交给服务商扩展发请求),但仍能查余额(balance),方便充值后先查再启用;启用时这条上次出错的记录(failure)一并清掉。扩展存的密文不能停用(CREDENTIAL_IS_SECRET),要删用 remove',
      input: z.object({ id: z.string().min(1), disabled: z.boolean(), spaceId: spaceIdInput }),
      output: credentialCardSchema,
    },
    update: {
      description: '改 spaceId 那个空间的一条服务商凭证,条目 id 与它在先后里的位置不变:secret 换这把钥匙的值(只有 apiKey 有,oauth 给了答 CREDENTIAL_NOT_API_KEY;换了值,这条上次出错的记录清掉、停用的也重新启用),label 改备注(trim 之后是空串就去掉备注;apiKey 与 oauth 都能改);两样都不给什么都不改。扩展存的密文改不了(CREDENTIAL_IS_SECRET)。答改完的卡片(不含原文)',
      input: z.object({ id: z.string().min(1), secret: z.string().trim().min(1).optional(), label: z.string().trim().optional(), spaceId: spaceIdInput }),
      output: credentialCardSchema,
    },
    reveal: {
      description: '答一条 apiKey 凭证的原文,给人在设置里核对与改那把钥匙;交出原文的命令只有这一条,oauth 登录答 CREDENTIAL_NOT_API_KEY,扩展存的密文答 CREDENTIAL_IS_SECRET,池子锁着答 CREDENTIALS_LOCKED。原文不进日志、不进信号',
      input: z.object({ id: z.string().min(1), spaceId: spaceIdInput }),
      output: z.object({ secret: z.string() }),
    },
    move: {
      description: '把 spaceId 那个空间的一条服务商凭证挪到它那家服务商那几条凭证里的第 index 位(0 起;超出就放到最后):先后就是用的顺序,上移下移就是挪到前一位或后一位;别家的凭证位置不动。扩展存的密文没有先后(CREDENTIAL_IS_SECRET)。答挪完的卡片',
      input: z.object({ id: z.string().min(1), index: z.number().int().min(0), spaceId: spaceIdInput }),
      output: credentialCardSchema,
    },
    export: {
      description: '用口令把 spaceId 那个空间的池子封成一段文本(scrypt 派生钥匙、AES-256-GCM),换机器或钥匙丢了时用 import 读回;一次一个空间',
      input: z.object({ passphrase: z.string().min(1), spaceId: spaceIdInput }),
      output: z.object({ bundle: z.string() }),
    },
    import: {
      description: '用口令拆开 export 出的那段文本,按条目 id 合并进 spaceId 那个空间的池子(同 id 覆盖),答读进来几条',
      input: z.object({ bundle: z.string().min(1), passphrase: z.string().min(1), spaceId: spaceIdInput }),
      output: z.object({ imported: z.number() }),
    },
    login: {
      description: '开始一次 OAuth 登录:在 127.0.0.1 起回调监听,答授权地址 url(在浏览器里打开)与到期时刻;给 credentialId 时是那条 oauth 凭证重新登录(必须是同一个账号)。同一家已有一次在等的登录会先被取消(不分空间:回调端口是那一家固定的)。登录成了存进 spaceId 那个空间的池子。结果经信号 credentials.login 到',
      input: z.object({ providerId: z.string().min(1), credentialId: z.string().min(1).optional(), spaceId: spaceIdInput }),
      output: z.object({ flowId: z.string(), url: z.string(), expiresAt: z.number() }),
    },
    loginComplete: {
      description: '浏览器回调不到本机时(在别的机器上登录),把浏览器地址栏里的回调地址整段贴进来,与回调到了同样处理;登录成了才答',
      input: z.object({ flowId: z.string().min(1), callbackUrl: z.string().min(1) }),
      output: z.object({ ok: z.literal(true) }),
    },
    loginCancel: {
      description: '取消一次在等的登录并关掉回调监听;它已经结束或正在换令牌时答 cancelled false',
      input: z.object({ flowId: z.string().min(1) }),
      output: z.object({ cancelled: z.boolean() }),
    },
    logout: {
      description: '登出一条 oauth 凭证:服务商支持撤销时先撤销刷新令牌(撤销失败不挡登出),再把令牌清掉;条目留着(账号与登记还在),要用时 login 带 credentialId 重新登录。remoteRevoked 说撤销成没成',
      input: z.object({ id: z.string().min(1), spaceId: spaceIdInput }),
      output: z.object({ card: oauthCardSchema, remoteRevoked: z.boolean() }),
    },
  },
  queries: {
    list: {
      description: '池子里每条凭证的卡片(含停用的),按池子里的先后排:apiKey 卡带末四位,oauth 卡带账号(邮箱或 subject)、令牌到期时刻与要不要重新登录,secret 卡带 owner 与 name,都不带原文;apiKey 与 oauth 卡另带 inUse(这家服务商下一次请求先用的就是这一条)与 failure(这条最近一次因为自己的问题失败:fault 是 invalid 钥匙无效或登录失效、forbidden 没有权限或被封、quota 额度用完、rate-limited 被限流,at 是那一刻,retryAt 是它回到原来位置的时刻,invalid 与 forbidden 是 null —— 等改了值、重新启用或它再成功一次才回来;用这一条成功一次就清掉,没有就不带);列的是 spaceId 那个空间的钥匙与登录,外加全局的 secret;已锁定时答空',
      input: z.object({ spaceId: spaceIdInput }),
      output: z.array(credentialCardSchema),
    },
    status: {
      description: '主密钥档位与 spaceId 那个空间的池子状态:absent(还没有池子文件)、ready、locked(带原因码)',
      input: z.object({ spaceId: spaceIdInput }),
      output: credentialsStatusSchema,
    },
    logins: {
      description: '在等的登录与最近结束的几次(各带空间、阶段、失败原因、登录成了落在哪条凭证上与到期时刻;空间删了它那几行跟着去掉),是信号 credentials.login 的 recover',
      input: z.object({}),
      output: z.array(loginRowSchema),
    },
    oauthProviders: {
      description: '支持 OAuth 登录的服务商 id(登记了登录流程的),按 id 排序',
      input: z.object({}),
      output: z.array(z.string()),
    },
    balance: {
      description: '查一条 apiKey 凭证(一把钥匙)在服务商那边的余额:后端按这家扩展登记的查法发一次请求(走后端自己的网络,代理照套,10 秒超时),不缓存、不轮询;停用的钥匙也能查。state ok 时带 available(服务商说这把钥匙的余额够不够调用)、limits(订阅的限额,每个窗口一行:window 是 fiveHour / week / month,percent 是用掉的百分比,resetsAt 是重置时刻或 null;按余额付费的是空数组)、topUpUrl(这家的充值页,没有就是 null)与 items(每种币种一行:currency、total、granted 赠送的、toppedUp 充值的;金额是十进制字符串,原样照抄服务商,不转浮点;服务商不分项时 granted / toppedUp 为 null);state failed 时带原因码 failure —— unauthorized(服务商不认这把钥匙,HTTP 401 / 403)、http(别的非 2xx)、network(连不上)、timeout(超时)、malformed(答的不是认得的余额)—— 与 httpStatus(有 HTTP 应答时是状态码,否则 null)。两种都带 credentialId、providerId 与 checkedAt;输出里没有钥匙原文',
      input: z.object({ credentialId: z.string().min(1), spaceId: spaceIdInput }),
      output: credentialBalanceSchema,
    },
  },
  signals: {
    'credentials.locked': { description: '一个空间的池子变成已锁定(钥匙读不到、超时、对不上);spaceId 是哪个空间的', payload: z.object({ reason: z.enum(CREDENTIALS_LOCK_REASONS), spaceId: z.string() }), recover: 'status' },
    'credentials.unlocked': { description: '钥匙又读得到了,这个空间的池子回到可读写', payload: z.object({ spaceId: z.string() }), recover: 'list' },
    'credentials.login': { description: '一次 OAuth 登录的阶段变了:pending(在等浏览器回调)、completed(带存进池子的 credentialId)、failed(带原因)、expired(10 分钟没等到回调)、cancelled', payload: loginSignalSchema, recover: 'logins' },
    'credentials.loginRequired': { description: '一条 oauth 凭证的刷新令牌失效了,令牌已清掉,要重新登录(login 带这个 credentialId 与 spaceId)', payload: z.object({ providerId: z.string(), credentialId: z.string(), spaceId: z.string() }), recover: 'list' },
    'credentials.changed': { description: '一个空间里一家服务商的凭证变了:加、删、停用或启用、改值或备注、挪了先后、登录存进来或令牌换了,或者一条凭证出错、恢复(inUse 与 failure 跟着变);spaceId 与 providerId 说是哪个空间的哪一家', payload: z.object({ spaceId: z.string(), providerId: z.string() }), recover: 'list' },
  },
  errors: {
    CREDENTIALS_LOCKED: '池子已锁定(主密钥读不到或对不上),写与导出都拒绝',
    CREDENTIAL_NOT_FOUND: '池子里没有这个 id 的凭证(或它不是这家服务商的)',
    CREDENTIALS_BAD_PASSPHRASE: '口令为空或拆不开这段导出文本',
    CREDENTIALS_BAD_BUNDLE: '这段文本不是凭证导出包',
    OAUTH_NOT_SUPPORTED: '这家服务商没有登记 OAuth 登录流程',
    CREDENTIAL_NOT_OAUTH: '这条凭证不是 oauth 凭证',
    CREDENTIAL_NOT_API_KEY: '这条凭证不是 apiKey(oauth 登录与扩展存的密文查不了余额,也没有钥匙的值可换)',
    BALANCE_NOT_SUPPORTED: '这条凭证的服务商没有登记查余额(那家扩展没有查法或没在跑)',
    CREDENTIAL_IS_SECRET: '这条是扩展存的密文,不能停用;要删用 remove',
    LOGIN_FLOW_NOT_FOUND: '没有这次登录,或它已经结束了',
    LOGIN_ACCOUNT_MISMATCH: '重新登录用的不是这条凭证的那个账号',
    LOGIN_FAILED: '登录没成:授权服务器拒绝、回调地址不对或换令牌失败(原因在 message)',
    SPACE_NOT_FOUND: '空间清单里没有这个空间(spaces.list),或它的池子已经关了',
    SPACE_DELETING: '这个空间正在删,它的凭证不能读写',
  },
})

export type CredentialsContract = typeof credentialsContract
