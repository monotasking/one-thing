import Foundation

/// 一块矩形(屏幕点,左上为原点)。
public struct ScreenBox: Equatable {
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    public var asJSON: [String: Any] { ["x": x, "y": y, "width": width, "height": height] }
}

/// 一个元素的框是不是整个落在窗口外面(长列表里滚出可见区的那些行)。框的宽或高是 0 的不算(很多容器不报大小,里面照样有东西);
/// 留 2 点余量,贴边的不当成外面。
public func frameIsOutside(x: Double, y: Double, width: Double, height: Double, window: WindowRow) -> Bool {
    guard width > 0, height > 0 else { return false }
    let slack = 2.0
    return x + width <= window.x + slack || y + height <= window.y + slack
        || x >= window.x + window.width - slack || y >= window.y + window.height - slack
}

/// 目标窗口上面压着别的窗口的那几块(夹进目标窗口里)。rows 是排在目标前面(上层)的窗口;只算普通层、在屏上的。
/// 「真屏幕上的 onething 鼠标」据此判断作用点是不是被别的窗口挡着:挡着时画出来就落在别的 app 上了。
public func coversOn(_ target: WindowRow, above rows: [WindowRow]) -> [ScreenBox] {
    rows.compactMap { row -> ScreenBox? in
        guard row.layer == 0, row.onScreen, row.id != target.id else { return nil }
        let left = max(row.x, target.x)
        let top = max(row.y, target.y)
        let right = min(row.x + row.width, target.x + target.width)
        let bottom = min(row.y + row.height, target.y + target.height)
        guard right - left > 0, bottom - top > 0 else { return nil }
        return ScreenBox(x: left, y: top, width: right - left, height: bottom - top)
    }
}

/// 点列表里的一行时改成「把这一行设成选中」之后交给模型的那句话:选中读回来是真的,但有的 app 只在真点击时才切过去。
public let rowSelectedNote = "已经把这一行设成选中(读回来是选中)。有的 app 只认真的点击:看下面的界面,右边要是没切过去,就按坐标点这一行(--x --y),别再按序号点同一行"
