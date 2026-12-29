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
        ["postToPid": postToPid != nil, "postEventRecord": postRecord != nil, "windowLocation": canStampWindowLocation, "naturalScrolling": naturalScrolling, "delivery": delivery]
    }

    /// 事件源用私有状态:修饰键的按下状态只属于这一串事件,不和你此刻按着的键混在一起。
    private static func source() -> CGEventSource? {
        CGEventSource(stateID: .privateState)
    }

    private static func post(_ event: CGEvent, to pid: pid_t) {
        if let postToPid { postToPid(pid, event) } else { event.postToPid(pid) }
    }

    // MARK: 鼠标

    private typealias SetWindowLocationFn = @convention(c) (CGEvent, CGPoint) -> Void
    private typealias SetIntegerFieldFn = @convention(c) (CGEvent, UInt32, Int64) -> Void

    /// 私有的 CGEventSetWindowLocation:给事件盖上「窗口内的坐标」。经窗口服务器派发的真点击会带这一格,
    /// 按进程投递的事件没有它,AppKit 就找不到该交给哪扇窗口,点击被丢掉。
    private static let setWindowLocation: SetWindowLocationFn? = {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGEventSetWindowLocation") else { return nil }
        return unsafeBitCast(symbol, to: SetWindowLocationFn.self)
    }()

    /// 写事件的整数字段。用 C 函数直接写编号,因为 51、58 这两格没有公开的名字,Swift 的枚举里没有它们。
    private static let setIntegerField: SetIntegerFieldFn? = {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGEventSetIntegerValueField") else { return nil }
        return unsafeBitCast(symbol, to: SetIntegerFieldFn.self)
    }()

    /// 事件记录里的窗口编号(51)与「这是给某扇窗口的事件」标记(58)。真机上第一版只盖了公开的 91、92 两格,
    /// 测试 app 一次点击都没收到;开源的后台点击实现(bridge.surf 的 BackgroundWindowLocalEvent)盖的是这两格。
    private static let windowNumberField: UInt32 = 51
    private static let windowTargetedField: UInt32 = 58

    /// 点一下(count 为 2 是双击)。事件上盖好窗口编号与窗口内坐标,app 按它把点击交给那扇窗口,即使它被别的窗口挡着。
    /// 左键单击之前先在屏幕外 (-1, -1) 点一下:Chromium 要先有一次「用户手势」才认后面的点击(Cua 的做法),对原生 app 没有影响。
    static func click(pid: pid_t, window: WindowRow, at point: CGPoint, button: MouseButton, count: Int) throws {
        let (down, up, cgButton) = mouseTypes(button)
        if button == .left { try primer(pid: pid) }
        for clickIndex in 1...max(count, 1) {
            let pressed = try mouseEvent(pid, down, at: point, button: cgButton, window: window, clickState: clickIndex, pressure: 1)
            let released = try mouseEvent(pid, up, at: point, button: cgButton, window: window, clickState: clickIndex, pressure: 0)
            post(pressed, to: pid)
            usleep(30_000)
            post(released, to: pid)
            if clickIndex < count { usleep(60_000) }
        }
    }

    /// 先移到起点,按下、停一下、沿路走几步、松开。
    /// 起点那一下移动:有的视图要先知道鼠标在自己上面(跟踪区)才认后面的按下;按下之后多停一会儿,
    /// 文字视图这类按住一段时间才进「拖着选」的状态。
    static func drag(pid: pid_t, window: WindowRow, from: CGPoint, to: CGPoint) throws {
        try primer(pid: pid)
        post(try mouseEvent(pid, .mouseMoved, at: from, button: .left, window: window, clickState: 0, pressure: 0), to: pid)
        usleep(30_000)
        post(try mouseEvent(pid, .leftMouseDown, at: from, button: .left, window: window, clickState: 1, pressure: 1), to: pid)
        usleep(120_000)
        for step in dragPath(fromX: Double(from.x), fromY: Double(from.y), toX: Double(to.x), toY: Double(to.y)) {
            post(try mouseEvent(pid, .leftMouseDragged, at: CGPoint(x: step.x, y: step.y), button: .left, window: window, clickState: 1, pressure: 1), to: pid)
            usleep(16_000)
        }
        post(try mouseEvent(pid, .leftMouseUp, at: to, button: .left, window: window, clickState: 1, pressure: 0), to: pid)
    }

    /// 在某一点滚动,按行滚。
    static func scroll(pid: pid_t, window: WindowRow, at point: CGPoint, direction: ScrollDirection, amount: Int) throws {
        let deltas = scrollDeltas(direction, amount: amount, naturalScrolling: naturalScrolling)
        guard let event = CGEvent(scrollWheelEvent2Source: source(), units: .line, wheelCount: 2, wheel1: deltas.vertical, wheel2: deltas.horizontal, wheel3: 0) else {
            throw ComputerError("action_failed", "建不出滚动事件")
        }
        event.location = point
        stamp(event, pid: pid, window: window, at: point)
        post(event, to: pid)
    }

    /// 屏幕外的一次左键按下、松开,不盖窗口编号(不落到任何窗口上)。
    private static func primer(pid: pid_t) throws {
        let off = CGPoint(x: -1, y: -1)
        guard let down = CGEvent(mouseEventSource: source(), mouseType: .leftMouseDown, mouseCursorPosition: off, mouseButton: .left),
              let up = CGEvent(mouseEventSource: source(), mouseType: .leftMouseUp, mouseCursorPosition: off, mouseButton: .left)
        else { throw ComputerError("action_failed", "建不出鼠标事件") }
        post(down, to: pid)
        post(up, to: pid)
        usleep(8_000)
    }

    private static func mouseTypes(_ button: MouseButton) -> (CGEventType, CGEventType, CGMouseButton) {
        switch button {
        case .left: return (.leftMouseDown, .leftMouseUp, .left)
        case .right: return (.rightMouseDown, .rightMouseUp, .right)
        case .middle: return (.otherMouseDown, .otherMouseUp, .center)
        }
    }

    private static func mouseEvent(_ pid: pid_t, _ type: CGEventType, at point: CGPoint, button: CGMouseButton, window: WindowRow, clickState: Int, pressure: Double) throws -> CGEvent {
        guard let event = CGEvent(mouseEventSource: source(), mouseType: type, mouseCursorPosition: point, mouseButton: button) else {
            throw ComputerError("action_failed", "建不出鼠标事件")
        }
        event.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        event.setDoubleValueField(.mouseEventPressure, value: pressure)
        stamp(event, pid: pid, window: window, at: point)
        return event
    }

    /// 盖上「这是给哪扇窗口、窗口里哪一点」的几格:公开的 91、92(鼠标下的窗口)、目标进程,
    /// 加私有的 51(窗口编号)、58,以及窗口内坐标(屏幕点减窗口左上角,都是左上为原点的点)。
    private static func stamp(_ event: CGEvent, pid: pid_t, window: WindowRow, at point: CGPoint) {
        let windowId = Int64(window.id)
        event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: windowId)
        event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: windowId)
        if pid > 0 { event.setIntegerValueField(.eventTargetUnixProcessID, value: Int64(pid)) }
        setIntegerField?(event, windowNumberField, windowId)
        setIntegerField?(event, windowTargetedField, 1)
        setWindowLocation?(event, CGPoint(x: Double(point.x) - window.x, y: Double(point.y) - window.y))
    }

    /// 系统设置里「自然滚动」开没开(com.apple.swipescrolldirection,没写过时系统缺省是开)。每次滚动现读,你改了设置马上跟着变。
    static var naturalScrolling: Bool {
        (UserDefaults.standard.object(forKey: "com.apple.swipescrolldirection") as? NSNumber)?.boolValue ?? true
    }

    /// 窗口内坐标那一格在不在(设置页、门里照实写)。
    static var canStampWindowLocation: Bool { setWindowLocation != nil && setIntegerField != nil }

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

    /// 按字输入:每段字放进一对按键事件的 Unicode 字符串里;换行按回车键。不经输入法,所以中文会直接上屏,不会弹出候选框。
    ///
    /// perCharacter 为假时一次事件塞一段字(文字框整段插进去,快)。为真时一个字一次按键,能对上 ANSI 键位的字还填上
    /// 真键码与 shift:计算器这类自绘键盘只读每次按键的第一个字、有的只看键码,整段塞进去只进得了第一个字(实测「123+456」只剩「1」)。
    /// between 在每一段字之前调一次(前台操作用它看你有没有接手),抛错就停在那里。
    static func type(pid: pid_t, _ text: String, perCharacter: Bool, between: (() throws -> Void)? = nil) throws {
        for piece in typingPieces(text, chunkLength: perCharacter ? 1 : typingChunkLength) {
            try between?()
            switch piece {
            case .newline:
                try key(pid: pid, KeyCombo(keyCode: KeyCodes.returnKey))
            case .text(let chunk):
                let combo = perCharacter ? chunk.first.flatMap(characterKeystroke) : nil
                let units = Array(chunk.utf16)
                guard let down = CGEvent(keyboardEventSource: source(), virtualKey: combo?.keyCode ?? 0, keyDown: true),
                      let up = CGEvent(keyboardEventSource: source(), virtualKey: combo?.keyCode ?? 0, keyDown: false)
                else { throw ComputerError("action_failed", "建不出按键事件") }
                if combo?.shift == true {
                    down.flags = .maskShift
                    up.flags = .maskShift
                }
                units.withUnsafeBufferPointer { buffer in
                    down.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
                    up.keyboardSetUnicodeString(stringLength: buffer.count, unicodeString: buffer.baseAddress)
                }
                post(down, to: pid)
                usleep(perCharacter ? 20_000 : 10_000)
                post(up, to: pid)
            }
            // 一个字一次按键时多停一下:自绘的键盘每按一下要重画一次,连着来太快会丢键。
            usleep(perCharacter ? 35_000 : 15_000)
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
