import Foundation

public struct APIClient: Sendable {
    public let baseURL: URL
    public let token: String

    public init(baseURL: URL, token: String) {
        self.baseURL = baseURL
        self.token = token
    }

    public func listDocuments() async throws -> [DocumentSummary] {
        let response: ListResponse<DocumentSummary> = try await request(path: "/documents")
        return response.items
    }

    public func getDocument(id: String) async throws -> DocumentDetail {
        try await request(path: "/documents/\(id)")
    }

    public func createDocument(title: String) async throws -> CreateDocumentResponse {
        var request = buildRequest(path: "/documents", method: "POST")
        let boundary = UUID().uuidString
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var body = Data()
        body.append("--\(boundary)\r\n".data(using: .utf8)!)
        body.append("Content-Disposition: form-data; name=\"title\"\r\n\r\n".data(using: .utf8)!)
        body.append("\(title)\r\n".data(using: .utf8)!)
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)
        request.httpBody = body

        let (data, response) = try await URLSession.shared.data(for: request)
        try validateResponse(response)
        return try JSONDecoder().decode(CreateDocumentResponse.self, from: data)
    }

    public func getWsToken(documentId: String) async throws -> WsTokenResponse {
        try await request(path: "/ws-token?documentId=\(documentId)")
    }

    public func getAuditLog(documentId: String) async throws -> [AuditLogEntry] {
        let response: ListResponse<AuditLogEntry> = try await request(path: "/documents/\(documentId)/audit")
        return response.items
    }

    private func request<T: Decodable>(path: String, method: String = "GET") async throws -> T {
        let request = buildRequest(path: path, method: method)
        let (data, response) = try await URLSession.shared.data(for: request)
        try validateResponse(response)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func buildRequest(path: String, method: String) -> URLRequest {
        let trimmed = path.hasPrefix("/") ? String(path.dropFirst()) : path
        guard let url = URL(string: trimmed, relativeTo: baseURL)?.absoluteURL else {
            return URLRequest(url: baseURL)
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    private func validateResponse(_ response: URLResponse) throws {
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw APIError.requestFailed
        }
    }
}

public struct ListResponse<T: Decodable>: Decodable {
    public let items: [T]
}

public struct CreateDocumentResponse: Decodable, Sendable {
    public let documentId: String
    public let versionId: String
    public let uploadUrl: String
}

public struct WsTokenResponse: Decodable, Sendable {
    public let token: String
    public let expiresAt: String
    public let wsUrl: String
}

public struct AuditLogEntry: Decodable, Sendable, Identifiable {
    public var id: String { auditId }
    public let auditId: String
    public let documentId: String
    public let userId: String
    public let action: String
    public let timestamp: String
}

public enum APIError: Error, Sendable {
    case requestFailed
    case invalidURL
}

public func fetchDevToken(baseURL: URL, userId: String, role: UserRole) async throws -> String {
    let url = baseURL.deletingLastPathComponent().appendingPathComponent("dev/token")
    var components = URLComponents(url: url, resolvingAgainstBaseURL: false)!
    components.queryItems = [
        URLQueryItem(name: "userId", value: userId),
        URLQueryItem(name: "role", value: role.rawValue),
    ]

    guard let requestURL = components.url else {
        throw APIError.invalidURL
    }

    let (data, _) = try await URLSession.shared.data(from: requestURL)
    let response = try JSONDecoder().decode(DevTokenResponse.self, from: data)
    return response.token
}

private struct DevTokenResponse: Decodable {
    let token: String
}
