import ApplicationServices
import ComputerCore
import CoreGraphics
import Foundation

/// 按进程投递的键鼠事件:事件直接塞进目标 app 的事件队列,不经过系统的 HID 层,
/// 所以你的真鼠标不动、前台 app 不换、目标窗口不被抬起来。
///
/// 两个私有接口(SkyLight 框架,运行时用 dlsym 找):
/// - SLEventPostToPid:按进程投递;找不到就退回公开的 CGEvent.postToPid(同样不动鼠标,但个别 app 收不到)。
/// - SLPSPostEventRecordTo:给目标进程发一条「这扇窗口成为 key」的记录,让它在后台也把键盘事件交给那扇窗口,
///   但不激活这个 app、不抬窗口。找不到就不发,键盘事件照样投递,只是没有 key 窗口的 app 可能收不到。
enum Events {
    private typealias PostToPidFn = @convention(c) (pid_t, CGEvent) -> Void
    private typealias PostRecordFn = @convention(c) (UnsafeMutablePointer<ProcessSerialNumber>, UnsafeMutablePointer<UInt8>) -> CGError
    private typealias ProcessForPidFn = @convention(c) (pid_t, UnsafeMutablePointer<ProcessSerialNumber>) -> OSStatus

    private static let skyLight: UnsafeMutableRawPointer? = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)

    private static let postToPid: PostToPidFn? = {
        guard let skyLight, let symbol = dlsym(skyLight, "SLEventPostToPid") else { return nil }
        return unsafeBitCast(symbol, to: PostToPidFn.self)
    }()

    private static let postRecord: PostRecordFn? = {
        guard let skyLight, let symbol = dlsym(skyLight, "SLPSPostEventRecordTo") else { return nil }
        return unsafeBitCast(symbol, to: PostRecordFn.self)
    }()

    /// GetProcessForPID 在公开头文件里标了弃用,同样运行时找,免得哪天编不过。
    private static let processForPid: ProcessForPidFn? = {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "GetProcessForPID") else { return nil }
        return unsafeBitCast(symbol, to: ProcessForPidFn.self)
    }()

    /// 后台投递走的是哪条路:skylight(私有接口)或 public(降级到公开接口)。设置页照它写「后台点击:降级」。
    static var delivery: String { postToPid == nil ? "public" : "skylight" }

    /// 能不能在后台让一扇窗口成为 key(键盘事件要它)。
    static var canFocusWindow: Bool { postRecord != nil && processForPid != nil }

    static func availability() -> [String: Any] {
        ["postToPid": postToPid != nil, "postEventRecord": postRecord != nil, "delivery": delivery]
    }

    /// 事件源用私有状态:修饰键的按下状态只属于这一串事件,不和你此刻按着的键混在一起。
    private static func source() -> CGEventSource? {
        CGEventSource(stateID: .privateState)
    }

    private static func post(_ event: CGEvent, to pid: pid_t) {
        if let postToPid { postToPid(pid, event) } else { event.postToPid(pid) }
    }

    // MARK: 鼠标

    /// 点一下(count 为 2 是双击)。windowId 写进事件,app 按它把点击交给那扇窗口,即使它被别的窗口挡着。
    static func click(pid: pid_t, windowId: UInt32, at point: CGPoint, button: MouseButton, count: Int) throws {
        let (down, up, cgButton) = mouseTypes(button)
        for clickIndex in 1...max(count, 1) {
            let pressed = try mouseEvent(down, at: point, button: cgButton, windowId: windowId, clickState: clickIndex)
            let released = try mouseEvent(up, at: point, button: cgButton, windowId: windowId, clickState: clickIndex)
            post(pressed, to: pid)
            usleep(30_000)
            post(released, to: pid)
            if clickIndex < count { usleep(60_000) }
        }
    }

    /// 按下、沿路走几步、松开。
    static func drag(pid: pid_t, windowId: UInt32, from: CGPoint, to: CGPoint) throws {
        post(try mouseEvent(.leftMouseDown, at: from, button: .left, windowId: windowId, clickState: 1), to: pid)
        usleep(60_000)
        for step in dragPath(fromX: Double(from.x), fromY: Double(from.y), toX: Double(to.x), toY: Double(to.y)) {
            post(try mouseEvent(.leftMouseDragged, at: CGPoint(x: step.x, y: step.y), button: .left, windowId: windowId, clickState: 1), to: pid)
            usleep(16_000)
        }
        post(try mouseEvent(.leftMouseUp, at: to, button: .left, windowId: windowId, clickState: 1), to: pid)
    }

    /// 在某一点滚动,按行滚。
    static func scroll(pid: pid_t, windowId: UInt32, at point: CGPoint, direction: ScrollDirection, amount: Int) throws {
        let deltas = scrollDeltas(direction, amount: amount)
        guard let event = CGEvent(scrollWheelEvent2Source: source(), units: .line, wheelCount: 2, wheel1: deltas.vertical, wheel2: deltas.horizontal, wheel3: 0) else {
            throw ComputerError("action_failed", "建不出滚动事件")
        }
        event.location = point
        stamp(event, windowId: windowId)
        post(event, to: pid)
    }

    private static func mouseTypes(_ button: MouseButton) -> (CGEventType, CGEventType, CGMouseButton) {
        switch button {
        case .left: return (.leftMouseDown, .leftMouseUp, .left)
        case .right: return (.rightMouseDown, .rightMouseUp, .right)
        case .middle: return (.otherMouseDown, .otherMouseUp, .center)
        }
    }

    private static func mouseEvent(_ type: CGEventType, at point: CGPoint, button: CGMouseButton, windowId: UInt32, clickState: Int) throws -> CGEvent {
        guard let event = CGEvent(mouseEventSource: source(), mouseType: type, mouseCursorPosition: point, mouseButton: button) else {
            throw ComputerError("action_failed", "建不出鼠标事件")
        }
        event.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        stamp(event, windowId: windowId)
        return event
    }

    private static func stamp(_ event: CGEvent, windowId: UInt32) {
        event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(windowId))
        event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(windowId))
    }

    // MARK: 键盘

    /// 按一个组合键:修饰键与主键的按下、松开都带上同样的修饰位。
    static func key(pid: pid_t, _ combo: KeyCombo) throws {
        var flags: CGEventFlags = []
        if combo.command { flags.insert(.maskCommand) }
        if combo.shift { flags.insert(.maskShift) }
        if combo.option { flags.insert(.maskAlternate) }
        if combo.control { flags.insert(.maskControl) }
        if combo.function { flags.insert(.maskSecondaryFn) }
        guard let down = CGEvent(keyboardEventSource: source(), virtualKey: combo.keyCode, keyDown: true),
              let up = CGEvent(keyboardEventSource: source(), virtualKey: combo.keyCode, keyDown: false)
        else { throw ComputerError("action_failed", "建不出按键事件") }
        down.flags = flags
        up.flags = flags
        post(down, to: pid)
        usleep(20_000)
        post(up, to: pid)
    }

    /// 按字输入:每段字放进一对按键事件的 Unicode 字符串里(键码填 0,app 读的是字符串);换行按回车键。
    /// 不经输入法,所以中文会直接上屏,不会弹出候选框。
    static func type(pid: pid_t, _ text: String) throws {
        for piece in typingPieces(text) {
            switch piece {
            case .newline:
                try key(pid: pid, KeyCombo(keyCode: KeyCodes.returnKey))
            case .text(let chunk):
                let units = Array(chunk.utf16)
                guard let down = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: true),
                      let up = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: false)
                else { throw ComputerError("action_failed", "建不出按键事件") }
                units.withUnsafeBufferPointer { buffer in
                    down.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
                    up.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
                }
                post(down, to: pid)
                usleep(10_000)
                post(up, to: pid)
            }
            usleep(15_000)
        }
    }

    /// 让目标进程把这扇窗口当作 key 窗口(键盘事件会交给它),不激活 app、不抬窗口、不换你的前台 app。
    /// 发两条记录(按下、松开各一条),和开源窗口管理器 yabai 的做法一样。答发出去没有。
    @discardableResult
    static func focusWindow(pid: pid_t, windowId: UInt32) -> Bool {
        guard let postRecord, let processForPid else { return false }
        var psn = ProcessSerialNumber()
        guard processForPid(pid, &psn) == 0 else { return false }
        var window = windowId
        var ok = true
        for phase: UInt8 in [0x01, 0x02] {
            var bytes = [UInt8](repeating: 0, count: 0xF8)
            bytes[0x04] = 0xF8
            bytes[0x08] = phase
            bytes[0x3A] = 0x10
            for offset in 0x20..<0x30 { bytes[offset] = 0xFF }
            withUnsafeBytes(of: &window) { raw in
                for (offset, byte) in raw.enumerated() { bytes[0x3C + offset] = byte }
            }
            let result = bytes.withUnsafeMutableBufferPointer { buffer -> CGError in
                guard let base = buffer.baseAddress else { return .failure }
                return postRecord(&psn, base)
            }
            if result != .success { ok = false }
        }
        return ok
    }
}
