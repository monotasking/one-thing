---------------------------- MODULE SessionTurns ----------------------------
(***************************************************************************)
(* 一条会话里的「轮」:发送、跑着时再发、模型逐步请求、中止、重试、开分支、  *)
(* 一轮里的自动压缩、手动压缩、删除。                                      *)
(*                                                                         *)
(* 按 10-24 定的方向建模:账本是唯一事实;跑着时同来源再发的话就是普通用户   *)
(* 消息,每一步请求前读账本、记读点;模型说做完且没有读点之后的同来源消息   *)
(* 才收场;别的来源排队;收场时放槽与记 run/end 是同一步。                  *)
(*                                                                         *)
(* 账本里的一条记录 = 一个 Blank 形状的记录,t 是种类:                       *)
(*   msg  用户消息(src 来源、q 排给哪一轮,0 = 没排队、mid 消息编号)        *)
(*   req  一次模型请求(读账本那一刻落的配方)                               *)
(*   resp 模型这一步的输出(k = done 不再调工具 / tools 要调工具)           *)
(*   tool 这一步的工具结果                                                 *)
(*   end  run/end(k = completed / failed / stale 压缩落点过期 / aborted)    *)
(*   cmp  session/compacted(thru = 落点那一轮)                            *)
(*   fork branch/created;del session/deleted                              *)
(* 记录的序号就是它在 ledger 里的下标。                                    *)
(***************************************************************************)
EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
  Srcs,            \* 来源;"me" 是这条会话自己的用户,"ext" 是别的会话 / 渠道
  MaxMsgs,         \* 用户消息总数上限
  ToolBudget,      \* 每轮至多几次「要调工具」的回复
  MaxRuns,         \* 轮的编号上限(要够用,否则会出假反例)
  MaxCmp,          \* 压缩记录总数上限
  AllowFork, AutoCompact, ManualCompact, AllowAbort, AllowDelete, AllowFail,
  StepOrder,       \* "atRequest":一步的输出排在它发请求那一刻;"atRecord":排在它自己落账那一刻
  QueuedOrder,     \* "atRunStart":排队的话排在它那一轮开始处;"atArrival":排在它到达处
  ForkGuard,       \* "none" = 10-24 之前的契约:开分支不查,重试只拒「这条消息之前有一轮没收场」;
                   \* "busyBranch" = U57:分叉点所在的分支(从开头开的看 b0)有一轮在跑,重试与开分支都拒
  OldEndOrder,     \* TRUE = 旧收场顺序:先记 run/end,下一步才放槽
  OldSteerMark,    \* TRUE = 旧插话标记:读点只在第一次读账本时记
  LateRecipe       \* TRUE = 配方晚一步才落账,读点与这一步的位置取配方的位置(而不是读账本那一刻)

Branches == {"b0", "b1"}
RunIds == 1..MaxRuns
Running == {"ready", "compacting", "recompose", "reading", "await", "tooling"}
Ended == {"ending", "done"}

VARIABLES
  ledger,     \* 账本
  runs,       \* 每一轮的状态
  slot,       \* 每条分支的槽:在跑那一轮的编号,0 = 空闲
  queue,      \* 每条分支上排着队的轮(别的来源)
  fork,       \* b1 是怎么开出来的
  mc,         \* 在飞的手动压缩
  msgs,       \* 已发的用户消息数
  nextRun,    \* 下一个轮编号
  deleting,   \* 删除已受理
  deleted,    \* session/deleted 已落账
  lastHist,   \* 幽灵变量:每条分支上一次请求的历史
  lastStep,   \* 幽灵变量:每条分支上一次请求是哪一轮的第几步
  lastCmp,    \* 幽灵变量:上一次请求时生效的压缩
  cover,      \* 幽灵变量:每条压缩记录的摘要实际覆盖了哪些记录
  abandoned,  \* 幽灵变量:中止时还没读到的消息(不承诺回答)
  viol        \* 幽灵变量:动作当场发现的违例

vars == <<ledger, runs, slot, queue, fork, mc, msgs, nextRun, deleting, deleted,
          lastHist, lastStep, lastCmp, cover, abandoned, viol>>

Blank == [t |-> "none", br |-> "b0", src |-> "none", q |-> 0, mid |-> 0,
          run |-> 0, step |-> 0, k |-> "none", thru |-> 0]
MsgRec(b, s, q, mid) == [Blank EXCEPT !.t = "msg", !.br = b, !.src = s, !.q = q, !.mid = mid]
ReqRec(b, r, j) == [Blank EXCEPT !.t = "req", !.br = b, !.run = r, !.step = j]
RespRec(b, r, j, k) == [Blank EXCEPT !.t = "resp", !.br = b, !.run = r, !.step = j, !.k = k]
ToolRec(b, r, j) == [Blank EXCEPT !.t = "tool", !.br = b, !.run = r, !.step = j]
EndRec(b, r, k) == [Blank EXCEPT !.t = "end", !.br = b, !.run = r, !.k = k]
CmpRec(b, L) == [Blank EXCEPT !.t = "cmp", !.br = b, !.thru = L]
ForkRec == [Blank EXCEPT !.t = "fork", !.br = "b1"]
DelRec == [Blank EXCEPT !.t = "del"]

NoRun == [phase |-> "none", br |-> "b0", src |-> "none", opener |-> 0, step |-> 0,
          tools |-> 0, rp |-> 0, ep |-> 0, rp1 |-> 0, seen |-> 0, landing |-> 0,
          lastResp |-> "none", startAt |-> 0, out |-> "none", cmps |-> 0]
NoFork == [exists |-> FALSE, kind |-> "none", point |-> 0, snap |-> {}]
NoMC == [active |-> FALSE, br |-> "b0", thru |-> 0, hs |-> 0]

(***************************************************************************)
(* 历史的排序键:三元组按字典序比。                                         *)
(***************************************************************************)
KeyLT(x, y) == \/ x[1] < y[1]
               \/ x[1] = y[1] /\ x[2] < y[2]
               \/ x[1] = y[1] /\ x[2] = y[2] /\ x[3] < y[3]
KeyLE(x, y) == x = y \/ KeyLT(x, y)

ReqSeq(r, j) == CHOOSE i \in DOMAIN ledger :
                  ledger[i].t = "req" /\ ledger[i].run = r /\ ledger[i].step = j

Started(q) == runs[q].startAt # 0

Key(i) ==
  LET x == ledger[i] IN
  IF x.t = "msg"
  THEN IF x.q # 0 /\ QueuedOrder = "atRunStart" /\ Started(x.q)
       THEN <<runs[x.q].startAt, 1, i>>
       ELSE <<i, 0, 0>>
  ELSE IF StepOrder = "atRequest"
       THEN <<ReqSeq(x.run, x.step), 2, i>>
       ELSE <<i, 2, 0>>

Content(i) == ledger[i].t \in {"msg", "resp", "tool"}
Placed(i) == (ledger[i].t = "msg" /\ ledger[i].q # 0) => Started(ledger[i].q)
OutputsOfRun(r) == {i \in DOMAIN ledger : ledger[i].t \in {"resp", "tool"} /\ ledger[i].run = r}
HasOutput(r) == OutputsOfRun(r) # {}
MaxKeyOf(S) == CHOOSE k \in {Key(i) : i \in S} : \A i \in S : KeyLE(Key(i), k)
MaxKey(r) == MaxKeyOf(OutputsOfRun(r))

(***************************************************************************)
(* 分支:b1 继承 b0 上排在分叉点之前(含)的内容。分叉点是一条用户消息,     *)
(* 或者一轮的回答(那一轮最后一条输出)。                                   *)
(***************************************************************************)
ForkKeyOK(i, kind, point) ==
  CASE kind = "msg" -> KeyLE(Key(i), Key(point))
    [] kind = "run" -> KeyLE(Key(i), MaxKey(point))
    [] OTHER -> FALSE

InheritedSet(kind, point) ==
  {i \in DOMAIN ledger : ledger[i].br = "b0" /\ Content(i) /\ Placed(i) /\ ForkKeyOK(i, kind, point)}

Inherited(i) == fork.exists /\ ledger[i].br = "b0" /\ Content(i) /\ Placed(i)
                /\ ForkKeyOK(i, fork.kind, fork.point)

OnChain(i, b) == IF b = "b0" THEN ledger[i].br = "b0" ELSE ledger[i].br = "b1" \/ Inherited(i)

RunOnChain(L, b) == \/ runs[L].br = b
                    \/ b = "b1" /\ runs[L].br = "b0" /\ \A i \in OutputsOfRun(L) : Inherited(i)

(***************************************************************************)
(* 读点 p 时这条分支上看得见的内容:分支链上、序号不大于 p、排队的话只在    *)
(* 它那一轮开始之后才算数。                                                *)
(***************************************************************************)
Visible(i, b, p) ==
  /\ i <= p /\ Content(i) /\ OnChain(i, b) /\ Placed(i)
  /\ ((ledger[i].t = "msg" /\ ledger[i].q # 0) => runs[ledger[i].q].startAt <= p)

CmpsOn(b, n) == {i \in 1..n : ledger[i].t = "cmp" /\ RunOnChain(ledger[i].thru, b)}
CmpOn(b, n) ==
  IF CmpsOn(b, n) = {} THEN 0
  ELSE CHOOSE c \in CmpsOn(b, n) :
         \A d \in CmpsOn(b, n) : KeyLE(MaxKey(ledger[d].thru), MaxKey(ledger[c].thru))

RECURSIVE SortByKey(_)
SortByKey(S) ==
  IF S = {} THEN <<>>
  ELSE LET m == CHOOSE i \in S : \A j \in S : KeyLE(Key(i), Key(j))
       IN <<m>> \o SortByKey(S \ {m})

(* 一次请求交给模型的历史:按键排好的可见内容;有压缩时落点之前换成一个摘要标记 -c。 *)
History(b, p) ==
  LET V == {i \in 1..p : Visible(i, b, p)}
      c == CmpOn(b, p)
  IN IF c = 0 THEN SortByKey(V)
     ELSE <<-c>> \o SortByKey({i \in V : KeyLT(MaxKey(ledger[c].thru), Key(i))})

Outputs(st) == SortByKey({i \in DOMAIN ledger : ledger[i].t \in {"resp", "tool"}
                                               /\ ledger[i].run = st[1] /\ ledger[i].step = st[2]})

IsPrefix(s, t) == Len(s) <= Len(t) /\ SubSeq(t, 1, Len(s)) = s

PairingOK(H) ==
  \A k \in 1..Len(H) :
    (H[k] > 0 /\ ledger[H[k]].t = "resp" /\ ledger[H[k]].k = "tools") =>
      /\ k < Len(H) /\ H[k + 1] > 0
      /\ ledger[H[k + 1]].t = "tool" /\ ledger[H[k + 1]].run = ledger[H[k]].run
      /\ ledger[H[k + 1]].step = ledger[H[k]].step

(***************************************************************************)
(* 压缩落点合法:那一轮已收场、有输出、在这条分支链上、在本轮之前、比这条链  *)
(* 上(只看序号不大于 n 的压缩记录)上一次压的晚。                          *)
(***************************************************************************)
OpenerKey(r) == Key(runs[r].opener)
LaterThanCmp(L, b, n) ==
  LET prev == CmpOn(b, n) IN
  IF prev = 0 THEN TRUE ELSE KeyLT(MaxKey(ledger[prev].thru), MaxKey(L))
Valid(L, b, cur, n) ==
  /\ runs[L].phase \in Ended
  /\ HasOutput(L)
  /\ RunOnChain(L, b)
  /\ IF cur = 0 THEN TRUE ELSE L # cur /\ KeyLT(MaxKey(L), OpenerKey(cur))
  /\ LaterThanCmp(L, b, n)

(* 和轮 r 同来源、同分支、没排给别的轮的用户消息 *)
SameGroup(i, r) ==
  /\ ledger[i].t = "msg" /\ ledger[i].br = runs[r].br /\ ledger[i].src = runs[r].src
  /\ (ledger[i].q = 0 \/ ledger[i].q = r)
UnreadSame(r) == {i \in DOMAIN ledger : SameGroup(i, r) /\ i > runs[r].rp}

(* 消息 i 之前还有一轮没收场(i 是插进那一轮的话,或排在它后面的) *)
InUnfinishedRun(i, b) ==
  \E u \in RunIds : runs[u].phase \in Running /\ runs[u].br = b /\ runs[u].startAt < i

AnySlot == \E b \in Branches : slot[b] # 0
StaleBusy == \A b \in Branches : slot[b] # 0 => runs[slot[b]].phase \in Ended
CmpCount == Cardinality({i \in DOMAIN ledger : ledger[i].t = "cmp"})

Init ==
  /\ ledger = <<>>
  /\ runs = [r \in RunIds |-> NoRun]
  /\ slot = [b \in Branches |-> 0]
  /\ queue = [b \in Branches |-> <<>>]
  /\ fork = NoFork
  /\ mc = NoMC
  /\ msgs = 0
  /\ nextRun = 1
  /\ deleting = FALSE
  /\ deleted = FALSE
  /\ lastHist = [b \in Branches |-> <<>>]
  /\ lastStep = [b \in Branches |-> <<0, 0>>]
  /\ lastCmp = [b \in Branches |-> 0]
  /\ cover = [x \in {} |-> {}]
  /\ abandoned = {}
  /\ viol = {}

(***************************************************************************)
(* 收场。新顺序:同一步里放槽、记 run/end、起下一轮。下一轮:不是被中止的、  *)
(* 读点之后还有同来源的话(只会在失败时出现),就为它们接着起一轮;否则起    *)
(* 排着队的下一轮。旧顺序(OldEndOrder):这一步只记 run/end,槽还占着,       *)
(* Release 才放、才起下一轮。                                              *)
(***************************************************************************)
FollowUpOf(r, out) == ~deleting /\ out # "aborted" /\ UnreadSame(r) # {}
LatestUnread(r) == CHOOSE i \in UnreadSame(r) : \A k \in UnreadSame(r) : k <= i

(* 放槽之后起下一轮:out 是收场结果,rs 是收场那一轮已更新过的 runs,at 是新一轮的 startAt。 *)
StartNext(r, out, rs, at) ==
  LET b == runs[r].br
      q == IF queue[b] = <<>> \/ deleting THEN 0 ELSE Head(queue[b])
      f == nextRun
  IN IF FollowUpOf(r, out) /\ f <= MaxRuns
     THEN /\ runs' = [rs EXCEPT ![f] = [NoRun EXCEPT !.phase = "ready", !.br = b, !.src = runs[r].src,
                                                      !.opener = LatestUnread(r), !.startAt = at]]
          /\ slot' = [slot EXCEPT ![b] = f]
          /\ nextRun' = f + 1
          /\ UNCHANGED queue
     ELSE /\ runs' = IF q = 0 THEN rs ELSE [rs EXCEPT ![q].phase = "ready", ![q].startAt = at]
          /\ slot' = [slot EXCEPT ![b] = q]
          /\ queue' = [queue EXCEPT ![b] = IF q = 0 THEN @ ELSE Tail(@)]
          /\ UNCHANGED nextRun

EndRun(r, out, base) ==
  LET b == runs[r].br
      unread == {ledger[i].mid : i \in UnreadSame(r)}
  IN /\ ledger' = Append(base, EndRec(b, r, out))
     /\ abandoned' = IF out = "aborted" THEN abandoned \cup unread ELSE abandoned
     /\ IF OldEndOrder
        THEN /\ runs' = [runs EXCEPT ![r].phase = "ending", ![r].out = out]
             /\ UNCHANGED <<slot, queue, nextRun>>
        ELSE StartNext(r, out, [runs EXCEPT ![r].phase = "done", ![r].out = out], Len(base) + 1)

Release(r) ==
  /\ OldEndOrder /\ runs[r].phase = "ending"
  /\ StartNext(r, runs[r].out, [runs EXCEPT ![r].phase = "done"], Len(ledger))
  /\ UNCHANGED <<ledger, fork, mc, msgs, deleting, deleted, lastHist, lastStep, lastCmp, cover, abandoned, viol>>

(***************************************************************************)
(* 用户(或别的来源)往分支 b 发一条话。                                     *)
(***************************************************************************)
UserSend(b, s) ==
  /\ msgs < MaxMsgs /\ ~deleting
  /\ b = "b0" \/ fork.exists
  /\ LET n == Len(ledger) + 1
         mid == msgs + 1
         h == slot[b]
         sameQ == {k \in 1..Len(queue[b]) : runs[queue[b][k]].src = s}
     IN \/ /\ h = 0 /\ nextRun <= MaxRuns
           /\ ledger' = Append(ledger, MsgRec(b, s, 0, mid))
           /\ runs' = [runs EXCEPT ![nextRun] = [NoRun EXCEPT !.phase = "ready", !.br = b, !.src = s,
                                                               !.opener = n, !.startAt = n]]
           /\ slot' = [slot EXCEPT ![b] = nextRun]
           /\ nextRun' = nextRun + 1
           /\ UNCHANGED <<queue, viol>>
        \/ /\ h # 0 /\ runs[h].src = s
           /\ ledger' = Append(ledger, MsgRec(b, s, 0, mid))
           /\ viol' = IF runs[h].phase \in Ended THEN viol \cup {"joinEnded"} ELSE viol
           /\ UNCHANGED <<runs, slot, queue, nextRun>>
        \/ /\ h # 0 /\ runs[h].src # s /\ sameQ # {}
           /\ ledger' = Append(ledger, MsgRec(b, s, queue[b][CHOOSE k \in sameQ : TRUE], mid))
           /\ UNCHANGED <<runs, slot, queue, nextRun, viol>>
        \/ /\ h # 0 /\ runs[h].src # s /\ sameQ = {} /\ nextRun <= MaxRuns
           /\ ledger' = Append(ledger, MsgRec(b, s, nextRun, mid))
           /\ runs' = [runs EXCEPT ![nextRun] = [NoRun EXCEPT !.phase = "queued", !.br = b, !.src = s, !.opener = n]]
           /\ queue' = [queue EXCEPT ![b] = Append(@, nextRun)]
           /\ nextRun' = nextRun + 1
           /\ UNCHANGED <<slot, viol>>
  /\ msgs' = msgs + 1
  /\ UNCHANGED <<fork, mc, deleting, deleted, lastHist, lastStep, lastCmp, cover, abandoned>>

(***************************************************************************)
(* 一次模型请求:读账本、记读点、按读点拼历史。这里同时检查四件事:          *)
(* 缓存前缀、工具配对、同一批输入请求两次、压缩丢消息。LateRecipe 时这一步 *)
(* 只读账本,配方由 WriteRecipe 晚一步落账。                                *)
(***************************************************************************)
Request(r) ==
  /\ runs[r].phase \in {"ready", "recompose"} /\ ~deleting
  /\ LET b == runs[r].br
         p == Len(ledger)
         j == runs[r].step
         H == History(b, p)
         c == CmpOn(b, p)
         prefixBad == lastStep[b][1] # 0 /\ c = lastCmp[b]
                      /\ ~IsPrefix(lastHist[b] \o Outputs(lastStep[b]), H)
         pairBad == ~PairingOK(H)
         dupBad == j > 0 /\ runs[r].lastResp = "done"
                   /\ ~(\E i \in (runs[r].ep + 1)..p : SameGroup(i, r))
         lostBad == c # 0 /\ ~({i \in 1..p : Visible(i, b, p) /\ KeyLE(Key(i), MaxKey(ledger[c].thru))}
                                \subseteq cover[c])
         mark == IF OldSteerMark /\ runs[r].phase = "recompose" THEN runs[r].rp1 ELSE p
     IN /\ ledger' = IF LateRecipe THEN ledger ELSE Append(ledger, ReqRec(b, r, j))
        /\ runs' = [runs EXCEPT ![r].phase = IF LateRecipe THEN "reading" ELSE "await", ![r].ep = p,
                                ![r].rp = IF LateRecipe THEN @ ELSE mark, ![r].seen = p]
        /\ lastHist' = [lastHist EXCEPT ![b] = H]
        /\ lastStep' = [lastStep EXCEPT ![b] = <<r, j>>]
        /\ lastCmp' = [lastCmp EXCEPT ![b] = c]
        /\ viol' = viol \cup (IF prefixBad THEN {"prefix"} ELSE {})
                        \cup (IF pairBad THEN {"pair"} ELSE {})
                        \cup (IF dupBad THEN {"dup"} ELSE {})
                        \cup (IF lostBad THEN {"lost"} ELSE {})
  /\ UNCHANGED <<slot, queue, fork, mc, msgs, nextRun, deleting, deleted, cover, abandoned>>

(* LateRecipe:配方这才落账,读点取配方的位置(读账本之后到这一刻之间到的话被算成读过)。 *)
WriteRecipe(r) ==
  /\ runs[r].phase = "reading" /\ ~deleting
  /\ ledger' = Append(ledger, ReqRec(runs[r].br, r, runs[r].step))
  /\ runs' = [runs EXCEPT ![r].phase = "await", ![r].rp = Len(ledger)]
  /\ UNCHANGED <<slot, queue, fork, mc, msgs, nextRun, deleting, deleted, lastHist, lastStep, lastCmp,
                 cover, abandoned, viol>>

(* 一轮里的自动压缩:第一次读账本(记读点)、挑落点、请模型写摘要(在飞)。 *)
RequestCompact(r) ==
  /\ AutoCompact /\ runs[r].phase = "ready" /\ ~deleting
  /\ runs[r].cmps < 1 /\ CmpCount < MaxCmp
  /\ \E L \in RunIds :
       /\ Valid(L, runs[r].br, r, Len(ledger))
       /\ runs' = [runs EXCEPT ![r].phase = "compacting", ![r].rp1 = Len(ledger), ![r].rp = Len(ledger),
                               ![r].seen = Len(ledger), ![r].landing = L, ![r].cmps = @ + 1]
  /\ UNCHANGED <<ledger, slot, queue, fork, mc, msgs, nextRun, deleting, deleted,
                 lastHist, lastStep, lastCmp, cover, abandoned, viol>>

(* 摘要回来:失败即停;落点照现在的账不合法 = 过期(COMPACT_STALE)或程序错。 *)
CompactWrite(r) ==
  /\ runs[r].phase = "compacting" /\ ~deleting
  /\ LET b == runs[r].br
         L == runs[r].landing
         n == Len(ledger) + 1
         c0 == CmpOn(b, Len(ledger))
         covered == (IF c0 = 0 THEN {} ELSE cover[c0])
                    \cup {i \in 1..runs[r].rp1 : Visible(i, b, runs[r].rp1) /\ KeyLE(Key(i), MaxKey(L))}
     IN \/ /\ AllowFail
           /\ EndRun(r, "failed", ledger)
           /\ UNCHANGED <<cover, viol>>
        \/ /\ Valid(L, b, r, Len(ledger))
           /\ ledger' = Append(ledger, CmpRec(b, L))
           /\ runs' = [runs EXCEPT ![r].phase = "recompose"]
           /\ cover' = [x \in DOMAIN cover \cup {n} |-> IF x = n THEN covered ELSE cover[x]]
           /\ UNCHANGED <<slot, queue, abandoned, viol, nextRun>>
        \/ /\ ~Valid(L, b, r, Len(ledger))
           /\ EndRun(r, IF Valid(L, b, r, runs[r].rp1) THEN "stale" ELSE "failed", ledger)
           /\ viol' = IF Valid(L, b, r, runs[r].rp1) THEN viol ELSE viol \cup {"landing"}
           /\ UNCHANGED cover
  /\ UNCHANGED <<fork, mc, msgs, deleting, deleted, lastHist, lastStep, lastCmp>>

(* 模型回话。做完:同一步里判读点之后还有没有同来源的话,有就再走一步,没有就收场。 *)
Respond(r) ==
  /\ runs[r].phase = "await" /\ ~deleting
  /\ LET b == runs[r].br
         j == runs[r].step
         base == Append(ledger, RespRec(b, r, j, "done"))
     IN \/ /\ UnreadSame(r) # {}
           /\ ledger' = base
           /\ runs' = [runs EXCEPT ![r].phase = "ready", ![r].lastResp = "done", ![r].step = @ + 1]
           /\ UNCHANGED <<slot, queue, abandoned, nextRun, viol>>
        \/ /\ UnreadSame(r) = {}
           /\ EndRun(r, "completed", base)
           /\ viol' = IF \E i \in DOMAIN ledger : SameGroup(i, r) /\ i > runs[r].ep
                      THEN viol \cup {"missed"} ELSE viol
        \/ /\ runs[r].tools < ToolBudget
           /\ ledger' = Append(ledger, RespRec(b, r, j, "tools"))
           /\ runs' = [runs EXCEPT ![r].phase = "tooling", ![r].lastResp = "tools", ![r].tools = @ + 1]
           /\ UNCHANGED <<slot, queue, abandoned, nextRun, viol>>
        \/ /\ AllowFail
           /\ EndRun(r, "failed", ledger)
           /\ UNCHANGED viol
  /\ UNCHANGED <<fork, mc, msgs, deleting, deleted, lastHist, lastStep, lastCmp, cover>>

ToolDone(r) ==
  /\ runs[r].phase = "tooling" /\ ~deleting
  /\ ledger' = Append(ledger, ToolRec(runs[r].br, r, runs[r].step))
  /\ runs' = [runs EXCEPT ![r].phase = "ready", ![r].step = @ + 1]
  /\ UNCHANGED <<slot, queue, fork, mc, msgs, nextRun, deleting, deleted, lastHist, lastStep, lastCmp,
                 cover, abandoned, viol>>

(* 中止:工具跑到一半的先把(被中止的)结果落账,保证配对;删除时也走这里。 *)
Abort(b) ==
  /\ AllowAbort \/ deleting
  /\ slot[b] # 0 /\ runs[slot[b]].phase \in Running
  /\ LET r == slot[b]
         base == IF runs[r].phase = "tooling" THEN Append(ledger, ToolRec(b, r, runs[r].step)) ELSE ledger
     IN EndRun(r, "aborted", base)
  /\ UNCHANGED <<fork, mc, msgs, deleting, deleted, lastHist, lastStep, lastCmp, cover, viol>>

(* 分叉点都在 b0 上(从开头开的也看 b0):U57 下 b0 有一轮在跑就拒,不管分叉点是哪一条。 *)
BranchIdle(b) == slot[b] = 0

(* 重试:从 b0 上的用户消息 m(含)开 b1,不记新消息,直接在 b1 上起一轮。 *)
RetryOK(m) == IF ForkGuard = "busyBranch" THEN BranchIdle("b0") ELSE ~InUnfinishedRun(m, "b0")

Retry(m) ==
  /\ AllowFork /\ ~fork.exists /\ ~deleting /\ nextRun <= MaxRuns
  /\ m \in DOMAIN ledger /\ ledger[m].t = "msg" /\ ledger[m].br = "b0" /\ Placed(m)
  /\ RetryOK(m)
  /\ ledger' = Append(ledger, ForkRec)
  /\ fork' = [exists |-> TRUE, kind |-> "msg", point |-> m, snap |-> InheritedSet("msg", m)]
  /\ runs' = [runs EXCEPT ![nextRun] = [NoRun EXCEPT !.phase = "ready", !.br = "b1", !.src = "me",
                                                      !.opener = m, !.startAt = Len(ledger) + 1]]
  /\ slot' = [slot EXCEPT !["b1"] = nextRun]
  /\ nextRun' = nextRun + 1
  /\ UNCHANGED <<queue, mc, msgs, deleting, deleted, lastHist, lastStep, lastCmp, cover, abandoned, viol>>

(* session.branch:从会话开头、一条消息、或一轮的回答处开 b1。"none" 时不查「正在跑」。 *)
BranchOK == ForkGuard = "none" \/ BranchIdle("b0")

ForkPoints ==
  {<<"null", 0>>}
  \cup {<<"msg", i>> : i \in {i \in DOMAIN ledger : ledger[i].t = "msg" /\ ledger[i].br = "b0" /\ Placed(i)}}
  \cup {<<"run", r>> : r \in {r \in RunIds : runs[r].br = "b0" /\ HasOutput(r)}}

Branch ==
  /\ AllowFork /\ ~fork.exists /\ ~deleting
  /\ BranchOK
  /\ \E fp \in ForkPoints :
       /\ ledger' = Append(ledger, ForkRec)
       /\ fork' = [exists |-> TRUE, kind |-> fp[1], point |-> fp[2],
                   snap |-> IF fp[1] = "null" THEN {} ELSE InheritedSet(fp[1], fp[2])]
  /\ UNCHANGED <<runs, slot, queue, mc, msgs, nextRun, deleting, deleted, lastHist, lastStep, lastCmp,
                 cover, abandoned, viol>>

(* 换工作目录 / 手动压缩 / U57 的重试与开分支在有轮在跑时被答 SESSION_RUNNING:只记它是不是「冤枉」的。 *)
BusyReply ==
  /\ AnySlot /\ ~deleting
  /\ viol' = IF StaleBusy THEN viol \cup {"staleBusy"} ELSE viol
  /\ UNCHANGED <<ledger, runs, slot, queue, fork, mc, msgs, nextRun, deleting, deleted,
                 lastHist, lastStep, lastCmp, cover, abandoned>>

ManualStart ==
  /\ ManualCompact /\ ~mc.active /\ ~deleting /\ ~AnySlot /\ CmpCount < MaxCmp
  /\ \E b \in Branches, L \in RunIds :
       /\ b = "b0" \/ fork.exists
       /\ Valid(L, b, 0, Len(ledger))
       /\ mc' = [active |-> TRUE, br |-> b, thru |-> L, hs |-> Len(ledger)]
  /\ UNCHANGED <<ledger, runs, slot, queue, fork, msgs, nextRun, deleting, deleted,
                 lastHist, lastStep, lastCmp, cover, abandoned, viol>>

ManualWrite ==
  /\ mc.active
  /\ mc' = NoMC
  /\ LET b == mc.br
         L == mc.thru
         n == Len(ledger) + 1
         c0 == CmpOn(b, Len(ledger))
         covered == (IF c0 = 0 THEN {} ELSE cover[c0])
                    \cup {i \in 1..mc.hs : Visible(i, b, mc.hs) /\ KeyLE(Key(i), MaxKey(L))}
     IN IF deleting \/ AnySlot
        THEN /\ viol' = IF ~deleting /\ StaleBusy THEN viol \cup {"staleBusy"} ELSE viol
             /\ UNCHANGED <<ledger, cover>>
        ELSE IF Valid(L, b, 0, Len(ledger))
        THEN /\ ledger' = Append(ledger, CmpRec(b, L))
             /\ cover' = [x \in DOMAIN cover \cup {n} |-> IF x = n THEN covered ELSE cover[x]]
             /\ UNCHANGED viol
        ELSE /\ viol' = IF Valid(L, b, 0, mc.hs) THEN viol ELSE viol \cup {"landing"}
             /\ UNCHANGED <<ledger, cover>>
  /\ UNCHANGED <<runs, slot, queue, fork, msgs, nextRun, deleting, deleted, lastHist, lastStep, lastCmp, abandoned>>

ManualFail ==
  /\ mc.active /\ AllowFail
  /\ mc' = NoMC
  /\ UNCHANGED <<ledger, runs, slot, queue, fork, msgs, nextRun, deleting, deleted,
                 lastHist, lastStep, lastCmp, cover, abandoned, viol>>

(* 删除:受理后不收新话、排队的轮作废、在跑的被中止;都收场后记 session/deleted。 *)
StartDelete ==
  /\ AllowDelete /\ ~deleting
  /\ deleting' = TRUE
  /\ queue' = [b \in Branches |-> <<>>]
  /\ runs' = [r \in RunIds |-> IF runs[r].phase = "queued" THEN [runs[r] EXCEPT !.phase = "dropped"] ELSE runs[r]]
  /\ UNCHANGED <<ledger, slot, fork, mc, msgs, nextRun, deleted, lastHist, lastStep, lastCmp, cover, abandoned, viol>>

FinishDelete ==
  /\ deleting /\ ~deleted /\ \A b \in Branches : slot[b] = 0
  /\ ledger' = Append(ledger, DelRec)
  /\ deleted' = TRUE
  /\ UNCHANGED <<runs, slot, queue, fork, mc, msgs, nextRun, deleting, lastHist, lastStep, lastCmp,
                 cover, abandoned, viol>>

RunStep(r) == Request(r) \/ WriteRecipe(r) \/ CompactWrite(r) \/ Respond(r) \/ ToolDone(r) \/ Release(r)

Next ==
  \/ \E b \in Branches, s \in Srcs : UserSend(b, s)
  \/ \E r \in RunIds : RunStep(r) \/ RequestCompact(r)
  \/ \E b \in Branches : Abort(b)
  \/ \E m \in DOMAIN ledger : Retry(m)
  \/ Branch
  \/ BusyReply \/ ManualStart \/ ManualWrite \/ ManualFail
  \/ StartDelete \/ FinishDelete

Spec == Init /\ [][Next]_vars

LiveSpec == Spec /\ \A r \in RunIds : WF_vars(RunStep(r))

(***************************************************************************)
(* 性质                                                                    *)
(***************************************************************************)
OneRunPerBranch ==
  \A b \in Branches :
    /\ Cardinality({r \in RunIds : runs[r].br = b /\ runs[r].phase \in Running}) <= 1
    /\ (slot[b] # 0 => runs[slot[b]].br = b)

NoStaleBusy == "staleBusy" \notin viol
NoJoinEnded == "joinEnded" \notin viol
NoDupRequest == "dup" \notin viol
NoMissedMessage == "missed" \notin viol
CachePrefix == "prefix" \notin viol
ToolPairing == "pair" \notin viol
CompactNoLoss == "lost" \notin viol
CompactLanding == "landing" \notin viol

ForkFrozen == fork.exists => InheritedSet(fork.kind, fork.point) = fork.snap

NoAppendAfterDelete == \A i \in DOMAIN ledger : ledger[i].t = "del" => i = Len(ledger)
NoRunAfterDelete == deleted => \A r \in RunIds : runs[r].phase \notin Running \cup {"queued"}

Sent(mid) == \E i \in DOMAIN ledger : ledger[i].t = "msg" /\ ledger[i].mid = mid
MsgSeq(mid) == CHOOSE i \in DOMAIN ledger : ledger[i].t = "msg" /\ ledger[i].mid = mid
ReadBy(i, r) ==
  \/ runs[r].opener = i
  \/ /\ runs[r].br = ledger[i].br /\ i <= runs[r].seen
     /\ \/ ledger[i].q = 0
        \/ ledger[i].q = r
        \/ Started(ledger[i].q) /\ runs[ledger[i].q].startAt <= runs[r].seen
Answered(mid) == Sent(mid) /\ \E r \in RunIds : runs[r].phase \in Ended /\ ReadBy(MsgSeq(mid), r)

EveryMessageAnswered ==
  \A mid \in 1..MaxMsgs : Sent(mid) ~> (Answered(mid) \/ mid \in abandoned \/ deleting)
(***************************************************************************)
(* 可达性探针:不是性质。每条都应当被 TLC 打破(说明那种情形在模型里真的会  *)
(* 出现),用来证明上面的性质不是因为模型走不到才「过了」。                   *)
(***************************************************************************)
EndsWith(k) == \E i \in DOMAIN ledger : ledger[i].t = "end" /\ ledger[i].k = k
ProbeNoSteer == ~\E r \in RunIds : runs[r].lastResp = "done" /\ runs[r].step > 0
ProbeNoQueuedRun == ~\E r \in RunIds : runs[r].phase = "done" /\ \E i \in DOMAIN ledger : ledger[i].t = "msg" /\ ledger[i].q = r
ProbeNoToolStep == ~\E i \in DOMAIN ledger : ledger[i].t = "tool"
ProbeNoAbandoned == abandoned = {}
ProbeNoAutoCompact == ~\E r \in RunIds : runs[r].phase = "recompose"
ProbeNoMsgDuringCompact == ~\E r \in RunIds : runs[r].phase = "recompose" /\ \E i \in DOMAIN ledger : ledger[i].t = "msg" /\ i > runs[r].rp1
ProbeNoStale == ~EndsWith("stale")
ProbeNoCompact == ~\E i \in DOMAIN ledger : ledger[i].t = "cmp"
ProbeNoManualWrite == ~((\E i \in DOMAIN ledger : ledger[i].t = "cmp") /\ \A r \in RunIds : runs[r].cmps = 0)
ProbeNoManualStale == ~(mc.active /\ ~Valid(mc.thru, mc.br, 0, Len(ledger)) /\ Valid(mc.thru, mc.br, 0, mc.hs))
ProbeNoRetryRun == ~\E r \in RunIds : runs[r].br = "b1" /\ runs[r].phase = "done" /\ fork.kind = "msg"
ProbeNoBothBranchesRunning == ~(slot["b0"] # 0 /\ slot["b1"] # 0)
ProbeNoCmpOnFork == ~\E i \in DOMAIN ledger : ledger[i].t = "cmp" /\ ledger[i].br = "b1"
ProbeNoDeleteWhileRunning == ~(deleted /\ EndsWith("aborted"))
=============================================================================
