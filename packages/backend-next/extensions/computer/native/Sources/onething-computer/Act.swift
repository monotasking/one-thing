import ApplicationServices
import ComputerCore
import CoreGraphics
import Foundation

/// act:在后台对一个 app 做一步动作,然后核对有没有生效,再看一次交回新的界面。
///
/// 顺序是「先无障碍动作,再像素事件」:按钮先 AXPress、右键先 AXShowMenu、填值写 AXValue、输入先往焦点写 AXSelectedText;
/// 这些都不需要焦点。做不了的(双击、滚动、拖拽、按坐标点、按键、AX 写不进去的输入)再合成键鼠事件,按进程投递给这个 app
/// (见 Events)。整个过程不激活 app、不抬窗口、不动你的鼠标。
enum Act {
    /// 快照超过这么久就不拿它当「动作之前」的界面,重读一遍。
    static let freshSnapshotSeconds = 10.0
    /// 动作之后最多等这么久看界面变没变,每隔 pollInterval 读一次。
    static let settleSeconds = 1.2
    static let pollInterval: UInt64 = 150_000_000

    static func run(_ params: [String: Any], workspace: Workspace) async throws -> [String: Any] {
        guard let name = params.string("app") else { throw ComputerError.badRequest("act 要 app") }
        let action = try parseAction(params["action"] as? [String: Any]).get()
        guard AXIsProcessTrusted() else { throw ComputerError("no_accessibility", "还没有辅助功能权限") }
        if Guards.screenLocked() { throw ComputerError("screen_locked", "Mac 已锁屏") }
        let app = try Apps.runningApp(name)
        let pid = app.pid ?? 0

        let snapshot = params.int("snapshot").flatMap { workspace.snapshots.get($0) }
        if !action.elementIndexes.isEmpty, snapshot == nil || snapshot?.pid != pid {
            throw ComputerError("stale_snapshot", "找不到这次动作对应的那一次 look(太久了,或 app 重开过)")
        }
        let windowsBefore = usableWindows(Apps.windows(pid: pid))
        let window = try pickTarget(app: app, windows: windowsBefore, snapshot: snapshot, wanted: params.int("window").map { UInt32(clamping: $0) }, workspace: workspace)

        if action.usesKeyboard {
            if Guards.secureInputOn() { throw ComputerError("secure_input", "系统的安全输入开着(某个密码框有焦点,或终端开了安全键盘输入)") }
            if let focused = focusedElement(pid: pid), isSecure(focused) { throw ComputerError("secure_field", "焦点在密码框上") }
        }

        let before: (mark: String, count: Int)
        if let snapshot, snapshot.windowId == window.id, Date().timeIntervalSince(snapshot.takenAt) < freshSnapshotSeconds {
            before = (snapshot.fingerprint, snapshot.elementCount)
        } else {
            before = workspace.fingerprint(pid: pid, window: window) ?? ("", 0)
        }

        let context = Context(pid: pid, window: window, elements: snapshot?.payload ?? [])
        // 带 foreground 来的(你在卡上答应过这个 app 可以切前台):键鼠动作在前台用真输入做,见 Foreground。
        let foreground = params.bool("foreground", default: false) && usesForeground(action)
        let done = foreground ? try await Foreground.perform(action, context) : try await perform(action, context)
        let electron = Apps.isElectron(pid: pid)
        var verdict: ActVerdict
        if let direct = done.verdict {
            verdict = direct
        } else {
            verdict = await waitForChange(workspace: workspace, pid: pid, window: window, before: before, unanswered: done.unanswered, settle: electron ? electronSettleSeconds : settleSeconds)
        }
        if electron, !foreground { verdict = electronVerdict(verdict, occluded: Apps.covered(window)) }

        let verdictShown = explainVerdict(verdict, for: action, method: done.method)

        let windowsAfter = usableWindows(Apps.windows(pid: pid))
        // 新开的窗口(对话框、新文稿)接着读它;挂在原窗口上的表单不算,读原窗口,表单在它的树里。
        let opened = windowsAfter.first { candidate in !windowsBefore.contains { $0.id == candidate.id } && candidate.onScreen && workspace.tree.hasOwnWindow(pid: pid, row: candidate) }
        let next = opened ?? windowsAfter.first { $0.id == window.id } ?? pickWindow(windowsAfter, wanted: nil) ?? window
        var result: [String: Any]
        do {
            result = try await workspace.capture(app: app, window: next, screenshot: params.bool("screenshot", default: true), maxLongEdge: params.int("maxLongEdge") ?? Look.defaultLongEdge)
        } catch let error as ComputerError {
            result = ["app": ["name": app.name, "bundleId": nullable(app.bundleId), "pid": Int(pid)] as [String: Any], "window": next.asJSON, "elements": [] as [Any], "truncated": 0, "afterError": ["code": error.code, "message": error.message]]
        }
        result["effect"] = verdictShown.asJSON
        result["method"] = done.method
        result["delivery"] = done.method == "events" ? Events.delivery as Any : done.method == "foreground" ? "hid" as Any : NSNull() as Any
        return result
    }

    struct Context {
        let pid: pid_t
        let window: WindowRow
        let elements: [AXUIElement]

        func element(_ index: Int) throws -> AXUIElement {
            guard index >= 1, index <= elements.count else { throw ComputerError("stale_element", "最近一次 look 里没有序号 \(index)") }
            return elements[index - 1]
        }
    }

    /// 做完一步:用的是 ax 还是 events;能当场判定的直接给结论(填值、选字读回来比);AX 调用超时没回话时 unanswered 为真。
    struct Done {
        let method: String
        var verdict: ActVerdict? = nil
        var unanswered = false
    }

    // MARK: 挑窗口

    /// 动作作用在哪扇窗口:快照那一扇(还在的话)→ 指定的编号 → 最上层在屏上的那一扇。
    private static func pickTarget(app: AppRow, windows: [WindowRow], snapshot: SnapshotStore<[AXUIElement]>.Entry?, wanted: UInt32?, workspace: Workspace) throws -> WindowRow {
        if let snapshot, let row = windows.first(where: { $0.id == snapshot.windowId }) { return row }
        if snapshot != nil { throw ComputerError("stale_snapshot", "上次 look 的那扇窗口已经关了") }
        return try workspace.window(of: app, wanted: wanted)
    }

    // MARK: 动作

    private static func perform(_ action: ActAction, _ context: Context) async throws -> Done {
        switch action {
        case .click(let target, let button, let count):
            return try click(target, button: button, count: count, context)
        case .setValue(let index, let value):
            return try setValue(try context.element(index), value)
        case .type(let text):
            return try await type(text, context)
        case .key(let combo, _):
            if combo.isCloseWindow, let close = closeButton(context) { return try axPerform(close, "AXPress") }
            focusForKeyboard(context)
            try Events.key(pid: context.pid, combo)
            return Done(method: "events")
        case .scroll(let target, let direction, let amount):
            let point = try pointOf(target, context, mustBeInside: true)
            try Events.scroll(pid: context.pid, window: context.window, at: point, direction: direction, amount: amount)
            return Done(method: "events")
        case .drag(let from, let to):
            let start = try pointOf(from, context, mustBeInside: true)
            let end = try pointOf(to, context, mustBeInside: true)
            focusForKeyboard(context)
            try Events.drag(pid: context.pid, window: context.window, from: start, to: end)
            return Done(method: "events")
        case .secondaryAction(let index, let name):
            let element = try context.element(index)
            let wanted = axActionName(name)
            let available = actionNames(element)
            guard available.contains(wanted) else {
                throw ComputerError("no_such_action", available.isEmpty ? "这个元素没有可做的动作" : "这个元素没有动作 \(wanted);它有:\(available.joined(separator: "、"))")
            }
            return try axPerform(element, wanted)
        case .selectText(let index, let start, let end):
            return try selectText(try context.element(index), start: start, end: end)
        }
    }

    private static func click(_ target: ActTarget, button: MouseButton, count: Int, _ context: Context) throws -> Done {
        if case .element(let index) = target {
            let element = try context.element(index)
            let names = actionNames(element)
            if count == 1, button == .left {
                // 点输入框就是要它拿焦点:直接设 AXFocused;它的 AXPress(如果有)不一定给焦点。
                if isTextInput(element), setFocused(element) {
                    return Done(method: "ax", verdict: ActVerdict(.changed, "焦点已经在这个输入框上"))
                }
                if names.contains("AXPress"), let done = try? axPerform(element, "AXPress") { return done }
                if let row = selectableRow(element), let done = selectRow(row) { return done }
            }
            if count == 1, button == .right, names.contains("AXShowMenu"), let done = try? axPerform(element, "AXShowMenu") { return done }
        }
        let point = try pointOf(target, context, mustBeInside: true)
        focusForKeyboard(context)
        try Events.click(pid: context.pid, window: context.window, at: point, button: button, count: count)
        return Done(method: "events")
    }

    private static func setValue(_ element: AXUIElement, _ value: String) throws -> Done {
        if isSecure(element) { throw ComputerError("secure_field", "这是密码框") }
        var settable: DarwinBoolean = false
        guard AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue else {
            throw ComputerError("not_settable", "这个元素不接受直接填值")
        }
        let current = AXTreeReader.attribute(element, kAXValueAttribute)
        let newValue: CFTypeRef
        if current is NSNumber, let number = Double(value.trimmingCharacters(in: .whitespaces)) {
            newValue = NSNumber(value: number)
        } else {
            newValue = value as CFString
        }
        let status = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, newValue)
        try check(status, what: "填值")
        usleep(80_000)
        let readBack = AXTreeReader.text(AXTreeReader.attribute(element, kAXValueAttribute))
        if let number = newValue as? NSNumber, let back = readBack.flatMap({ Double($0) }) {
            return Done(method: "ax", verdict: abs(back - number.doubleValue) < 0.0001 ? ActVerdict(.changed) : verdictByValue(wanted: value, readBack: readBack))
        }
        return Done(method: "ax", verdict: verdictByValue(wanted: value, readBack: readBack))
    }

    /// 先往焦点元素写 AXSelectedText(就是在光标处插入,和打字一样,不经剪贴板);读回来没变再按字发键盘事件。
    /// 带换行的字直接走键盘事件(换行要按回车,AX 写入不会触发「发送」这类回车动作,两条路结果会不一样)。
    private static func type(_ text: String, _ context: Context) async throws -> Done {
        let focused = focusedElement(pid: context.pid)
        let before = focused.flatMap { AXTreeReader.text(AXTreeReader.attribute($0, kAXValueAttribute)) }
        if let focused, !text.contains(where: \.isNewline), isSettable(focused, kAXSelectedTextAttribute) {
            if AXUIElementSetAttributeValue(focused, kAXSelectedTextAttribute as CFString, text as CFString) == .success {
                for _ in 0..<3 {
                    try await Task.sleep(nanoseconds: 100_000_000)
                    let after = AXTreeReader.text(AXTreeReader.attribute(focused, kAXValueAttribute))
                    if after != before { return Done(method: "ax", verdict: verdictByTyping(typed: text, before: before, after: after)) }
                }
            }
        }
        focusForKeyboard(context)
        let role = focused.flatMap { AXTreeReader.attribute($0, kAXRoleAttribute) as? String }
        try Events.type(pid: context.pid, text, perCharacter: !acceptsTextChunks(focusedRole: role))
        // 焦点元素读不出值(计算器的键盘、自绘控件):不在这里下结论,交给「比一比整扇窗口变没变」。
        guard let focused, before != nil else { return Done(method: "events") }
        try await Task.sleep(nanoseconds: 200_000_000)
        let after = AXTreeReader.text(AXTreeReader.attribute(focused, kAXValueAttribute))
        return Done(method: "events", verdict: verdictByTyping(typed: text, before: before, after: after))
    }

    private static func selectText(_ element: AXUIElement, start: Int, end: Int) throws -> Done {
        guard isSettable(element, kAXSelectedTextRangeAttribute) else { throw ComputerError("not_settable", "这个元素不能选字") }
        var range = CFRange(location: start, length: end - start)
        guard let value = AXValueCreate(.cfRange, &range) else { throw ComputerError("action_failed", "建不出选区") }
        try check(AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, value), what: "选字")
        usleep(60_000)
        guard let raw = AXTreeReader.attribute(element, kAXSelectedTextRangeAttribute), CFGetTypeID(raw) == AXValueGetTypeID() else {
            return Done(method: "ax", verdict: ActVerdict(.unverifiable, "读不回选区"))
        }
        var back = CFRange()
        guard AXValueGetValue(raw as! AXValue, .cfRange, &back) else { return Done(method: "ax", verdict: ActVerdict(.unverifiable, "读不回选区")) }
        let same = back.location == range.location && back.length == range.length
        return Done(method: "ax", verdict: same ? ActVerdict(.changed) : ActVerdict(.unchanged, "选区没落在要的位置(可能超出了文字长度)"))
    }

    // MARK: 小工具

    /// 列表里的一行(IM 的会话列表、联系人):点它就是要选中它。自己或往上三层里有 AXRow、它的 AXSelected 能写时,
    /// 直接设成选中,不按坐标发鼠标事件(后台窗口的第一下点击常被当成「把窗口叫到前面」吞掉)。
    private static func selectableRow(_ element: AXUIElement) -> AXUIElement? {
        var current = element
        for _ in 0..<4 {
            if (AXTreeReader.attribute(current, kAXRoleAttribute) as? String) == "AXRow", isSettable(current, kAXSelectedAttribute) { return current }
            guard let raw = AXTreeReader.attribute(current, kAXParentAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
            current = raw as! AXUIElement
        }
        return nil
    }

    /// 设成选中并读回来;本来就选中、写不进去、读回来不是选中时答 nil,照旧按坐标点。
    private static func selectRow(_ row: AXUIElement) -> Done? {
        if (AXTreeReader.attribute(row, kAXSelectedAttribute) as? Bool) == true { return nil }
        guard AXUIElementSetAttributeValue(row, kAXSelectedAttribute as CFString, kCFBooleanTrue) == .success else { return nil }
        usleep(80_000)
        guard (AXTreeReader.attribute(row, kAXSelectedAttribute) as? Bool) == true else { return nil }
        return Done(method: "ax", verdict: ActVerdict(.changed, rowSelectedNote))
    }

    /// 这扇窗口自己的关闭钮(AXCloseButton);按它等于点窗口左上角的红点,在后台也作用在这扇窗口上。
    private static func closeButton(_ context: Context) -> AXUIElement? {
        guard let window = AXTreeReader().window(pid: context.pid, matching: context.window),
              let raw = AXTreeReader.attribute(window, kAXCloseButtonAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID()
        else { return nil }
        return (raw as! AXUIElement)
    }

    private static func axPerform(_ element: AXUIElement, _ name: String) throws -> Done {
        let status = AXUIElementPerformAction(element, name as CFString)
        switch status {
        case .success: return Done(method: "ax")
        // app 1 秒内没回话:多半是这一下弹出了菜单或对话框,app 正忙着显示它;当作做了,核对时说清。
        case .cannotComplete: return Done(method: "ax", unanswered: true)
        default:
            try check(status, what: name)
            return Done(method: "ax")
        }
    }

    private static func check(_ status: AXError, what: String) throws {
        switch status {
        case .success: return
        case .invalidUIElement: throw ComputerError("stale_element", "这个元素已经不在了(界面变过)")
        case .apiDisabled: throw ComputerError("no_accessibility", "还没有辅助功能权限")
        case .actionUnsupported, .attributeUnsupported: throw ComputerError("not_settable", "这个元素不支持\(what)")
        case .cannotComplete: throw ComputerError("app_busy", "app 1 秒内没有回答(\(what))")
        default: throw ComputerError("action_failed", "\(what)失败(AXError \(status.rawValue))")
        }
    }

    /// 点、滚、拖落在哪一点:元素取它此刻框的中心;坐标要落在这扇窗口里,免得点到窗口外面去。
    static func pointOf(_ target: ActTarget, _ context: Context, mustBeInside: Bool) throws -> CGPoint {
        switch target {
        case .element(let index):
            let element = try context.element(index)
            guard let origin = AXTreeReader.point(AXTreeReader.attribute(element, kAXPositionAttribute)),
                  let size = AXTreeReader.size(AXTreeReader.attribute(element, kAXSizeAttribute)),
                  size.width > 0, size.height > 0
            else { throw ComputerError("no_frame", "这个元素没有位置,只能按坐标操作") }
            let center = centerOf(x: Double(origin.x), y: Double(origin.y), width: Double(size.width), height: Double(size.height))
            return CGPoint(x: center.x, y: center.y)
        case .point(let x, let y):
            let frame = CGRect(x: context.window.x, y: context.window.y, width: context.window.width, height: context.window.height)
            if mustBeInside, !frame.contains(CGPoint(x: x, y: y)) { throw ComputerError("outside_window", "坐标 (\(Int(x)), \(Int(y))) 不在这扇窗口里") }
            return CGPoint(x: x, y: y)
        }
    }

    /// 键盘事件、点击要一扇 key 窗口才有人收;在后台把目标窗口设成 key(不激活 app、不抬窗口)。私有接口不在时什么也不做。
    /// 设完停一下再发事件:那条记录是异步的,事件先到的话,窗口还不是 key,第一下按下会被当成「把窗口叫到前面」吞掉。
    private static func focusForKeyboard(_ context: Context) {
        if Events.focusWindow(pid: context.pid, windowId: context.window.id) { usleep(keyWindowSettleMicros) }
    }

    /// 让 key 窗口那条记录先落地的等待。
    static let keyWindowSettleMicros: useconds_t = 60_000

    /// 动作之后等界面变:隔一会儿读一次树,变了就停;超时还没变就按「没变化」或「无法核对」答。
    private static func waitForChange(workspace: Workspace, pid: pid_t, window: WindowRow, before: (mark: String, count: Int), unanswered: Bool, settle: Double) async -> ActVerdict {
        let deadline = Date().addingTimeInterval(settle)
        var last: (mark: String, count: Int)? = nil
        repeat {
            try? await Task.sleep(nanoseconds: pollInterval)
            guard let now = workspace.fingerprint(pid: pid, window: window) else {
                return ActVerdict(.unverifiable, unanswered ? "app 没在 1 秒内回话,多半弹出了菜单或对话框;请看截图确认" : "动作之后读不到这扇窗口了(可能关掉或换成了别的窗口);请看新的界面确认")
            }
            last = now
            if now.mark != before.mark { return ActVerdict(.changed) }
        } while Date() < deadline
        if unanswered { return ActVerdict(.unverifiable, "app 没在 1 秒内回话,多半弹出了菜单或对话框;请看截图确认") }
        return verdictByTree(before: before.mark, after: last?.mark ?? before.mark, beforeCount: before.count, afterCount: last?.count ?? before.count)
    }

    static func actionNames(_ element: AXUIElement) -> [String] {
        var names: CFArray?
        guard AXUIElementCopyActionNames(element, &names) == .success, let list = names as? [String] else { return [] }
        return list
    }

    private static func isSettable(_ element: AXUIElement, _ attribute: String) -> Bool {
        var settable: DarwinBoolean = false
        return AXUIElementIsAttributeSettable(element, attribute as CFString, &settable) == .success && settable.boolValue
    }

    private static func isTextInput(_ element: AXUIElement) -> Bool {
        let role = AXTreeReader.attribute(element, kAXRoleAttribute) as? String
        return ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(role ?? "")
    }

    private static func setFocused(_ element: AXUIElement) -> Bool {
        guard isSettable(element, kAXFocusedAttribute) else { return false }
        guard AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success else { return false }
        usleep(50_000)
        return (AXTreeReader.attribute(element, kAXFocusedAttribute) as? Bool) == true
    }

    static func focusedElement(pid: pid_t) -> AXUIElement? {
        guard let raw = AXTreeReader.attribute(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        return (raw as! AXUIElement)
    }

    static func isSecure(_ element: AXUIElement) -> Bool {
        isSecureField(role: AXTreeReader.attribute(element, kAXRoleAttribute) as? String, subrole: AXTreeReader.attribute(element, kAXSubroleAttribute) as? String)
    }
}
