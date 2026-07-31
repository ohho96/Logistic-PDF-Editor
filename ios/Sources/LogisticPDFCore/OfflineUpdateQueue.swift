import Foundation

public struct PendingUpdate: Codable, Sendable, Identifiable {
    public let id: String
    public let documentId: String
    public let data: Data
    public let createdAt: Date

    public init(id: String = UUID().uuidString, documentId: String, data: Data, createdAt: Date = Date()) {
        self.id = id
        self.documentId = documentId
        self.data = data
        self.createdAt = createdAt
    }
}

public actor OfflineUpdateQueue {
    private var pending: [PendingUpdate] = []
    private let storageURL: URL

    public init() {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        self.storageURL = dir.appendingPathComponent("pending-yjs-updates.json")
        loadFromDisk()
    }

    public func enqueue(_ update: PendingUpdate) {
        pending.append(update)
        saveToDisk()
    }

    public func dequeueAll(for documentId: String) -> [PendingUpdate] {
        let matching = pending.filter { $0.documentId == documentId }
        pending.removeAll { $0.documentId == documentId }
        saveToDisk()
        return matching
    }

    public func count(for documentId: String) -> Int {
        pending.filter { $0.documentId == documentId }.count
    }

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: storageURL),
              let decoded = try? JSONDecoder().decode([PendingUpdate].self, from: data) else {
            return
        }
        pending = decoded
    }

    private func saveToDisk() {
        guard let data = try? JSONEncoder().encode(pending) else {
            return
        }
        try? data.write(to: storageURL)
    }
}

extension PendingUpdate {
    enum CodingKeys: String, CodingKey {
        case id, documentId, data, createdAt
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        documentId = try container.decode(String.self, forKey: .documentId)
        let base64 = try container.decode(String.self, forKey: .data)
        guard let decoded = Data(base64Encoded: base64) else {
            throw DecodingError.dataCorruptedError(forKey: .data, in: container, debugDescription: "Invalid base64")
        }
        data = decoded
        createdAt = try container.decode(Date.self, forKey: .createdAt)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(documentId, forKey: .documentId)
        try container.encode(data.base64EncodedString(), forKey: .data)
        try container.encode(createdAt, forKey: .createdAt)
    }
}
