import ApplicationServices
import ComputerCore
import Foundation

// onething-computer:onething 自带的电脑操控驱动。后端从 stdin 一行发一个 JSON 请求,这里从 stdout 一行回一个 JSON 回答;
// stdin 关了(后端退出或空闲收掉)就退出。所有 AX 调用 1 秒超时,一个卡住的 app 拖不住整只程序太久。
AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1.0)

let output = OutputWriter()
let handler = RequestHandler(output: output)

let reader = Thread {
    while let line = readLine(strippingNewline: true) {
        if line.trimmingCharacters(in: .whitespaces).isEmpty { continue }
        handler.accept(line)
    }
    exit(0)
}
reader.start()
// 主线程的事件循环要一直转:NSWorkspace 的运行中 app 列表靠它处理「有 app 启动 / 退出」的通知才更新。
// 挂一只不做事的计时器,保证循环不会因为一时没有事件源就返回。
RunLoop.main.add(Timer(timeInterval: 3600, repeats: true) { _ in }, forMode: .common)
RunLoop.main.run()
