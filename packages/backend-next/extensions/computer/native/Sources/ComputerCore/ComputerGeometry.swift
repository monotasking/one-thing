import Foundation

/// 截图按长边缩小:长边不超过 maxLongEdge,不放大,宽高至少 1。
public func fitLongEdge(width: Int, height: Int, maxLongEdge: Int) -> (width: Int, height: Int) {
    guard width > 0, height > 0 else { return (max(width, 1), max(height, 1)) }
    let longest = max(width, height)
    guard maxLongEdge > 0, longest > maxLongEdge else { return (width, height) }
    let scale = Double(maxLongEdge) / Double(longest)
    return (max(1, Int((Double(width) * scale).rounded())), max(1, Int((Double(height) * scale).rounded())))
}

/// 一扇窗口的事实(来自 CGWindowList,排在前面的在上层)。
public struct WindowRow {
    public let id: UInt32
    public let title: String
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double
    public let onScreen: Bool
    public let layer: Int

    public init(id: UInt32, title: String, x: Double, y: Double, width: Double, height: Double, onScreen: Bool, layer: Int) {
        self.id = id
        self.title = title
        self.x = x
        self.y = y
        self.width = width
        self.height = height
        self.onScreen = onScreen
        self.layer = layer
    }

    public var asJSON: [String: Any] {
        ["id": Int(id), "title": title, "frame": ["x": x, "y": y, "width": width, "height": height], "onScreen": onScreen]
    }
}

/// 窗口小于这个边长就不算能操作的窗口(工具条、悬浮小块)。
public let minimumWindowEdge = 40.0

/// 只留普通层、够大的窗口,保持原来的前后顺序。
public func usableWindows(_ rows: [WindowRow]) -> [WindowRow] {
    rows.filter { $0.layer == 0 && $0.width >= minimumWindowEdge && $0.height >= minimumWindowEdge }
}

/// 挑要操作的那一扇:指定了 id 就用它;否则最上层的、在屏上的;都不在屏上(最小化、在别的桌面空间)就取最上层的。
public func pickWindow(_ rows: [WindowRow], wanted: UInt32?) -> WindowRow? {
    let usable = usableWindows(rows)
    if let wanted { return usable.first { $0.id == wanted } }
    return usable.first { $0.onScreen } ?? usable.first
}

/// 截图像素与屏幕点的换算:一个像素对应多少点、截图左上角在屏幕上的哪一点。
public func screenshotGeometry(windowX: Double, windowY: Double, windowWidth: Double, imageWidth: Int) -> (pointsPerPixel: Double, originX: Double, originY: Double) {
    let perPixel = imageWidth > 0 && windowWidth > 0 ? windowWidth / Double(imageWidth) : 1
    return (perPixel, windowX, windowY)
}
