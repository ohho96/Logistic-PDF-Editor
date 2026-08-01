import Foundation

public enum SyncConnectionState: Sendable, Equatable {
    case disconnected
    case connecting
    case connected
}

public protocol YjsSyncDelegate: AnyObject {
    func syncDidReceiveUpdate(_ data: Data) async
    func syncConnectionStateChanged(_ state: SyncConnectionState) async
}

public actor YjsWebSocketSync {
    private var webSocketTask: URLSessionWebSocketTask?
    private let session: URLSession
    private weak var delegate: YjsSyncDelegate?
    private var receiveTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private let documentId: String
    private let token: String
    private let wsBaseUrl: String

    public init(documentId: String, token: String, wsBaseUrl: String) {
        self.documentId = documentId
        self.token = token
        self.wsBaseUrl = wsBaseUrl
        self.session = URLSession(configuration: .default)
    }

    public func setDelegate(_ delegate: YjsSyncDelegate?) {
        self.delegate = delegate
    }

    public func connect() async {
        await delegate?.syncConnectionStateChanged(.connecting)

        guard let url = buildWebSocketURL() else {
            await delegate?.syncConnectionStateChanged(.disconnected)
            return
        }

        webSocketTask = session.webSocketTask(with: url)
        webSocketTask?.resume()

        receiveTask?.cancel()
        receiveTask = Task { [weak self] in
            await self?.receiveLoop()
        }

        await delegate?.syncConnectionStateChanged(.connected)
    }

    public func disconnect() {
        receiveTask?.cancel()
        reconnectTask?.cancel()
        webSocketTask?.cancel(with: .goingAway, reason: nil)
        webSocketTask = nil
    }

    /// Sends a raw Yjs update payload wrapped in the shared WS sync envelope.
    public func sendUpdate(_ data: Data) async throws {
        guard let task = webSocketTask else {
            throw SyncError.notConnected
        }

        let framed = WsProtocol.encode(type: .syncUpdate, payload: data)
        try await task.send(.data(framed))
    }

    private func buildWebSocketURL() -> URL? {
        var components = URLComponents(string: wsBaseUrl)
        components?.queryItems = [
            URLQueryItem(name: "documentId", value: documentId),
            URLQueryItem(name: "token", value: token),
        ]
        return components?.url
    }

    private func receiveLoop() async {
        while !Task.isCancelled {
            guard let task = webSocketTask else {
                break
            }

            do {
                let message = try await task.receive()

                switch message {
                case .data(let data):
                    guard let decoded = WsProtocol.decode(data) else {
                        continue
                    }
                    if decoded.type == .syncUpdate {
                        await delegate?.syncDidReceiveUpdate(decoded.payload)
                    }
                case .string:
                    break
                @unknown default:
                    break
                }
            } catch {
                await delegate?.syncConnectionStateChanged(.disconnected)
                scheduleReconnect()
                break
            }
        }
    }

    private func scheduleReconnect() {
        reconnectTask?.cancel()
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            await self?.connect()
        }
    }
}

public enum SyncError: Error, Sendable {
    case notConnected
    case invalidURL
}
