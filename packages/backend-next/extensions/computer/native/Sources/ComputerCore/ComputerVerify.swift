import Foundation

/// 动作之后的核对结果:生效 / 没变化 / 无法核对。后端照它在结果里写一行,模型据此决定换方式还是接着做。
public enum ActEffect: String {
    case changed
    case unchanged
    case unverifiable
}

public struct ActVerdict: Equatable {
    public let effect: ActEffect
    /// 给模型看的一句为什么(固定的短句;变量部分只有 app 交出来的值长度这类数字)。
    public let note: String?

    public init(_ effect: ActEffect, _ note: String? = nil) {
        self.effect = effect
        self.note = note
    }

    public var asJSON: [String: Any] {
        var out: [String: Any] = ["kind": effect.rawValue]
        if let note { out["note"] = note }
        return out
    }
}

/// 拖拽在后台窗口上没生效时换上的那句话。多数原生视图(文字视图、列表)只在窗口已经在前台时才认「按下之后拖」,
/// 后台投递的第一下按下被当成「把窗口叫到前面」吞掉。实测时模型自己用 osascript 把 app 切到前台才拖成,绕过了「不换前台」;
/// 这句话告诉它别这么做、改用什么。
public let dragUnchangedNote = "这个 app 在后台多半不接拖拽(它要窗口在前台才认第一下按下)。选字用 select;别自己把 app 切到前台(osascript、open 都不行),要拖别的东西就加 --foreground 再做一次(会先问用户,答应了才切到前台,用户一动键鼠就停)"

/// 带 ⌘ 的快捷键在后台没生效时换上的那句话:菜单命令多数要作用在「当前窗口」上,app 不在前台时找不到它。
public let commandKeyUnchangedNote = "这个快捷键在后台多半没人接(app 不在前台时,菜单里很多命令找不到要作用的窗口)。改按界面上对应的按钮;没有按钮可按时加 --foreground 再按一次(会先问用户)。别自己把 app 切到前台"

/// ⌘W 按了窗口自己的关闭钮、窗口却没关:按键送到了,是 app 自己没让关(有没存的东西、在等别的操作)。
public let closeRefusedNote = "按了这扇窗口的关闭钮,窗口没关:是 app 自己没让关(可能有没存的改动,或在等别的操作)。看一眼界面再决定,别反复按"

/// 动作之后交给模型的核对结果:拖拽、带 ⌘ 的快捷键没变化时换成上面几句。method 是这一步实际走的路(ax / events):
/// ⌘W 走的是关闭钮(ax),没变化说明 app 拦下了,不是「快捷键没人接」。
public func explainVerdict(_ verdict: ActVerdict, for action: ActAction, method: String = "events") -> ActVerdict {
    guard verdict.effect == .unchanged else { return verdict }
    switch action {
    case .drag: return ActVerdict(.unchanged, dragUnchangedNote)
    case .key(let combo, _) where combo.isCloseWindow && method == "ax": return ActVerdict(.unchanged, closeRefusedNote)
    case .key(let combo, _) where combo.command: return ActVerdict(.unchanged, commandKeyUnchangedNote)
    default: return verdict
    }
}

/// 元素少于这么多就当这扇窗口没交出像样的无障碍信息(和后端的 SPARSE_ELEMENTS 一致)。
public let sparseTreeSize = 5

/// 一扇窗口此刻的样子,压成一串字:窗口编号表 + 每个元素的角色、文字、框(取整)。两次一样就是界面没变。
/// 框也算进去,所以滚动、拖拽这类只动位置的变化也看得出来。
public func treeFingerprint(windowIds: [UInt32], elements: [[String: Any]]) -> String {
    var lines = ["windows:" + windowIds.map(String.init).joined(separator: ",")]
    lines.reserveCapacity(elements.count + 1)
    for row in elements {
        let role = row["role"] as? String ?? ""
        let label = row["label"] as? String ?? ""
        var frame = ""
        if let box = row["frame"] as? [String: Any] {
            let parts = ["x", "y", "width", "height"].map { key -> String in
                guard let value = (box[key] as? NSNumber)?.doubleValue else { return "?" }
                return String(Int(value.rounded()))
            }
            frame = parts.joined(separator: ",")
        }
        let depth = (row["depth"] as? NSNumber)?.intValue ?? 0
        let enabled = (row["enabled"] as? Bool) == false ? "!" : ""
        // 选中了哪一行也算界面的样子:IM 里切会话,左边那一行变成选中,右边可能被截断看不到。
        let selected = (row["selected"] as? Bool) == true ? "*" : ""
        lines.append("\(depth)|\(role)|\(label)|\(frame)\(enabled)\(selected)")
    }
    return lines.joined(separator: "\n")
}

/// 按界面前后比:变了是生效;两次都几乎没有元素(Electron 没建树、画布类 app)是无法核对;否则是没变化。
public func verdictByTree(before: String, after: String, beforeCount: Int, afterCount: Int) -> ActVerdict {
    if before != after { return ActVerdict(.changed) }
    if beforeCount < sparseTreeSize && afterCount < sparseTreeSize { return ActVerdict(.unverifiable, "这个 app 交出的无障碍信息太少,看不出界面变没变;请看截图确认") }
    return ActVerdict(.unchanged, "界面看起来没变;如果这一步应该有反应,换个方式(比如按坐标点,或先点一下让它获得焦点);画布、游戏这类只认前台真键鼠的 app,加 --foreground 再做一次(会先问用户)")
}

/// 填值之后读回来比:读回的和要填的一样是生效;读不到是无法核对。
public func verdictByValue(wanted: String, readBack: String?) -> ActVerdict {
    guard let readBack else { return ActVerdict(.unverifiable, "读不回这个元素的值") }
    if readBack == wanted { return ActVerdict(.changed) }
    return ActVerdict(.unchanged, "读回的值和要填的不一样(读回 \(readBack.count) 个字);这个元素可能不接受直接填值,试试先点它再用 type")
}

/// 输入文字之后比焦点元素的值:变了、且新值里有这段字是生效;没变是没变化;读不到是无法核对。
public func verdictByTyping(typed: String, before: String?, after: String?) -> ActVerdict {
    guard let before, let after else { return ActVerdict(.unverifiable, "读不到输入框的值,看截图确认") }
    if after == before { return ActVerdict(.unchanged, "输入框里的字没变;可能焦点不在输入框上,先点一下那个输入框再输入") }
    let firstLine = typed.split(whereSeparator: \.isNewline).first.map { String($0) } ?? typed
    if firstLine.isEmpty || after.contains(firstLine) { return ActVerdict(.changed) }
    return ActVerdict(.changed, "输入框变了,但没在里面找到刚输入的字(可能被输入法或自动补全改了);看一眼再继续")
}

/// 最近几次 look / act 的快照:序号 → 元素。后端在动作里带上快照编号,按它找元素,不靠「最近一次」猜。
/// 只留最近 capacity 个;太旧的找不到就让模型重看。Payload 在小程序里是 AXUIElement 的数组,这里不关心。
public final class SnapshotStore<Payload> {
    public struct Entry {
        public let id: Int
        public let pid: Int32
        public let windowId: UInt32
        public let fingerprint: String
        public let elementCount: Int
        public let takenAt: Date
        public let payload: Payload
    }

    private let capacity: Int
    private let lock = NSLock()
    private var entries: [Entry] = []
    private var nextId = 1

    public init(capacity: Int = 16) {
        self.capacity = max(capacity, 1)
    }

    @discardableResult
    public func add(pid: Int32, windowId: UInt32, fingerprint: String, elementCount: Int, payload: Payload, now: Date = Date()) -> Entry {
        lock.lock()
        defer { lock.unlock() }
        let entry = Entry(id: nextId, pid: pid, windowId: windowId, fingerprint: fingerprint, elementCount: elementCount, takenAt: now, payload: payload)
        nextId += 1
        entries.append(entry)
        if entries.count > capacity { entries.removeFirst(entries.count - capacity) }
        return entry
    }

    public func get(_ id: Int) -> Entry? {
        lock.lock()
        defer { lock.unlock() }
        return entries.first { $0.id == id }
    }

    public var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return entries.count
    }
}
