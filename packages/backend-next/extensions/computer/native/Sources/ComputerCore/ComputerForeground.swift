import Foundation

// 第四期后半:放大看一块、要前台的 app、Electron。都是不碰系统接口的纯逻辑,CI 上跑单测。

/// 放大看的那一块至少这么大(点),再小截出来只是几个糊掉的像素。
public let minimumZoomEdge = 8.0

/// 要放大的那一块(屏幕点)夹进这扇窗口里,换成窗口内的坐标(左上为原点)。一点都不在窗口里、或夹完太小时答 nil。
public func zoomRegion(window: WindowRow, x: Double, y: Double, width: Double, height: Double) -> (x: Double, y: Double, width: Double, height: Double)? {
    guard x.isFinite, y.isFinite, width.isFinite, height.isFinite, width > 0, height > 0 else { return nil }
    let left = max(x, window.x)
    let top = max(y, window.y)
    let right = min(x + width, window.x + window.width)
    let bottom = min(y + height, window.y + window.height)
    guard right - left >= minimumZoomEdge, bottom - top >= minimumZoomEdge else { return nil }
    return (left - window.x, top - window.y, right - left, bottom - top)
}

/// 要前台的 app:你最近这么多秒里碰过键盘或鼠标,就不切前台(免得抢走你正在用的窗口)。
public let foregroundIdleSeconds = 1.0

/// 你此刻是不是在用键鼠:最近一次真输入离现在不到 foregroundIdleSeconds 秒。
public func userIsActive(secondsSinceInput: Double, idleSeconds: Double = foregroundIdleSeconds) -> Bool {
    secondsSinceInput.isFinite && secondsSinceInput >= 0 && secondsSinceInput < idleSeconds
}

/// 真鼠标离 onething 最后放下它的位置超过这么多点,就当你接手了。
public let cursorTakeoverTolerance = 3.0

/// 前台操作途中,真鼠标被你挪开了没有。
public func cursorTakenOver(expectedX: Double, expectedY: Double, actualX: Double, actualY: Double, tolerance: Double = cursorTakeoverTolerance) -> Bool {
    hypot(actualX - expectedX, actualY - expectedY) > tolerance
}

/// 前台操作途中你按了键:最近一次真按键比这次操作开始得晚(两个数都是「离现在多少秒」)。
public func keyboardTakenOver(secondsSinceKey: Double, secondsSinceStart: Double) -> Bool {
    secondsSinceKey.isFinite && secondsSinceKey >= 0 && secondsSinceKey < secondsSinceStart
}

/// 哪些动作有前台的做法:合成键鼠的那几种。填值、选字、次要动作走无障碍接口,不需要前台,带了 foreground 也照旧在后台做。
public func usesForeground(_ action: ActAction) -> Bool {
    switch action {
    case .click, .scroll, .drag, .type, .key: return true
    case .setValue, .secondaryAction, .selectText: return false
    }
}

/// 前台操作被你打断时交回的那句话。
public let userActiveNote = "你在用键盘或鼠标,onething 没有切前台;等你停下再来"

/// 一只 .app 是不是 Electron 做的:Contents/Frameworks 里有 Electron Framework.framework。
public func looksLikeElectron(frameworkNames: [String]) -> Bool {
    frameworkNames.contains { $0.lowercased() == "electron framework.framework" }
}

/// Electron 的窗口被别的窗口整个挡住时,Chromium 会暂停刷新这扇窗口的界面(无障碍树与画面都停在挡住之前),
/// 这时「界面没变」不说明动作没生效。看不出来就照实说看不出来,不让模型去重复同一步。
public let electronOccludedNote = "这是 Electron 做的 app:窗口被别的窗口挡住时,它可能暂停刷新界面,所以看不出这一步有没有生效;别重复同一步,隔一会儿再 look 一次(computer wait),或请用户把它露出来"

/// Electron 的 app 动作后等界面变,多等这么久(秒)。
public let electronSettleSeconds = 2.5

/// Electron 的 app 动作后「界面没变」改成「看不出」,说清为什么;别的结论照旧。
public func electronVerdict(_ verdict: ActVerdict, occluded: Bool) -> ActVerdict {
    guard occluded, verdict.effect == .unchanged else { return verdict }
    return ActVerdict(.unverifiable, electronOccludedNote)
}

/// 一扇窗口是不是被别的窗口整个盖住:CGWindowList 从上到下的顺序里,排在它前面的普通层窗口合起来是否盖住了它的四个角与中心。
/// 只是近似(不算透明、圆角),够判断「要不要提醒 Electron 可能停刷」。rows 是全部 app 的窗口,前面的在上层。
public func windowIsCovered(_ target: WindowRow, above rows: [WindowRow]) -> Bool {
    let points = [
        (target.x + 2, target.y + 2), (target.x + target.width - 2, target.y + 2),
        (target.x + 2, target.y + target.height - 2), (target.x + target.width - 2, target.y + target.height - 2),
        (target.x + target.width / 2, target.y + target.height / 2),
    ]
    let covers = rows.filter { $0.layer == 0 && $0.onScreen && $0.id != target.id }
    return points.allSatisfy { point in
        covers.contains { row in point.0 >= row.x && point.0 <= row.x + row.width && point.1 >= row.y && point.1 <= row.y + row.height }
    }
}
