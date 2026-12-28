import Foundation

/// 协议版本:后端在 hello 里核对,对不上就不用这只小程序(防止旧包配新后端)。
public let computerProtocolVersion = 4

/// 一行请求:`{"id":3,"method":"look","params":{...}}`。
public struct ComputerRequest {
    public let id: Int
    public let method: String
    public let params: [String: Any]

    public init(id: Int, method: String, params: [String: Any]) {
        self.id = id
        self.method = method
        self.params = params
    }
}

/// 交回后端的错误:code 是固定的英文码(后端按它说人话),message 给日志看。
public struct ComputerError: Error {
    public let code: String
    public let message: String

    public init(_ code: String, _ message: String) {
        self.code = code
        self.message = message
    }

    public static func badRequest(_ message: String) -> ComputerError { ComputerError("bad_request", message) }
}

/// 解析失败:id 读得出来就带上,后端好对上号。
public struct RequestFailure: Error {
    public let id: Int?
    public let error: ComputerError
}

/// 解析一行请求;不是合法 JSON、缺 id 或 method 时答 bad_request。
public func parseRequest(_ line: String) -> Result<ComputerRequest, RequestFailure> {
    guard let data = line.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: data),
          let dict = object as? [String: Any]
    else { return .failure(RequestFailure(id: nil, error: .badRequest("请求不是 JSON 对象"))) }
    let id = (dict["id"] as? NSNumber)?.intValue
    guard let id else { return .failure(RequestFailure(id: nil, error: .badRequest("请求缺 id"))) }
    guard let method = dict["method"] as? String, !method.isEmpty else { return .failure(RequestFailure(id: id, error: .badRequest("请求缺 method"))) }
    let params = dict["params"] as? [String: Any] ?? [:]
    return .success(ComputerRequest(id: id, method: method, params: params))
}

/// 成功的回答,一行 JSON,不带换行。
public func encodeResult(id: Int, result: [String: Any]) -> String {
    encodeLine(["id": id, "result": result])
}

/// 失败的回答;id 不知道时写 null。
public func encodeError(id: Int?, error: ComputerError) -> String {
    encodeLine(["id": id.map { $0 as Any } ?? NSNull(), "error": ["code": error.code, "message": error.message]])
}

func encodeLine(_ object: [String: Any]) -> String {
    guard JSONSerialization.isValidJSONObject(object),
          let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]),
          let text = String(data: data, encoding: .utf8)
    else { return "{\"id\":null,\"error\":{\"code\":\"internal\",\"message\":\"回答编码失败\"}}" }
    return text
}

/// 读参数的几个小工具:类型不对一律当缺省,不抛。
public extension Dictionary where Key == String, Value == Any {
    func string(_ key: String) -> String? { (self[key] as? String).flatMap { $0.isEmpty ? nil : $0 } }
    func bool(_ key: String, default value: Bool) -> Bool { (self[key] as? NSNumber)?.boolValue ?? value }
    func int(_ key: String) -> Int? { (self[key] as? NSNumber)?.intValue }
}
