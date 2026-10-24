--------------------------- MODULE ProjectThreads ---------------------------
(***************************************************************************)
(* 项目与线程:项目 P 的一轮开线程、往线程发话;线程跑完把最终回复作为通知  *)
(* 推回来源会话,另推一份给线程所属的项目(10-24);线程声明完成 / 卡住另推  *)
(* 一条状态通知(同样两处);看板状态;删除级联;重启后从账本补推回复通知。   *)
(* 渠道会话 C(比如一个微信联系人)的一轮可以经 project_send 把话转进项目, *)
(* 这时项目那一轮的来源是 C。                                              *)
(*                                                                         *)
(* 一轮的内部步骤在 SessionTurns 里验过,这里一轮只有「开始」与「收场」;    *)
(* 每个会话只有一条分支。消息内容不建模,只记来源。                        *)
(***************************************************************************)
EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
  Threads,              \* 线程会话,例如 {"T1", "T2"}
  MaxMsgs,              \* 进各会话的用户消息总数上限
  MaxRuns,              \* 轮的编号上限
  ChannelOrigin,        \* TRUE = 渠道会话 C 的一轮会把话转进项目(project_send)
  DirectThreadTalk,     \* TRUE = 用户可以直接在线程里打字
  WakeLead,             \* 设置 threads.wakeLeadOnBlocked
  SplitNoticeDelivery,  \* TRUE = 照代码:先在索引里查目标没删,隔着 await 再进目标落账
  AllowCrash,           \* TRUE = 后端可能在 run/end 落账之后、通知落账之前重启
  AllowDelete,
  ProjectCopy,          \* TRUE = 10-24:线程的通知另推一份给它的项目(来源就是项目时只推一份)
  AppendChecksLive,     \* TRUE = 10-24:「目标还在不在」在目标自己的写入顺序里判,正在删也算删
  RecoverAfterCrash     \* TRUE = 10-24:重启后扫账本,已收场的轮在目标里没有回复通知就补推(id 由轮 id 派生,查重)

P == "P"
C == "C"
Sessions == {P, C} \cup Threads
RunIds == 1..MaxRuns
NoRun == [s |-> "none", origin |-> "none", out |-> "none", declared |-> FALSE]

VARIABLES
  life,       \* 会话的生命:none(还没建)/ live / deleting(删除已受理)/ deleted
  torigin,    \* 线程建时记下的来源(session/created 的 origin)
  active,     \* 每个会话在跑那一轮的编号,0 = 空闲
  queue,      \* 每个会话排着队的来源
  runs,       \* 每一轮:在哪个会话、来源、收场结果、有没有声明过
  nRid,       \* 下一个轮编号
  msgs,       \* 已发的消息数
  msgIn,      \* 每个会话收到的用户消息数
  runsIn,     \* 每个会话起过的轮数
  decl,       \* 线程最近一次声明(none / blocked / completed;新消息作废)
  inflight,   \* 已决定要推、还没落账的通知(内存里的 relay)
  checking,   \* SplitNoticeDelivery 时:已查过目标、还没落账的通知
  received,   \* 每个会话账本里的通知
  late,       \* 幽灵变量:有通知落在已删的会话里
  crashed,
  revived,    \* 幽灵变量:重启那一步补推过通知
  dropped     \* 幽灵变量:落账那一步发现目标已删或正在删而丢掉过通知

vars == <<life, torigin, active, queue, runs, nRid, msgs, msgIn, runsIn, decl,
          inflight, checking, received, late, crashed, revived, dropped>>

Init ==
  /\ life = [s \in Sessions |-> IF s \in Threads THEN "none" ELSE "live"]
  /\ torigin = [t \in Threads |-> "none"]
  /\ active = [s \in Sessions |-> 0]
  /\ queue = [s \in Sessions |-> <<>>]
  /\ runs = [r \in RunIds |-> NoRun]
  /\ nRid = 1
  /\ msgs = 0
  /\ msgIn = [s \in Sessions |-> 0]
  /\ runsIn = [s \in Sessions |-> 0]
  /\ decl = [t \in Threads |-> "none"]
  /\ inflight = {}
  /\ checking = {}
  /\ received = [s \in Sessions |-> {}]
  /\ late = FALSE
  /\ crashed = FALSE
  /\ revived = FALSE
  /\ dropped = FALSE

Notice(to, kind, from, rid) == [to |-> to, kind |-> kind, from |-> from, rid |-> rid]

(* 会话 s 里来源为 o 的那件事推给谁:来源不是自己就推来源;线程的另推项目,来源就是项目时只推一份。 *)
Targets(s, o) ==
  (IF o # s THEN {o} ELSE {}) \cup (IF ProjectCopy /\ s \in Threads /\ o # P THEN {P} ELSE {})

NoticesOf(s, o, kind, r) == {Notice(to, kind, s, r) : to \in Targets(s, o)}

(* 落账那一步认不认这个目标:修好之后只认活着的(正在删也算删)。 *)
Accepts(s) == IF AppendChecksLive THEN life[s] = "live" ELSE life[s] # "deleted"

GhostVars == <<revived, dropped>>

(* 一条来源为 o 的消息进会话 s:空闲就起一轮;同来源并进在跑那一轮;别的来源排队。 *)
SayEffects(s, o) ==
  /\ msgIn' = [msgIn EXCEPT ![s] = @ + 1]
  /\ decl' = IF s \in Threads THEN [decl EXCEPT ![s] = "none"] ELSE decl
  /\ IF active[s] = 0
     THEN /\ nRid <= MaxRuns
          /\ runs' = [runs EXCEPT ![nRid] = [s |-> s, origin |-> o, out |-> "running", declared |-> FALSE]]
          /\ active' = [active EXCEPT ![s] = nRid]
          /\ runsIn' = [runsIn EXCEPT ![s] = @ + 1]
          /\ nRid' = nRid + 1
          /\ UNCHANGED queue
     ELSE /\ queue' = IF runs[active[s]].origin = o \/ \E k \in 1..Len(queue[s]) : queue[s][k] = o
                      THEN queue
                      ELSE [queue EXCEPT ![s] = Append(@, o)]
          /\ UNCHANGED <<runs, active, runsIn, nRid>>

Say(s, o) ==
  /\ life[s] = "live" /\ msgs < MaxMsgs
  /\ msgs' = msgs + 1
  /\ SayEffects(s, o)

(* 用户直接在一个会话里打字:来源就是这个会话自己。 *)
UserTalk(s) ==
  /\ s \in {P, C} \/ (DirectThreadTalk /\ s \in Threads)
  /\ Say(s, s)
  /\ UNCHANGED <<life, torigin, inflight, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 项目那一轮调 thread_open:建线程(来源照抄这一轮的),立刻把指令发进去。 *)
ThreadOpen(t) ==
  /\ active[P] # 0 /\ life[P] = "live" /\ life[t] = "none"
  /\ LET o == runs[active[P]].origin IN
     /\ life' = [life EXCEPT ![t] = "live"]
     /\ torigin' = [torigin EXCEPT ![t] = o]
     /\ msgs < MaxMsgs
     /\ msgs' = msgs + 1
     /\ SayEffects(t, o)
  /\ UNCHANGED <<inflight, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 项目那一轮调 thread_send。 *)
ThreadSend(t) ==
  /\ active[P] # 0 /\ life[t] = "live"
  /\ Say(t, runs[active[P]].origin)
  /\ UNCHANGED <<life, torigin, inflight, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 渠道会话那一轮调 project_send:把原话转进项目,来源照抄。 *)
ProjectSend ==
  /\ ChannelOrigin /\ active[C] # 0
  /\ Say(P, runs[active[C]].origin)
  /\ UNCHANGED <<life, torigin, inflight, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 线程那一轮调 thread_done / thread_blocked:记声明,给建线程时的来源推一条状态通知(另推项目,来源就是项目时只推一份)。 *)
Declare(t, k) ==
  /\ active[t] # 0 /\ ~runs[active[t]].declared /\ life[t] = "live"
  /\ LET r == active[t]
         rd == [runs EXCEPT ![r].declared = TRUE]
         wake == k = "blocked" /\ WakeLead /\ life[P] = "live" /\ msgs < MaxMsgs
     IN /\ inflight' = inflight \cup NoticesOf(t, torigin[t], "status", r)
        /\ decl' = [decl EXCEPT ![t] = k]
        /\ IF wake /\ active[P] = 0 /\ nRid <= MaxRuns
           THEN /\ runs' = [rd EXCEPT ![nRid] = [s |-> P, origin |-> P, out |-> "running", declared |-> FALSE]]
                /\ active' = [active EXCEPT ![P] = nRid]
                /\ runsIn' = [runsIn EXCEPT ![P] = @ + 1]
                /\ nRid' = nRid + 1
                /\ msgs' = msgs + 1
                /\ msgIn' = [msgIn EXCEPT ![P] = @ + 1]
                /\ UNCHANGED queue
           ELSE IF wake /\ active[P] # 0
           THEN /\ runs' = rd
                /\ queue' = IF runs[active[P]].origin = P \/ \E k2 \in 1..Len(queue[P]) : queue[P][k2] = P
                             THEN queue ELSE [queue EXCEPT ![P] = Append(@, P)]
                /\ msgs' = msgs + 1
                /\ msgIn' = [msgIn EXCEPT ![P] = @ + 1]
                /\ UNCHANGED <<active, runsIn, nRid>>
           ELSE /\ runs' = rd
                /\ UNCHANGED <<msgs, msgIn, active, queue, runsIn, nRid>>
  /\ UNCHANGED <<life, torigin, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 收场:最终回复作为通知推给 Targets(来源不是自己就推来源,线程的另推项目);起排着队的下一轮。 *)
EndEffects(s, k) ==
  LET r == active[s]
      next == IF queue[s] = <<>> \/ life[s] # "live" THEN "none" ELSE Head(queue[s])
      r1 == [runs EXCEPT ![r].out = k]
  IN /\ inflight' = inflight \cup NoticesOf(s, runs[r].origin, "reply", r)
     /\ IF next = "none" \/ nRid > MaxRuns
        THEN /\ runs' = r1
             /\ active' = [active EXCEPT ![s] = 0]
             /\ UNCHANGED <<runsIn, nRid>>
        ELSE /\ runs' = [r1 EXCEPT ![nRid] = [s |-> s, origin |-> next, out |-> "running", declared |-> FALSE]]
             /\ active' = [active EXCEPT ![s] = nRid]
             /\ runsIn' = [runsIn EXCEPT ![s] = @ + 1]
             /\ nRid' = nRid + 1
     /\ queue' = [queue EXCEPT ![s] = IF next = "none" THEN @ ELSE Tail(@)]

RunEnd(s) ==
  /\ active[s] # 0
  /\ \E k \in {"completed", "failed"} : EndEffects(s, k)
  /\ UNCHANGED <<life, torigin, msgs, msgIn, decl, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 通知落账(不让目标跑一轮)。目标不认就丢掉(代码记一行 warn)。 *)
Deliver(n) ==
  /\ ~SplitNoticeDelivery /\ n \in inflight
  /\ inflight' = inflight \ {n}
  /\ received' = IF Accepts(n.to) THEN [received EXCEPT ![n.to] = @ \cup {n}] ELSE received
  /\ dropped' = (dropped \/ ~Accepts(n.to))
  /\ UNCHANGED <<life, torigin, active, queue, runs, nRid, msgs, msgIn, runsIn, decl, checking, late, crashed, revived>>

DeliverCheck(n) ==
  /\ SplitNoticeDelivery /\ n \in inflight
  /\ inflight' = inflight \ {n}
  /\ checking' = IF life[n.to] # "deleted" THEN checking \cup {n} ELSE checking
  /\ UNCHANGED <<life, torigin, active, queue, runs, nRid, msgs, msgIn, runsIn, decl, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 隔着 await 之后进目标落账:修好之后在目标自己的写入顺序里再判一次,不认就丢。 *)
DeliverAppend(n) ==
  /\ SplitNoticeDelivery /\ n \in checking
  /\ checking' = checking \ {n}
  /\ IF ~AppendChecksLive \/ Accepts(n.to)
     THEN /\ received' = [received EXCEPT ![n.to] = @ \cup {n}]
          /\ late' = (late \/ life[n.to] = "deleted")
          /\ UNCHANGED dropped
     ELSE /\ dropped' = TRUE
          /\ UNCHANGED <<received, late>>
  /\ UNCHANGED <<life, torigin, active, queue, runs, nRid, msgs, msgIn, runsIn, decl, inflight, crashed, revived>>

(* 删除受理:项目还有没删的线程就拒;正在跑的以 aborted 收场(照常推通知);排队的作废。 *)
DeleteStart(s) ==
  /\ AllowDelete /\ life[s] = "live"
  /\ s = P => \A t \in Threads : life[t] \in {"none", "deleted"}
  /\ life' = [life EXCEPT ![s] = "deleting"]
  /\ IF active[s] # 0
     THEN LET r == active[s] IN
          /\ inflight' = inflight \cup NoticesOf(s, runs[r].origin, "reply", r)
          /\ runs' = [runs EXCEPT ![r].out = "aborted"]
          /\ active' = [active EXCEPT ![s] = 0]
     ELSE UNCHANGED <<inflight, runs, active>>
  /\ queue' = [queue EXCEPT ![s] = <<>>]
  /\ UNCHANGED <<torigin, nRid, msgs, msgIn, runsIn, decl, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

(* 收尾:等这个会话自己发出去的通知都落了账(idle 等 relays),记 session/deleted。 *)
DeleteFinish(s) ==
  /\ life[s] = "deleting"
  /\ \A n \in inflight \cup checking : n.from # s
  /\ life' = [life EXCEPT ![s] = "deleted"]
  /\ UNCHANGED <<torigin, active, queue, runs, nRid, msgs, msgIn, runsIn, decl, inflight, checking, received, late, crashed>>
  /\ UNCHANGED GhostVars

Ends == {"completed", "failed", "aborted"}

(* 照账本该有的回复通知:没删的会话里每一轮已收场的,推给它的 Targets。 *)
Owed == UNION {NoticesOf(runs[r].s, runs[r].origin, "reply", r) : r \in {r2 \in RunIds : runs[r2].out \in Ends /\ life[runs[r2].s] # "deleted"}}

(* 后端重启:内存里还没落账的通知丢了;删除受理只在内存里,没记 session/deleted 的会话重启后照旧活着。 *)
(* RecoverAfterCrash:起来时(开始服务之前)扫账本,目标账本里还没有的回复通知再推一次;               *)
(* 通知 id 由轮 id 派生、落账前在目标里查重,所以同一条在路上只算一份。                                *)
Crash ==
  /\ AllowCrash /\ ~crashed /\ inflight \cup checking # {}
  /\ LET missing == IF RecoverAfterCrash THEN {n \in Owed : n \notin received[n.to]} ELSE {} IN
     /\ inflight' = missing
     /\ revived' = (missing # {})
  /\ checking' = {}
  /\ crashed' = TRUE
  /\ life' = [s \in Sessions |-> IF life[s] = "deleting" THEN "live" ELSE life[s]]
  /\ UNCHANGED <<torigin, active, queue, runs, nRid, msgs, msgIn, runsIn, decl, received, late, dropped>>

Next ==
  \/ \E s \in Sessions : UserTalk(s) \/ RunEnd(s) \/ DeleteStart(s) \/ DeleteFinish(s)
  \/ \E t \in Threads : ThreadOpen(t) \/ ThreadSend(t) \/ Declare(t, "completed") \/ Declare(t, "blocked")
  \/ ProjectSend
  \/ \E n \in inflight : Deliver(n) \/ DeliverCheck(n)
  \/ \E n \in checking : DeliverAppend(n)
  \/ Crash

Spec == Init /\ [][Next]_vars

LiveSpec ==
  /\ Spec
  /\ \A s \in Sessions : WF_vars(RunEnd(s)) /\ WF_vars(DeleteFinish(s))
  /\ WF_vars(\E n \in inflight : Deliver(n) \/ DeliverCheck(n))
  /\ WF_vars(\E n \in checking : DeliverAppend(n))

(***************************************************************************)
(* 看板状态(从事实推,不猜):running > 声明(新消息作废)> failed > idle。    *)
(* 等人同意这一档要权限卡,这里不建模。                                    *)
(***************************************************************************)
LastRunOf(t) == LET mine == {r \in RunIds : runs[r].s = t /\ runs[r].out # "running"} IN
                IF mine = {} THEN 0 ELSE CHOOSE r \in mine : \A r2 \in mine : r2 <= r
Status(t) ==
  IF active[t] # 0 THEN "running"
  ELSE IF decl[t] # "none" THEN decl[t]
  ELSE IF LastRunOf(t) # 0 /\ runs[LastRunOf(t)].out = "failed" THEN "failed"
  ELSE "idle"

(***************************************************************************)
(* 性质                                                                    *)
(***************************************************************************)
ThreadParentLive == \A t \in Threads : life[t] \in {"live", "deleting"} => life[P] = "live"
NoNoticeToDeleted == ~late
NoticeAtMostOnce == \A n \in inflight \cup checking : n \notin received[n.to]
NoticeNeverStartsRun == \A s \in Sessions : runsIn[s] <= msgIn[s]
NoRunInDeleted == \A s \in Sessions : life[s] \in {"deleting", "deleted"} => active[s] = 0
BoardSound == \A t \in Threads : life[t] = "live" => ((Status(t) = "running") <=> (active[t] # 0))

ReplyIn(s, r) == \E n \in received[s] : n.kind = "reply" /\ n.rid = r
Ended(r) == runs[r].s \in Threads /\ runs[r].out \in {"completed", "failed", "aborted"}

(* 来源是项目的线程轮:收场后项目最终收到那条回复通知(项目没删时)。 *)
ProjectHearsItsThreads ==
  \A r \in RunIds : (Ended(r) /\ runs[r].origin = P) ~> (ReplyIn(P, r) \/ life[P] = "deleted")

(* 按任务原话:任何线程轮收场,项目最终收到通知(项目没删时)。 *)
ProjectHearsEveryThreadRun ==
  \A r \in RunIds : Ended(r) ~> (ReplyIn(P, r) \/ life[P] = "deleted")
(***************************************************************************)
(* 可达性探针(不是性质,每条都应当被 TLC 打破)。                             *)
(***************************************************************************)
ProbeNoThreadReplyInP == ~\E n \in received[P] : n.from \in Threads /\ n.kind = "reply"
ProbeNoStatusNoticeInP == ~\E n \in received[P] : n.kind = "status"
ProbeNoChannelOriginThread == ~\E t \in Threads : torigin[t] = C
ProbeNoQueuedInP == queue[P] = <<>>
ProbeNoDeletedProject == life[P] # "deleted"
ProbeNoProjectCopy == ~\E n \in received[P] : n.kind = "reply" /\ n.from \in Threads /\ runs[n.rid].origin # P
ProbeNoRevived == ~revived
ProbeNoDrop == ~dropped
ProbeNoWakeRun == ~\E r \in RunIds, t \in Threads : runs[r].s = P /\ runs[r].origin = P /\ decl[t] = "blocked" /\ active[P] = r
=============================================================================
