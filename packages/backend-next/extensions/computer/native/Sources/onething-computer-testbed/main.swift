import AppKit
import Foundation

// onething-computer-testbed:真机门 gate:computer-native 自带的测试 app。一扇小窗口,上面有按钮、输入框、滑块、
// 一块会记录键鼠的「画板」;每次被操作都往 ONETHING_TESTBED_LOG 指的文件里追加一行 JSON,门照它判对错。
// 它不碰别的 app,也从不主动激活自己;被激活了会记一行 activated(门据此判「动作没有抢前台」)。

final class Recorder {
    private let handle: FileHandle?

    init(path: String?) {
        guard let path else { handle = nil; return }
        FileManager.default.createFile(atPath: path, contents: nil)
        handle = FileHandle(forWritingAtPath: path)
    }

    func log(_ event: String, _ fields: [String: Any] = [:]) {
        var row = fields
        row["event"] = event
        row["at"] = Date().timeIntervalSince1970
        guard let data = try? JSONSerialization.data(withJSONObject: row), let handle else { return }
        handle.write(data + Data("\n".utf8))
    }
}

let recorder = Recorder(path: ProcessInfo.processInfo.environment["ONETHING_TESTBED_LOG"])

/// 记录鼠标、滚轮的那块画板;位置用画板自己的坐标(左上角为原点),门换算后比对。
final class Pad: NSView {
    var onEvent: ((String) -> Void)?
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.controlAccentColor.withAlphaComponent(0.15).setFill()
        bounds.fill()
    }

    private func local(_ event: NSEvent) -> [String: Any] {
        let point = convert(event.locationInWindow, from: nil)
        return ["x": Double(point.x), "y": Double(point.y)]
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        recorder.log("mouse-down", local(event).merging(["clicks": event.clickCount, "button": "left"]) { $1 })
        onEvent?(event.clickCount > 1 ? "双击画板" : "点了画板")
    }

    override func mouseDragged(with event: NSEvent) {
        recorder.log("mouse-dragged", local(event))
    }

    override func mouseUp(with event: NSEvent) {
        recorder.log("mouse-up", local(event))
    }

    override func rightMouseDown(with event: NSEvent) {
        recorder.log("mouse-down", local(event).merging(["clicks": event.clickCount, "button": "right"]) { $1 })
        onEvent?("右键点了画板")
    }

    override func otherMouseDown(with event: NSEvent) {
        recorder.log("mouse-down", local(event).merging(["clicks": event.clickCount, "button": "middle"]) { $1 })
        onEvent?("中键点了画板")
    }

    override func scrollWheel(with event: NSEvent) {
        recorder.log("scroll", ["dy": Double(event.scrollingDeltaY), "dx": Double(event.scrollingDeltaX)])
        onEvent?("在画板上滚了")
    }
}

final class Controller: NSObject, NSApplicationDelegate, NSTextFieldDelegate {
    let window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 520, height: 360), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    let status = NSTextField(labelWithString: "状态:还没动过")
    let field = NSTextField(string: "")
    let slider = NSSlider(value: 5, minValue: 0, maxValue: 10, target: nil, action: nil)
    let pad = Pad(frame: NSRect(x: 20, y: 150, width: 300, height: 180))
    /// 一段很长的列表:门往下滚它,看可见区域是不是真的往下走了(只看滚轮事件的正负号判不了方向)。
    let list = NSScrollView(frame: NSRect(x: 340, y: 150, width: 160, height: 180))
    var presses = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        window.title = "onething 测试台"
        let content = NSView(frame: window.contentRect(forFrameRect: window.frame))
        let button = NSButton(title: "按一下", target: self, action: #selector(pressed))
        button.frame = NSRect(x: 20, y: 20, width: 120, height: 30)
        field.frame = NSRect(x: 160, y: 22, width: 220, height: 24)
        field.placeholderString = "在这里输入"
        field.setAccessibilityLabel("输入框")
        field.delegate = self
        field.target = self
        field.action = #selector(submitted)
        slider.frame = NSRect(x: 20, y: 70, width: 200, height: 24)
        slider.setAccessibilityLabel("音量")
        slider.target = self
        slider.action = #selector(slid)
        status.frame = NSRect(x: 240, y: 70, width: 260, height: 24)
        status.setAccessibilityLabel("状态")
        pad.setAccessibilityElement(true)
        pad.setAccessibilityRole(.group)
        pad.setAccessibilityLabel("画板")
        pad.onEvent = { [weak self] text in self?.show(text) }
        let rows = FlippedView(frame: NSRect(x: 0, y: 0, width: 140, height: 2000))
        for index in 0..<100 {
            let row = NSTextField(labelWithString: "第 \(index + 1) 行")
            row.frame = NSRect(x: 8, y: Double(index) * 20, width: 120, height: 18)
            rows.addSubview(row)
        }
        list.documentView = rows
        list.hasVerticalScroller = true
        list.setAccessibilityLabel("长列表")
        list.contentView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(forName: NSView.boundsDidChangeNotification, object: list.contentView, queue: .main) { [weak self] _ in
            guard let self else { return }
            recorder.log("list-scrolled", ["y": Double(self.list.contentView.bounds.origin.y)])
            self.show("长列表滚到了 \(Int(self.list.contentView.bounds.origin.y))")
        }
        let flipped = FlippedView(frame: content.bounds)
        for view in [button, field, slider, status, pad, list] as [NSView] { flipped.addSubview(view) }
        window.contentView = flipped
        window.initialFirstResponder = field
        window.makeFirstResponder(field)
        // 放在别的窗口后面:门要证明被挡着也点得到、整个过程不把它抬到前面。
        window.orderBack(nil)
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in recorder.log("activated") }
        recorder.log("ready", ["window": window.windowNumber])
    }

    private func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        let mark = NSMenuItem(title: "标记", action: #selector(marked), keyEquivalent: "k")
        mark.target = self
        appMenu.addItem(mark)
        appItem.submenu = appMenu
        NSApp.mainMenu = main
    }

    private func show(_ text: String) {
        status.stringValue = "状态:\(text)"
    }

    @objc func pressed() {
        presses += 1
        recorder.log("button", ["presses": presses])
        show("按了 \(presses) 次")
    }

    @objc func submitted() {
        recorder.log("submit", ["value": field.stringValue])
        show("回车提交了")
    }

    @objc func slid() {
        recorder.log("slider", ["value": slider.doubleValue])
        show("音量 \(Int(slider.doubleValue))")
    }

    @objc func marked() {
        recorder.log("menu-mark")
        show("按了 ⌘K")
    }

    func controlTextDidChange(_ notification: Notification) {
        recorder.log("text", ["value": field.stringValue])
    }
}

final class FlippedView: NSView {
    override var isFlipped: Bool { true }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let controller = Controller()
app.delegate = controller
app.run()
