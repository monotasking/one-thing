import ApplicationServices
import ComputerCore
import Foundation

/// 读一扇窗口的无障碍树(AX)。先序遍历,限深度与元素个数;每个元素一次批量取属性,少走几趟跨进程调用。
/// Electron 与 Chromium 平时不建树,设 AXManualAccessibility 让它建出来(Electron 每次读都设,见 wake)。
final class AXTreeReader {
    static let elementLimit = 400
    static let depthLimit = 40

    private static let attributes = ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXHelp", "AXIdentifier", "AXValue", "AXPosition", "AXSize", "AXChildren", "AXEnabled", "AXSelected"]

    private let lock = NSLock()
    private var awakened = Set<pid_t>()

    struct Tree {
        let elements: [[String: Any]]
        /// 和 elements 一一对应(第 n 个元素的序号是 n + 1);动作按序号从这里取元素。
        let refs: [AXUIElement]
        let truncated: Int
        /// 整个落在窗口外面、没读进来的元素(长列表滚出可见区的行,连同它们里面的东西);不占 elementLimit。
        let offscreen: Int
    }

    func read(pid: pid_t, window row: WindowRow) throws -> Tree {
        let app = AXUIElementCreateApplication(pid)
        let firstTime = wake(app, pid: pid)
        guard let window = axWindow(app: app, matching: row) else { throw ComputerError("no_ax_window", "无障碍接口里找不到这扇窗口") }
        var tree = walk(window, inside: row)
        if firstTime && tree.elements.count < 5 {
            // 刚叫醒的 Electron 要一会儿才把树建出来。
            Thread.sleep(forTimeInterval: 0.4)
            tree = walk(window, inside: row)
        }
        return tree
    }

    /// 这扇窗口在无障碍接口里的那个元素;动作要它(让窗口成为 key、读焦点)。
    func window(pid: pid_t, matching row: WindowRow) -> AXUIElement? {
        axWindow(app: AXUIElementCreateApplication(pid), matching: row)
    }

    /// 别的 app 只设一次(它们不认这个属性,报错也无妨);Electron 每次读都再设一次:它在后台、被挡住一阵子之后会把树收掉,
    /// 再说一次「要建树」它才接着更新。答这次是不是第一次碰这个进程。
    private func wake(_ app: AXUIElement, pid: pid_t) -> Bool {
        lock.lock()
        let first = awakened.insert(pid).inserted
        lock.unlock()
        if first || Apps.isElectron(pid: pid) {
            _ = AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        }
        return first
    }

    /// 先序遍历。整个落在窗口外面的元素连同子树跳过:IM 的会话列表、聊天记录这类长列表会交出几百行看不见的,
    /// 先序遍历时它们把 elementLimit 用光,排在后面的(右边的聊天区、输入框)就读不到了;看不见的行也点不着。
    private func walk(_ root: AXUIElement, inside row: WindowRow) -> Tree {
        var elements: [[String: Any]] = []
        var refs: [AXUIElement] = []
        var truncated = 0
        var offscreen = 0
        var stack: [(element: AXUIElement, depth: Int)] = [(root, 0)]
        while let next = stack.popLast() {
            let element = next.element
            let depth = next.depth
            if elements.count >= Self.elementLimit {
                truncated += 1
                continue
            }
            let values = Self.values(of: element)
            if depth > 0, let origin = Self.point(values["AXPosition"]), let size = Self.size(values["AXSize"]),
               frameIsOutside(x: Double(origin.x), y: Double(origin.y), width: Double(size.width), height: Double(size.height), window: row) {
                offscreen += 1
                continue
            }
            elements.append(Self.describe(values, index: elements.count + 1, depth: depth))
            refs.append(element)
            guard depth < Self.depthLimit, let children = values["AXChildren"] as? [AXUIElement] else { continue }
            for child in children.reversed() { stack.append((child, depth + 1)) }
        }
        return Tree(elements: elements, refs: refs, truncated: truncated, offscreen: offscreen)
    }

    private static func describe(_ values: [String: AnyObject], index: Int, depth: Int) -> [String: Any] {
        let role = values["AXRole"] as? String
        let subrole = values["AXSubrole"] as? String
        let secure = isSecureField(role: role, subrole: subrole)
        let label = elementLabel(
            title: values["AXTitle"] as? String,
            description: values["AXDescription"] as? String,
            help: values["AXHelp"] as? String,
            identifier: values["AXIdentifier"] as? String,
            value: text(values["AXValue"]),
            secure: secure
        )
        var row: [String: Any] = ["index": index, "role": role ?? "", "label": label, "secure": secure, "depth": depth]
        if let subrole { row["subrole"] = subrole }
        if let enabled = values["AXEnabled"] as? Bool, !enabled { row["enabled"] = false }
        if let selected = values["AXSelected"] as? Bool, selected { row["selected"] = true }
        if let origin = point(values["AXPosition"]), let size = size(values["AXSize"]) {
            row["frame"] = ["x": Double(origin.x), "y": Double(origin.y), "width": Double(size.width), "height": Double(size.height)]
        }
        return row
    }

    /// 一次取一组属性;取不到的那一格在数组里是一个 AXError 类型的 AXValue,跳过。
    static func values(of element: AXUIElement) -> [String: AnyObject] {
        var raw: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(element, attributes as CFArray, [], &raw) == .success, let array = raw as? [AnyObject] else { return [:] }
        var out: [String: AnyObject] = [:]
        for (offset, name) in attributes.enumerated() where offset < array.count {
            let value = array[offset]
            if CFGetTypeID(value) == AXValueGetTypeID(), AXValueGetType(value as! AXValue) == .axError { continue }
            out[name] = value
        }
        return out
    }

    static func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
        return value
    }

    static func text(_ value: AnyObject?) -> String? {
        if let string = value as? String { return string }
        if let number = value as? NSNumber { return number.stringValue }
        if let attributed = value as? NSAttributedString { return attributed.string }
        return nil
    }

    static func point(_ value: AnyObject?) -> CGPoint? {
        guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        var point = CGPoint.zero
        return AXValueGetValue(value as! AXValue, .cgPoint, &point) ? point : nil
    }

    static func size(_ value: AnyObject?) -> CGSize? {
        guard let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        var size = CGSize.zero
        return AXValueGetValue(value as! AXValue, .cgSize, &size) ? size : nil
    }

    private typealias GetWindowFn = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError

    /// 私有的 _AXUIElementGetWindow 把 AX 窗口对到 CGWindowID;找不到它就按位置大小对,再不行取第一扇。
    private static let getWindow: GetWindowFn? = {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow") else { return nil }
        return unsafeBitCast(symbol, to: GetWindowFn.self)
    }()

    /// 这扇 CG 窗口在无障碍接口里是不是一扇自己的窗口。挂在窗口上的表单(「要存储吗?」)在 CG 里是一扇单独的窗口,
    /// 在 AX 里却是父窗口下面的一个 AXSheet;动作之后要读的是父窗口,表单在它的树里。对不上号的私有接口不在时答 true(照旧)。
    func hasOwnWindow(pid: pid_t, row: WindowRow) -> Bool {
        guard let getWindow = Self.getWindow else { return true }
        guard let windows = Self.attribute(AXUIElementCreateApplication(pid), "AXWindows") as? [AXUIElement] else { return false }
        return windows.contains { window in
            var id: CGWindowID = 0
            return getWindow(window, &id) == .success && id == row.id
        }
    }

    private func axWindow(app: AXUIElement, matching row: WindowRow) -> AXUIElement? {
        guard let windows = Self.attribute(app, "AXWindows") as? [AXUIElement], !windows.isEmpty else { return nil }
        if let getWindow = Self.getWindow {
            for window in windows {
                var id: CGWindowID = 0
                if getWindow(window, &id) == .success, id == row.id { return window }
            }
        }
        for window in windows {
            guard let origin = Self.point(Self.attribute(window, "AXPosition")), let size = Self.size(Self.attribute(window, "AXSize")) else { continue }
            if abs(Double(origin.x) - row.x) < 2, abs(Double(origin.y) - row.y) < 2, abs(Double(size.width) - row.width) < 2, abs(Double(size.height) - row.height) < 2 { return window }
        }
        return windows.first
    }
}
