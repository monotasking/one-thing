import Foundation

/// 动作作用在哪:最近一次 look 里的元素序号,或屏幕上的一个点(单位是点,左上角为原点,和 AX、CGWindow 同一套)。
public enum ActTarget: Equatable {
    case element(Int)
    case point(x: Double, y: Double)
}

public enum MouseButton: String {
    case left, right, middle
}

public enum ScrollDirection: String {
    case up, down, left, right
}

/// 后端发来的一个动作。形状和后端的 ComputerAction 一一对应(kind 用同样的下划线名)。
public enum ActAction: Equatable {
    case click(target: ActTarget, button: MouseButton, count: Int)
    case setValue(element: Int, value: String)
    case type(text: String)
    case key(combo: KeyCombo, text: String)
    case scroll(target: ActTarget, direction: ScrollDirection, amount: Int)
    case drag(from: ActTarget, to: ActTarget)
    case secondaryAction(element: Int, action: String)
    case selectText(element: Int, start: Int, end: Int)

    /// 这一步碰不碰键盘:要先确认安全输入没开、目标不是密码框。
    public var usesKeyboard: Bool {
        switch self {
        case .type, .key: return true
        default: return false
        }
    }

    /// 动作里引用的元素序号(都要靠最近一次 look 的快照找)。
    public var elementIndexes: [Int] {
        func of(_ target: ActTarget) -> [Int] {
            if case .element(let index) = target { return [index] }
            return []
        }
        switch self {
        case .click(let target, _, _), .scroll(let target, _, _): return of(target)
        case .drag(let from, let to): return of(from) + of(to)
        case .setValue(let element, _), .secondaryAction(let element, _), .selectText(let element, _, _): return [element]
        case .type, .key: return []
        }
    }

    public var kindName: String {
        switch self {
        case .click: return "click"
        case .setValue: return "set_value"
        case .type: return "type"
        case .key: return "key"
        case .scroll: return "scroll"
        case .drag: return "drag"
        case .secondaryAction: return "secondary_action"
        case .selectText: return "select_text"
        }
    }
}

/// 一次滚动最多滚这么多行,防止模型写错一个数把页面滚到底。
public let scrollAmountLimit = 50

/// 解析 act 请求里的 action;缺字段、类型不对答 bad_request,说清少了哪一格。
public func parseAction(_ raw: [String: Any]?) -> Result<ActAction, ComputerError> {
    guard let raw else { return .failure(.badRequest("act 要 action")) }
    guard let kind = raw.string("kind") else { return .failure(.badRequest("action 缺 kind")) }
    func target(_ value: Any?) -> ActTarget? {
        guard let dict = value as? [String: Any] else { return nil }
        if let index = dict.int("element") { return index > 0 ? .element(index) : nil }
        guard let x = (dict["x"] as? NSNumber)?.doubleValue, let y = (dict["y"] as? NSNumber)?.doubleValue, x.isFinite, y.isFinite else { return nil }
        return .point(x: x, y: y)
    }
    func element(_ key: String = "element") -> Int? {
        guard let index = raw.int(key), index > 0 else { return nil }
        return index
    }
    switch kind {
    case "click":
        guard let at = target(raw["target"]) else { return .failure(.badRequest("click 要 target(element 或 x、y)")) }
        let button = MouseButton(rawValue: raw.string("button") ?? "left") ?? .left
        let count = min(max(raw.int("count") ?? 1, 1), 3)
        return .success(.click(target: at, button: button, count: count))
    case "set_value":
        guard let index = element() else { return .failure(.badRequest("set_value 要 element")) }
        guard let value = raw["value"] as? String else { return .failure(.badRequest("set_value 要 value")) }
        return .success(.setValue(element: index, value: value))
    case "type":
        guard let text = raw["text"] as? String, !text.isEmpty else { return .failure(.badRequest("type 要 text")) }
        return .success(.type(text: text))
    case "key":
        guard let keys = raw.string("keys") else { return .failure(.badRequest("key 要 keys")) }
        guard let combo = parseKeyCombo(keys) else { return .failure(ComputerError("unknown_key", "认不出按键「\(keys)」;写法如 cmd+s、shift+tab、return、esc、f5")) }
        return .success(.key(combo: combo, text: keys))
    case "scroll":
        guard let at = target(raw["target"]) else { return .failure(.badRequest("scroll 要 target")) }
        guard let direction = ScrollDirection(rawValue: raw.string("direction") ?? "") else { return .failure(.badRequest("scroll 要 direction:up、down、left 或 right")) }
        let amount = min(max(raw.int("amount") ?? 3, 1), scrollAmountLimit)
        return .success(.scroll(target: at, direction: direction, amount: amount))
    case "drag":
        guard let from = target(raw["from"]), let to = target(raw["to"]) else { return .failure(.badRequest("drag 要 from 与 to")) }
        return .success(.drag(from: from, to: to))
    case "secondary_action":
        guard let index = element() else { return .failure(.badRequest("secondary_action 要 element")) }
        guard let name = raw.string("action") else { return .failure(.badRequest("secondary_action 要 action")) }
        return .success(.secondaryAction(element: index, action: name))
    case "select_text":
        guard let index = element() else { return .failure(.badRequest("select_text 要 element")) }
        guard let start = raw.int("start"), let end = raw.int("end"), start >= 0, end >= start else { return .failure(.badRequest("select_text 要 start 与 end,且 0 ≤ start ≤ end")) }
        return .success(.selectText(element: index, start: start, end: end))
    default:
        return .failure(ComputerError("not_supported", "不认识的动作:\(kind)"))
    }
}

/// AX 的动作名:模型可以写 AXShowMenu,也可以写 showmenu、ShowMenu;都补成 AX 开头、首字母大写。
public func axActionName(_ wanted: String) -> String {
    let trimmed = wanted.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("AX") { return trimmed }
    let known = ["press": "AXPress", "showmenu": "AXShowMenu", "increment": "AXIncrement", "decrement": "AXDecrement", "confirm": "AXConfirm", "cancel": "AXCancel", "raise": "AXRaise", "pick": "AXPick", "showalternateui": "AXShowAlternateUI", "showdefaultui": "AXShowDefaultUI"]
    if let name = known[trimmed.lowercased().replacingOccurrences(of: " ", with: "").replacingOccurrences(of: "_", with: "")] { return name }
    guard let first = trimmed.first else { return trimmed }
    return "AX" + String(first).uppercased() + trimmed.dropFirst()
}

/// 一个框的中心点;按元素做像素动作(双击、滚、拖)时点这里。
public func centerOf(x: Double, y: Double, width: Double, height: Double) -> (x: Double, y: Double) {
    (x + width / 2, y + height / 2)
}

/// 滚一格的方向换成滚轮的两个分量(纵、横)。不开「自然滚动」时正数是往上 / 往左;
/// 开着时系统会把滚轮事件整个反过来(真机门上量出来的:开着自然滚动的 Mac 上,不反号的「往下」把列表往上滚了),
/// 所以这里先反一次,让「往下」永远是露出下面的内容,和这台 Mac 的设置无关。
public func scrollDeltas(_ direction: ScrollDirection, amount: Int, naturalScrolling: Bool = false) -> (vertical: Int32, horizontal: Int32) {
    let step = Int32(min(max(amount, 1), scrollAmountLimit))
    let sign: Int32 = naturalScrolling ? -1 : 1
    switch direction {
    case .up: return (sign * step, 0)
    case .down: return (-sign * step, 0)
    case .left: return (0, sign * step)
    case .right: return (0, -sign * step)
    }
}

/// 拖拽时中间插几个点,让 app 收到一串 dragged 事件(只有起点和终点的拖拽,不少 app 不认)。
public func dragPath(fromX: Double, fromY: Double, toX: Double, toY: Double, steps: Int = 8) -> [(x: Double, y: Double)] {
    let count = max(steps, 1)
    return (1...count).map { step in
        let t = Double(step) / Double(count)
        return (fromX + (toX - fromX) * t, fromY + (toY - fromY) * t)
    }
}
