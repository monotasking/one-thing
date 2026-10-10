/**
 * 会话。S0-1 只交账本这一半:一个会话一本账(`SessionLedger`)与会话列表的派生索引(`SessionIndex`);
 * 命令面(`send / abort / steer / respondPermission`)、`Run`、`ModelView`、会话环境在 S0-2 / S0-3。
 *
 * 交出:
 * - 账本:`SessionLedger`、`SessionAppended`、`SessionLedgerOptions`
 * - 索引:`SessionIndex`、`SessionIndexRow`
 * 依赖:storage;契约包的记录类型与折账。
 */
export { SessionLedger } from './session-ledger.js'
export type { SessionAppended, SessionLedgerOptions } from './session-ledger.js'
export { SessionIndex } from './session-index.js'
export type { SessionIndexRow } from './session-index.js'
