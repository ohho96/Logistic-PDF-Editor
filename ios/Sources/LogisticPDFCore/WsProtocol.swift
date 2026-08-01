import Foundation

/// WebSocket binary message envelope shared with the web/server clients.
public enum WsMessageType: UInt8, Sendable {
    case syncUpdate = 0
    case awareness = 1
}

public struct DecodedWsMessage: Sendable {
    public let type: WsMessageType
    public let payload: Data
}

public enum WsProtocol {
    public static func encode(type: WsMessageType, payload: Data) -> Data {
        var encoded = Data([type.rawValue])
        encoded.append(payload)
        return encoded
    }

    public static func decode(_ data: Data) -> DecodedWsMessage? {
        guard let first = data.first,
              let type = WsMessageType(rawValue: first) else {
            return nil
        }
        return DecodedWsMessage(type: type, payload: data.dropFirst())
    }
}
