import AppKit
import ApplicationServices
import ComputerCore
import CoreGraphics
import Foundation

/// 要前台的 app(画布、游戏、一些自绘控件只认前台窗口收到的真键鼠):只在后端带 foreground 发来时用,
/// 而后端只在你在 onething 的卡上答应过「这个会话里可以把它切到前台」之后才带。
///
/// 做法:你最近 1 秒碰过键盘或鼠标就不切(答 user_active);否则记下你的前台 app 和真鼠标的位置,把 app 切到前台、
/// 把那扇窗口抬起来,鼠标动作走系统的输入通道(真鼠标会移到那一点),按键照旧按进程投递。每一小步之前看一眼:
/// 真鼠标被挪开了、或你按了键,就当你接手了,立刻停下、什么都不还原,答 user_active。做完把真鼠标放回原处、把你原来的前台 app 切回来。
enum Foreground {
    /// 等 app 真的到前台,最多这么久。
    static let frontWaitSeconds = 1.0

    /// 这一步开始的时间,与 onething 最后一次把真鼠标放在哪儿。
    struct Watch {
        let started: Date
        var lastPoint: CGPoint
    }

    static func perform(_ action: ActAction, _ context: Act.Context) async throws -> Act.Done {
        let idle = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: anyInput)
        if userIsActive(secondsSinceInput: idle) { throw ComputerError("user_active", userActiveNote) }
        let previous = NSWorkspace.shared.frontmostApplication?.processIdentifier
        let cursor = CGEvent(source: nil)?.location ?? .zero
        var watch = Watch(started: Date(), lastPoint: cursor)
        do {
            try await bringToFront(pid: context.pid, window: context.window)
            try check(watch)
            try await run(action, context, &watch)
        } catch let error as ComputerError where error.code == "user_active" {
            throw error
        } catch {
            restore(cursor: cursor, previous: previous, target: context.pid)
            throw error
        }
        try? await Task.sleep(nanoseconds: 120_000_000)
        restore(cursor: cursor, previous: previous, target: context.pid)
        return Act.Done(method: "foreground")
    }

    /// kCGAnyInputEventType:任何一种输入。
    static let anyInput = CGEventType(rawValue: ~0)!

    // MARK: 前台

    private static func bringToFront(pid: pid_t, window: WindowRow) async throws {
        let app = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetAttributeValue(app, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
        if let axWindow = AXTreeReader().window(pid: pid, matching: window) {
            _ = AXUIElementPerformAction(axWindow, kAXRaiseAction as CFString)
            _ = AXUIElementSetAttributeValue(axWindow, kAXMainAttribute as CFString, kCFBooleanTrue)
        }
        _ = NSRunningApplication(processIdentifier: pid)?.activate(options: [])
        let deadline = Date().addingTimeInterval(frontWaitSeconds)
        while !isFrontmost(pid) {
            if Date() >= deadline { throw ComputerError("foreground_failed", "没能把这个 app 切到前台") }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        // 前台换过来之后窗口还要一下才成为 key,太快发事件第一下会被吞掉。
        try await Task.sleep(nanoseconds: 150_000_000)
    }

    private static func isFrontmost(_ pid: pid_t) -> Bool {
        (AXTreeReader.attribute(AXUIElementCreateApplication(pid), kAXFrontmostAttribute) as? Bool) == true
    }

    /// 真鼠标放回原处(不产生事件),你原来的前台 app 切回来。
    private static func restore(cursor: CGPoint, previous: pid_t?, target: pid_t) {
        CGWarpMouseCursorPosition(cursor)
        CGAssociateMouseAndMouseCursorPosition(1)
        guard let previous, previous != target else { return }
        _ = AXUIElementSetAttributeValue(AXUIElementCreateApplication(previous), kAXFrontmostAttribute as CFString, kCFBooleanTrue)
        _ = NSRunningApplication(processIdentifier: previous)?.activate(options: [])
    }

    /// 你接手了没有:真鼠标离 onething 最后放的位置远了,或这一步开始之后你按过键。
    static func check(_ watch: Watch) throws {
        let now = CGEvent(source: nil)?.location ?? watch.lastPoint
        if cursorTakenOver(expectedX: Double(watch.lastPoint.x), expectedY: Double(watch.lastPoint.y), actualX: Double(now.x), actualY: Double(now.y)) {
            throw ComputerError("user_active", userActiveNote)
        }
        let sinceKey = min(
            CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .keyDown),
            CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .flagsChanged)
        )
        if keyboardTakenOver(secondsSinceKey: sinceKey, secondsSinceStart: Date().timeIntervalSince(watch.started)) {
            throw ComputerError("user_active", userActiveNote)
        }
    }

    // MARK: 动作

    private static func run(_ action: ActAction, _ context: Act.Context, _ watch: inout Watch) async throws {
        switch action {
        case .click(let target, let button, let count):
            let point = try Act.pointOf(target, context, mustBeInside: true)
            try move(to: point, &watch)
            let (down, up, cgButton) = mouseTypes(button)
            for clickIndex in 1...max(count, 1) {
                try check(watch)
                try post(down, at: point, button: cgButton, clickState: clickIndex)
                usleep(30_000)
                try post(up, at: point, button: cgButton, clickState: clickIndex)
                if clickIndex < count { usleep(60_000) }
            }
        case .scroll(let target, let direction, let amount):
            let point = try Act.pointOf(target, context, mustBeInside: true)
            try move(to: point, &watch)
            try check(watch)
            let deltas = scrollDeltas(direction, amount: amount, naturalScrolling: Events.naturalScrolling)
            guard let event = CGEvent(scrollWheelEvent2Source: source(), units: .line, wheelCount: 2, wheel1: deltas.vertical, wheel2: deltas.horizontal, wheel3: 0) else {
                throw ComputerError("action_failed", "建不出滚动事件")
            }
            event.location = point
            event.post(tap: .cghidEventTap)
        case .drag(let from, let to):
            let start = try Act.pointOf(from, context, mustBeInside: true)
            let end = try Act.pointOf(to, context, mustBeInside: true)
            try move(to: start, &watch)
            try check(watch)
            try post(.leftMouseDown, at: start, button: .left, clickState: 1)
            usleep(120_000)
            for step in dragPath(fromX: Double(start.x), fromY: Double(start.y), toX: Double(end.x), toY: Double(end.y)) {
                let point = CGPoint(x: step.x, y: step.y)
                do {
                    try check(watch)
                } catch {
                    // 你接手了:先把按下的键松开,不然系统里一直按着左键。
                    try? post(.leftMouseUp, at: watch.lastPoint, button: .left, clickState: 1)
                    throw error
                }
                try post(.leftMouseDragged, at: point, button: .left, clickState: 1)
                watch.lastPoint = point
                usleep(16_000)
            }
            try post(.leftMouseUp, at: end, button: .left, clickState: 1)
            watch.lastPoint = end
        case .type(let text):
            let focused = Act.focusedElement(pid: context.pid)
            let role = focused.flatMap { AXTreeReader.attribute($0, kAXRoleAttribute) as? String }
            let current = watch
            try Events.type(pid: context.pid, text, perCharacter: !acceptsTextChunks(focusedRole: role), between: { try Foreground.check(current) })
        case .key(let combo, _):
            try check(watch)
            try Events.key(pid: context.pid, combo)
        case .setValue, .secondaryAction, .selectText:
            throw ComputerError("not_supported", "这个动作不需要前台")
        }
    }

    private static func source() -> CGEventSource? {
        CGEventSource(stateID: .combinedSessionState)
    }

    private static func mouseTypes(_ button: MouseButton) -> (CGEventType, CGEventType, CGMouseButton) {
        switch button {
        case .left: return (.leftMouseDown, .leftMouseUp, .left)
        case .right: return (.rightMouseDown, .rightMouseUp, .right)
        case .middle: return (.otherMouseDown, .otherMouseUp, .center)
        }
    }

    /// 把真鼠标移到这一点(发一次 mouseMoved,有的视图要先知道鼠标在自己上面才认后面的按下)。
    private static func move(to point: CGPoint, _ watch: inout Watch) throws {
        try check(watch)
        try post(.mouseMoved, at: point, button: .left, clickState: 0)
        watch.lastPoint = point
        usleep(40_000)
    }

    private static func post(_ type: CGEventType, at point: CGPoint, button: CGMouseButton, clickState: Int) throws {
        guard let event = CGEvent(mouseEventSource: source(), mouseType: type, mouseCursorPosition: point, mouseButton: button) else {
            throw ComputerError("action_failed", "建不出鼠标事件")
        }
        if clickState > 0 { event.setIntegerValueField(.mouseEventClickState, value: Int64(clickState)) }
        event.post(tap: .cghidEventTap)
    }
}
