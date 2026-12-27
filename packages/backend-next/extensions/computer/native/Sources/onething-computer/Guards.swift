import Carbon.HIToolbox
import CoreGraphics
import Foundation

/// 动手之前的几道系统层面的护栏。
enum Guards {
    /// Mac 锁屏时不动手:锁屏状态下发的事件要么丢掉,要么落到你看不到的地方。
    static func screenLocked() -> Bool {
        guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
        return (session["CGSSessionScreenIsLocked"] as? Bool) == true || (session["CGSSessionScreenIsLocked"] as? NSNumber)?.boolValue == true
    }

    /// 系统的「安全输入」开着:某个密码框正有焦点,或终端开了「安全键盘输入」。这时一律不替你打字、不按键。
    static func secureInputOn() -> Bool {
        IsSecureEventInputEnabled()
    }
}
