import Foundation

/// 一个按键组合:虚拟键码 + 修饰键。键码是 macOS 的 kVK_*(按 ANSI 键盘的位置算,和输入法无关)。
public struct KeyCombo: Equatable {
    public let keyCode: UInt16
    public let command: Bool
    public let shift: Bool
    public let option: Bool
    public let control: Bool
    public let function: Bool

    public init(keyCode: UInt16, command: Bool = false, shift: Bool = false, option: Bool = false, control: Bool = false, function: Bool = false) {
        self.keyCode = keyCode
        self.command = command
        self.shift = shift
        self.option = option
        self.control = control
        self.function = function
    }

    /// 只按了 ⌘W(不带别的修饰键):关这扇窗口。app 不在前台时,菜单里「关闭」这类没有固定目标的命令找不到要作用的窗口
    /// (AppKit 的 key 窗口只在 app 在前台时才有),按键事件掉进了焦点控件里;驱动改按这扇窗口自己的关闭钮。
    public var isCloseWindow: Bool { keyCode == 0x0D && command && !shift && !option && !control && !function }

    /// 回车一类会直接把东西发出去的键(后端判敏感时也认这几个,这里只给门和日志用)。
    public var isSubmit: Bool { keyCode == KeyCodes.returnKey || keyCode == KeyCodes.keypadEnter }
}

public enum KeyCodes {
    public static let returnKey: UInt16 = 0x24
    public static let keypadEnter: UInt16 = 0x4C
    public static let tab: UInt16 = 0x30
    public static let space: UInt16 = 0x31

    /// 名字 → 键码。字母和数字按 ANSI 位置;别名都收进来,模型写哪种都认。
    public static let named: [String: UInt16] = {
        var table: [String: UInt16] = [
            "a": 0x00, "s": 0x01, "d": 0x02, "f": 0x03, "h": 0x04, "g": 0x05, "z": 0x06, "x": 0x07, "c": 0x08, "v": 0x09,
            "b": 0x0B, "q": 0x0C, "w": 0x0D, "e": 0x0E, "r": 0x0F, "y": 0x10, "t": 0x11, "o": 0x1F, "u": 0x20, "i": 0x22,
            "p": 0x23, "l": 0x25, "j": 0x26, "k": 0x28, "n": 0x2D, "m": 0x2E,
            "1": 0x12, "2": 0x13, "3": 0x14, "4": 0x15, "5": 0x17, "6": 0x16, "7": 0x1A, "8": 0x1C, "9": 0x19, "0": 0x1D,
            "=": 0x18, "-": 0x1B, "]": 0x1E, "[": 0x21, "'": 0x27, ";": 0x29, "\\": 0x2A, ",": 0x2B, "/": 0x2C, ".": 0x2F, "`": 0x32,
            "return": returnKey, "enter": returnKey, "kp_enter": keypadEnter,
            "tab": tab, "space": space,
            "delete": 0x33, "backspace": 0x33, "forwarddelete": 0x75, "del": 0x75,
            "escape": 0x35, "esc": 0x35,
            "left": 0x7B, "right": 0x7C, "down": 0x7D, "up": 0x7E,
            "home": 0x73, "end": 0x77, "pageup": 0x74, "pagedown": 0x79,
            "f1": 0x7A, "f2": 0x78, "f3": 0x63, "f4": 0x76, "f5": 0x60, "f6": 0x61, "f7": 0x62, "f8": 0x64,
            "f9": 0x65, "f10": 0x6D, "f11": 0x67, "f12": 0x6F,
        ]
        table["minus"] = 0x1B
        table["equal"] = 0x18
        table["comma"] = 0x2B
        table["period"] = 0x2F
        table["slash"] = 0x2C
        table["semicolon"] = 0x29
        table["quote"] = 0x27
        table["backslash"] = 0x2A
        table["grave"] = 0x32
        table["leftbracket"] = 0x21
        table["rightbracket"] = 0x1E
        table["arrowleft"] = 0x7B
        table["arrowright"] = 0x7C
        table["arrowup"] = 0x7E
        table["arrowdown"] = 0x7D
        table["page_up"] = 0x74
        table["page_down"] = 0x79
        return table
    }()
}

/// 解析 `cmd+shift+s`、`ctrl+a`、`return`、`⌘S` 这类写法。修饰键可以写 cmd/command/⌘、shift/⇧、
/// alt/option/opt/⌥、ctrl/control/⌃、fn;最后一段是要按的那个键。认不出就答 nil,不猜。
public func parseKeyCombo(_ text: String) -> KeyCombo? {
    var cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !cleaned.isEmpty else { return nil }
    // ⌘S 这种连写的符号拆开成 cmd+s。
    for (symbol, name) in [("⌘", "cmd+"), ("⇧", "shift+"), ("⌥", "alt+"), ("⌃", "ctrl+")] {
        cleaned = cleaned.replacingOccurrences(of: symbol, with: name)
    }
    var parts = cleaned.split(separator: "+", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
    // 「cmd++」要的是加号键,不是空的一段;加号在 ANSI 上是 shift+=。
    if cleaned.hasSuffix("++") {
        parts = Array(parts.dropLast(2)) + ["+"]
    }
    guard let last = parts.last, !last.isEmpty else { return nil }
    var command = false, shift = false, option = false, control = false, function = false
    for modifier in parts.dropLast() {
        switch modifier {
        case "cmd", "command", "meta", "super": command = true
        case "shift": shift = true
        case "alt", "option", "opt": option = true
        case "ctrl", "control": control = true
        case "fn": function = true
        default: return nil
        }
    }
    if last == "+" { return KeyCombo(keyCode: 0x18, command: command, shift: true, option: option, control: control, function: function) }
    guard let code = KeyCodes.named[last] else { return nil }
    return KeyCombo(keyCode: code, command: command, shift: shift, option: option, control: control, function: function)
}

/// 按字发键盘事件时一次塞几个 UTF-16 单元:系统对一次事件里的字有上限,太长会丢。
public let typingChunkLength = 16

/// 把要输入的文字切成一段一段:换行单独成一段(按回车键发),其余每段不超过 chunkLength 个 UTF-16 单元,
/// 不把一个字(含表情的代理对)切成两半。chunkLength 为 1 时一个字一段(自绘的键盘、计算器这类只读每次按键的第一个字)。
public enum TypingPiece: Equatable {
    case text(String)
    case newline
}

public func typingPieces(_ text: String, chunkLength: Int = typingChunkLength) -> [TypingPiece] {
    var pieces: [TypingPiece] = []
    var current = ""
    var units = 0
    func flush() {
        if !current.isEmpty { pieces.append(.text(current)) }
        current = ""
        units = 0
    }
    for character in text {
        if character == "\n" || character == "\r\n" || character == "\r" {
            flush()
            pieces.append(.newline)
            continue
        }
        let size = String(character).utf16.count
        if units > 0 && units + size > max(chunkLength, 1) { flush() }
        current.append(character)
        units += size
    }
    flush()
    return pieces
}

/// 焦点在这种角色上时,一次事件塞一整段字它也照收(文字框会把整段插进去);别的(计算器的键盘、画布、自绘控件)
/// 多半按「这一下按的是哪个键」处理,只读第一个字,所以要一个字一次按键。
public func acceptsTextChunks(focusedRole role: String?) -> Bool {
    guard let role else { return false }
    return ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXWebArea"].contains(role)
}

/// 一个字在 ANSI 键盘上是哪个键(要不要按 shift)。一个字一次按键时把键码也填上:
/// 只看键码的 app(计算器把「+」当加号键)才认得;认不出的字(中文、表情)答 nil,只靠事件里的 Unicode 字。
public func characterKeystroke(_ character: Character) -> KeyCombo? {
    let text = String(character)
    if text == " " { return KeyCombo(keyCode: KeyCodes.space) }
    if text == "\t" { return KeyCombo(keyCode: KeyCodes.tab) }
    if let code = KeyCodes.named[text], text.count == 1, text.unicodeScalars.allSatisfy({ $0.isASCII }) { return KeyCombo(keyCode: code) }
    let lower = text.lowercased()
    if lower != text, lower.count == 1, lower.unicodeScalars.allSatisfy({ $0.isASCII }), let code = KeyCodes.named[lower] {
        return KeyCombo(keyCode: code, shift: true)
    }
    let shifted: [String: String] = [
        "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
        "_": "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";", "\"": "'", "<": ",", ">": ".", "?": "/", "~": "`",
    ]
    if let base = shifted[text], let code = KeyCodes.named[base] { return KeyCombo(keyCode: code, shift: true) }
    return nil
}
