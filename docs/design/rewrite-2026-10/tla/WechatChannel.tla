--------------------------- MODULE WechatChannel ---------------------------
(***************************************************************************)
(* 微信渠道:一个联系人发来的消息先落收件账本,处理器按顺序一条一条处理:    *)
(* 在设置 wechat.space 指的空间里找这位联系人的「当前会话」(最新建的、没删 *)
(* 的),没有就新建,再把话发进去。渠道会话里每一轮收场,最终回复(失败 /    *)
(* 中止是一句失败说明)先记进发件箱(按轮去重、落盘),再发回微信。          *)
(* 桌面上的用户也可以往渠道会话里打字、中止、重试、删会话;空间可以换、     *)
(* 可以删。一轮的内部步骤在 SessionTurns 里验过,这里一轮只有开始与收场。  *)
(***************************************************************************)
EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
  MaxIn,             \* 微信进来的消息数
  MaxDesk,           \* 桌面上往渠道会话打字的条数
  MaxSess,           \* 渠道会话数上限
  MaxRuns,
  WechatSameSource,  \* TRUE = 照现在的代码:微信的话来源就是渠道会话自己,和桌面打字同来源
  AtomicPickSend,    \* TRUE = 找当前会话与发进去是同一步;FALSE = 照代码,中间隔着 await
  MaxPicks,          \* 发进去时会话已经不在,同一条消息最多挑几次会话(1 = 不重挑;10-24 起代码是 3)
  EmptyReply,        \* TRUE = 模型可能以空文字收场(代码此时什么都不发)
  AllowRetry, AllowAbort, AllowDeleteSession, AllowSpaceOps

Spaces == {"default", "s2"}
SessIds == 1..MaxSess
RunIds == 1..MaxRuns
MsgIds == 1..MaxIn
WechatSrc == IF WechatSameSource THEN "desk" ELSE "wechat"
Srcs == {"desk", "wechat"}
NoRun == [sess |-> 0, src |-> "none", out |-> "none", answers |-> {}]
NoSess == [space |-> "default", life |-> "none"]
Idle == [phase |-> "idle", m |-> 0, s |-> 0, setting |-> "default", setLive |-> TRUE, picks |-> 0]

VARIABLES
  spaceLife,  \* 空间:live / deleting(删除已受理,扩展作用域还开着)/ gone
  setting,    \* wechat.space
  sess,       \* 渠道会话:落在哪个空间、生命
  nSess,
  active,     \* 每个会话在跑那一轮
  queue,      \* 每个会话排着队的来源
  qmsgs,      \* 排着队的微信消息
  runs,       \* 每一轮:会话、来源、结果、它回答的微信消息
  nRid,
  nIn,        \* 已进收件账本的消息数
  handled,    \* 处理器处理到第几条
  hstate,     \* 处理器:idle / picked(已挑好会话,还没发进去);picks 是这条消息挑过几次
  entered,    \* 每条微信消息进了哪个会话(0 = 没进)
  pickInfo,   \* 幽灵变量:挑会话那一刻的设置与设置的空间是否活着
  desk,
  outbox,     \* 发件箱里待发的回复(按轮)
  sent,       \* 已发回微信的回复(按轮)
  ops         \* 换空间、删空间、删会话做过几次(模型上限 MaxSess - 1,保证总能再建一个会话)

vars == <<spaceLife, setting, sess, nSess, active, queue, qmsgs, runs, nRid, nIn, handled,
          hstate, entered, pickInfo, desk, outbox, sent, ops>>

Init ==
  /\ spaceLife = [sp \in Spaces |-> "live"]
  /\ setting = "s2"
  /\ sess = [s \in SessIds |-> NoSess]
  /\ nSess = 0
  /\ active = [s \in SessIds |-> 0]
  /\ queue = [s \in SessIds |-> <<>>]
  /\ qmsgs = [s \in SessIds |-> [x \in Srcs |-> {}]]
  /\ runs = [r \in RunIds |-> NoRun]
  /\ nRid = 1
  /\ nIn = 0
  /\ handled = 0
  /\ hstate = Idle
  /\ entered = [m \in MsgIds |-> 0]
  /\ pickInfo = [m \in MsgIds |-> [setting |-> "none", setLive |-> FALSE]]
  /\ desk = 0
  /\ outbox = {}
  /\ sent = {}
  /\ ops = 0

(* 落点空间:设置的空间还开着(含正在删、扩展作用域还没关)就用它,否则缺省空间。 *)
Spot == IF spaceLife[setting] \in {"live", "deleting"} THEN setting ELSE "default"
LiveIn(sp) == {s \in SessIds : sess[s].life = "live" /\ sess[s].space = sp}
Current(sp) == IF LiveIn(sp) = {} THEN 0 ELSE CHOOSE s \in LiveIn(sp) : \A s2 \in LiveIn(sp) : s2 <= s

(* 一条来源为 src 的话进会话 s(m 是微信消息编号,桌面打字是 0)。 *)
EnterEffects(s, src, m) ==
  LET ms == IF m = 0 THEN {} ELSE {m} IN
  IF active[s] = 0
  THEN /\ nRid <= MaxRuns
       /\ runs' = [runs EXCEPT ![nRid] = [sess |-> s, src |-> src, out |-> "running", answers |-> ms]]
       /\ active' = [active EXCEPT ![s] = nRid]
       /\ nRid' = nRid + 1
       /\ UNCHANGED <<queue, qmsgs>>
  ELSE IF runs[active[s]].src = src
  THEN /\ runs' = [runs EXCEPT ![active[s]].answers = @ \cup ms]
       /\ UNCHANGED <<active, nRid, queue, qmsgs>>
  ELSE /\ queue' = IF \E k \in 1..Len(queue[s]) : queue[s][k] = src THEN queue ELSE [queue EXCEPT ![s] = Append(@, src)]
       /\ qmsgs' = [qmsgs EXCEPT ![s][src] = @ \cup ms]
       /\ UNCHANGED <<runs, active, nRid>>

Inbound ==
  /\ nIn < MaxIn
  /\ nIn' = nIn + 1
  /\ UNCHANGED <<spaceLife, setting, sess, nSess, active, queue, qmsgs, runs, nRid, handled, hstate, entered,
                 pickInfo, desk, outbox, sent, ops>>

(* 挑会话:落点空间里最新的活会话;没有就建一个(建在正在删的空间会被拒,回落缺省空间)。 *)
HandlePick ==
  /\ hstate.phase = "idle" /\ handled < nIn
  /\ LET m == handled + 1
         sp == Spot
         cur == Current(sp)
         home == IF spaceLife[sp] = "live" THEN sp ELSE "default"
         create == cur = 0
         target == IF create THEN nSess + 1 ELSE cur
     IN /\ create => nSess < MaxSess
        /\ sess' = IF create THEN [sess EXCEPT ![nSess + 1] = [space |-> home, life |-> "live"]] ELSE sess
        /\ nSess' = IF create THEN nSess + 1 ELSE nSess
        /\ pickInfo' = [pickInfo EXCEPT ![m] = [setting |-> setting, setLive |-> spaceLife[setting] = "live"]]
        /\ IF AtomicPickSend
           THEN /\ entered' = [entered EXCEPT ![m] = target]
                /\ EnterEffects(target, WechatSrc, m)
                /\ handled' = m
                /\ UNCHANGED hstate
           ELSE /\ hstate' = [phase |-> "picked", m |-> m, s |-> target, setting |-> setting, setLive |-> TRUE, picks |-> hstate.picks + 1]
                /\ UNCHANGED <<entered, active, queue, qmsgs, runs, nRid, handled>>
  /\ UNCHANGED <<spaceLife, setting, nIn, desk, outbox, sent, ops>>

(* 发进去:会话这时已经不活了,send 答 SESSION_NOT_FOUND。还没挑满 MaxPicks 次就回去按同样的规则    *)
(* 再挑一次(这条消息不前进);挑满了才记一行日志、处理点前进。                                       *)
HandleSend ==
  /\ hstate.phase = "picked"
  /\ LET m == hstate.m
         s == hstate.s
     IN IF sess[s].life = "live"
        THEN /\ handled' = m
             /\ hstate' = Idle
             /\ entered' = [entered EXCEPT ![m] = s]
             /\ EnterEffects(s, WechatSrc, m)
        ELSE IF hstate.picks < MaxPicks
        THEN /\ hstate' = [Idle EXCEPT !.picks = hstate.picks]
             /\ UNCHANGED <<handled, entered, active, queue, qmsgs, runs, nRid>>
        ELSE /\ handled' = m
             /\ hstate' = Idle
             /\ UNCHANGED <<entered, active, queue, qmsgs, runs, nRid>>
  /\ UNCHANGED <<spaceLife, setting, sess, nSess, nIn, pickInfo, desk, outbox, sent, ops>>

DeskSay(s) ==
  /\ desk < MaxDesk /\ sess[s].life = "live"
  /\ desk' = desk + 1
  /\ EnterEffects(s, "desk", 0)
  /\ UNCHANGED <<spaceLife, setting, sess, nSess, nIn, handled, hstate, entered, pickInfo, outbox, sent, ops>>

(* 收场:最终回复进发件箱(空文字不发);起排着队的下一轮。 *)
EndEffects(s, out, text) ==
  LET r == active[s]
      next == IF queue[s] = <<>> \/ sess[s].life # "live" THEN "none" ELSE Head(queue[s])
      r1 == [runs EXCEPT ![r].out = out]
  IN /\ outbox' = IF out = "completed" /\ text = "empty" THEN outbox ELSE outbox \cup {r}
     /\ IF next = "none" \/ nRid > MaxRuns
        THEN /\ runs' = r1
             /\ active' = [active EXCEPT ![s] = 0]
             /\ UNCHANGED <<nRid, queue, qmsgs>>
        ELSE /\ runs' = [r1 EXCEPT ![nRid] = [sess |-> s, src |-> next, out |-> "running", answers |-> qmsgs[s][next]]]
             /\ active' = [active EXCEPT ![s] = nRid]
             /\ nRid' = nRid + 1
             /\ queue' = [queue EXCEPT ![s] = Tail(@)]
             /\ qmsgs' = [qmsgs EXCEPT ![s][next] = {}]

RunEnd(s) ==
  /\ active[s] # 0
  /\ \/ EndEffects(s, "completed", "text")
     \/ EmptyReply /\ EndEffects(s, "completed", "empty")
     \/ EndEffects(s, "failed", "text")
  /\ UNCHANGED <<spaceLife, setting, sess, nSess, nIn, handled, hstate, entered, pickInfo, desk, sent, ops>>

Abort(s) ==
  /\ AllowAbort /\ active[s] # 0
  /\ EndEffects(s, "aborted", "text")
  /\ UNCHANGED <<spaceLife, setting, sess, nSess, nIn, handled, hstate, entered, pickInfo, desk, sent, ops>>

(* 桌面上对渠道会话里的一条消息点重试:新分支上再答一次,这一轮的回复也发回微信。 *)
Retry(r) ==
  /\ AllowRetry /\ runs[r].out \in {"completed", "failed", "aborted"} /\ runs[r].answers # {}
  /\ sess[runs[r].sess].life = "live" /\ nRid <= MaxRuns
  /\ runs' = [runs EXCEPT ![nRid] = [sess |-> runs[r].sess, src |-> "desk", out |-> "completed", answers |-> runs[r].answers]]
  /\ nRid' = nRid + 1
  /\ outbox' = outbox \cup {nRid}
  /\ UNCHANGED <<spaceLife, setting, sess, nSess, active, queue, qmsgs, nIn, handled, hstate, entered, pickInfo, desk, sent, ops>>

SendReply(r) ==
  /\ r \in outbox
  /\ outbox' = outbox \ {r}
  /\ sent' = sent \cup {r}
  /\ UNCHANGED <<spaceLife, setting, sess, nSess, active, queue, qmsgs, runs, nRid, nIn, handled, hstate, entered, pickInfo, desk, ops>>

(* 删一个会话:正在跑的以 aborted 收场(失败说明照发),排队的作废。 *)
DeleteEffects(S) ==
  /\ sess' = [s \in SessIds |-> IF s \in S THEN [sess[s] EXCEPT !.life = "deleted"] ELSE sess[s]]
  /\ runs' = [r \in RunIds |-> IF runs[r].sess \in S /\ runs[r].out = "running" THEN [runs[r] EXCEPT !.out = "aborted"] ELSE runs[r]]
  /\ outbox' = outbox \cup {r \in RunIds : runs[r].sess \in S /\ runs[r].out = "running"}
  /\ active' = [s \in SessIds |-> IF s \in S THEN 0 ELSE active[s]]
  /\ queue' = [s \in SessIds |-> IF s \in S THEN <<>> ELSE queue[s]]
  /\ qmsgs' = [s \in SessIds |-> IF s \in S THEN [x \in Srcs |-> {}] ELSE qmsgs[s]]

DeleteSession(s) ==
  /\ AllowDeleteSession /\ sess[s].life = "live" /\ ops < MaxSess - 1
  /\ ops' = ops + 1
  /\ DeleteEffects({s})
  /\ UNCHANGED <<spaceLife, setting, nSess, nRid, nIn, handled, hstate, entered, pickInfo, desk, sent>>

SetSpace(sp) ==
  /\ AllowSpaceOps /\ setting # sp /\ ops < MaxSess - 1
  /\ setting' = sp
  /\ ops' = ops + 1
  /\ UNCHANGED <<spaceLife, sess, nSess, active, queue, qmsgs, runs, nRid, nIn, handled, hstate, entered, pickInfo, desk, outbox, sent>>

(* 删空间 s2:标 deleting,软删它的全部会话;扩展作用域稍后才关(DisposeSpace)。 *)
DeleteSpace ==
  /\ AllowSpaceOps /\ spaceLife["s2"] = "live" /\ ops < MaxSess - 1
  /\ ops' = ops + 1
  /\ spaceLife' = [spaceLife EXCEPT !["s2"] = "deleting"]
  /\ DeleteEffects({s \in SessIds : sess[s].space = "s2" /\ sess[s].life = "live"})
  /\ UNCHANGED <<setting, nSess, nRid, nIn, handled, hstate, entered, pickInfo, desk, sent>>

DisposeSpace ==
  /\ spaceLife["s2"] = "deleting"
  /\ spaceLife' = [spaceLife EXCEPT !["s2"] = "gone"]
  /\ UNCHANGED <<setting, sess, nSess, active, queue, qmsgs, runs, nRid, nIn, handled, hstate, entered, pickInfo, desk, outbox, sent, ops>>

Next ==
  \/ Inbound \/ HandlePick \/ HandleSend
  \/ \E s \in SessIds : DeskSay(s) \/ RunEnd(s) \/ Abort(s) \/ DeleteSession(s)
  \/ \E r \in RunIds : Retry(r) \/ SendReply(r)
  \/ \E sp \in Spaces : SetSpace(sp)
  \/ DeleteSpace \/ DisposeSpace

Spec == Init /\ [][Next]_vars

LiveSpec ==
  /\ Spec
  /\ WF_vars(HandlePick) /\ WF_vars(HandleSend) /\ WF_vars(DisposeSpace)
  /\ \A s \in SessIds : WF_vars(RunEnd(s))
  /\ \A r \in RunIds : WF_vars(SendReply(r))

(***************************************************************************)
(* 性质                                                                    *)
(***************************************************************************)
RepliesFor(m) == {r \in sent \cup outbox : m \in runs[r].answers}
AtMostOneReply == \A m \in MsgIds : Cardinality(RepliesFor(m)) <= 1

(* 只落在设置的空间;只有设置的空间那一刻不可用时才落缺省空间。 *)
RoutedToSetting ==
  \A m \in MsgIds :
    entered[m] # 0 => \/ sess[entered[m]].space = pickInfo[m].setting
                      \/ sess[entered[m]].space = "default" /\ ~pickInfo[m].setLive

NeverIntoDeleted == \A s \in SessIds : sess[s].life = "deleted" => active[s] = 0 /\ queue[s] = <<>>

Arrived(m) == m <= nIn
Replied(m) == \E r \in sent : m \in runs[r].answers
LandedThenDeleted(m) == entered[m] # 0 /\ sess[entered[m]].life # "live"

EveryMessageReplied ==
  \A m \in MsgIds : Arrived(m) ~> (Replied(m) \/ LandedThenDeleted(m))
(***************************************************************************)
(* 可达性探针(不是性质,每条都应当被 TLC 打破)。                             *)
(***************************************************************************)
ProbeNoQueuedWechat == ~\E s \in SessIds : qmsgs[s]["wechat"] # {}
ProbeNoMergedWechat == ~\E r \in RunIds : Cardinality(runs[r].answers) >= 2
ProbeNoFallback == ~\E m \in MsgIds : entered[m] # 0 /\ sess[entered[m]].space = "default" /\ pickInfo[m].setting = "s2"
ProbeNoAbortReplySent == ~\E r \in sent : runs[r].out = "aborted"
ProbeNoSecondSession == nSess < 2
ProbeNoRepick == hstate.picks < 2
=============================================================================
