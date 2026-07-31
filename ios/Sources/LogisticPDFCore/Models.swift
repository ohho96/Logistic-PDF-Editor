import Foundation

public enum UserRole: String, Codable, Sendable {
    case dispatcher
    case terminal
    case viewer
}

public enum DocumentStatus: String, Codable, Sendable {
    case draft
    case inTransit = "in_transit"
    case delivered
}

public enum AnnotationType: String, Codable, Sendable {
    case highlight
    case stamp
    case freehand
    case signature
}

public struct PdfRect: Codable, Sendable, Equatable {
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
}

public struct Point: Codable, Sendable, Equatable {
    public let x: Double
    public let y: Double

    public init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }
}

public enum AnnotationPayload: Codable, Sendable, Equatable {
    case highlight(rect: PdfRect, color: String)
    case stamp(rect: PdfRect, label: String, color: String)
    case freehand(points: [Point], strokeWidth: Double, color: String)
    case signature(rect: PdfRect, imageDataUrl: String?, signerName: String)

    private enum CodingKeys: String, CodingKey {
        case kind, rect, color, label, points, strokeWidth, imageDataUrl, signerName
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try container.decode(String.self, forKey: .kind)

        switch kind {
        case "highlight":
            self = .highlight(
                rect: try container.decode(PdfRect.self, forKey: .rect),
                color: try container.decode(String.self, forKey: .color)
            )
        case "stamp":
            self = .stamp(
                rect: try container.decode(PdfRect.self, forKey: .rect),
                label: try container.decode(String.self, forKey: .label),
                color: try container.decode(String.self, forKey: .color)
            )
        case "freehand":
            self = .freehand(
                points: try container.decode([Point].self, forKey: .points),
                strokeWidth: try container.decode(Double.self, forKey: .strokeWidth),
                color: try container.decode(String.self, forKey: .color)
            )
        case "signature":
            self = .signature(
                rect: try container.decode(PdfRect.self, forKey: .rect),
                imageDataUrl: try container.decodeIfPresent(String.self, forKey: .imageDataUrl),
                signerName: try container.decode(String.self, forKey: .signerName)
            )
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: container, debugDescription: "Unknown kind")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)

        switch self {
        case .highlight(let rect, let color):
            try container.encode("highlight", forKey: .kind)
            try container.encode(rect, forKey: .rect)
            try container.encode(color, forKey: .color)
        case .stamp(let rect, let label, let color):
            try container.encode("stamp", forKey: .kind)
            try container.encode(rect, forKey: .rect)
            try container.encode(label, forKey: .label)
            try container.encode(color, forKey: .color)
        case .freehand(let points, let strokeWidth, let color):
            try container.encode("freehand", forKey: .kind)
            try container.encode(points, forKey: .points)
            try container.encode(strokeWidth, forKey: .strokeWidth)
            try container.encode(color, forKey: .color)
        case .signature(let rect, let imageDataUrl, let signerName):
            try container.encode("signature", forKey: .kind)
            try container.encode(rect, forKey: .rect)
            try container.encodeIfPresent(imageDataUrl, forKey: .imageDataUrl)
            try container.encode(signerName, forKey: .signerName)
        }
    }
}

public struct Annotation: Codable, Sendable, Identifiable, Equatable {
    public let id: String
    public let type: AnnotationType
    public let page: Int
    public let authorId: String
    public let createdAt: String
    public let payload: AnnotationPayload

    public init(
        id: String,
        type: AnnotationType,
        page: Int,
        authorId: String,
        createdAt: String,
        payload: AnnotationPayload
    ) {
        self.id = id
        self.type = type
        self.page = page
        self.authorId = authorId
        self.createdAt = createdAt
        self.payload = payload
    }
}

public struct FormFieldValue: Codable, Sendable, Identifiable, Equatable {
    public var id: String { fieldId }
    public let fieldId: String
    public let page: Int
    public let name: String
    public let type: String
    public let value: FormFieldValueType
    public let lockedBy: String?
    public let updatedAt: String

    public init(
        fieldId: String,
        page: Int,
        name: String,
        type: String,
        value: FormFieldValueType,
        lockedBy: String? = nil,
        updatedAt: String
    ) {
        self.fieldId = fieldId
        self.page = page
        self.name = name
        self.type = type
        self.value = value
        self.lockedBy = lockedBy
        self.updatedAt = updatedAt
    }
}

public enum FormFieldValueType: Codable, Sendable, Equatable {
    case string(String)
    case bool(Bool)

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let stringValue = try? container.decode(String.self) {
            self = .string(stringValue)
        } else if let boolValue = try? container.decode(Bool.self) {
            self = .bool(boolValue)
        } else {
            throw DecodingError.typeMismatch(
                FormFieldValueType.self,
                DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "Expected String or Bool")
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value):
            try container.encode(value)
        case .bool(let value):
            try container.encode(value)
        }
    }
}

public struct DocMeta: Codable, Sendable, Equatable {
    public let activeVersionId: String
    public let title: String
    public let status: DocumentStatus

    public init(activeVersionId: String, title: String, status: DocumentStatus) {
        self.activeVersionId = activeVersionId
        self.title = title
        self.status = status
    }
}

public struct DocumentSummary: Codable, Sendable, Identifiable, Equatable {
    public var id: String { documentId }
    public let documentId: String
    public let title: String
    public let status: DocumentStatus
    public let activeVersionId: String
    public let createdAt: String
    public let updatedAt: String
    public let createdBy: String

    public init(
        documentId: String,
        title: String,
        status: DocumentStatus,
        activeVersionId: String,
        createdAt: String,
        updatedAt: String,
        createdBy: String
    ) {
        self.documentId = documentId
        self.title = title
        self.status = status
        self.activeVersionId = activeVersionId
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.createdBy = createdBy
    }
}

public struct DocumentDetail: Codable, Sendable, Equatable {
    public let documentId: String
    public let title: String
    public let status: DocumentStatus
    public let activeVersionId: String
    public let createdAt: String
    public let updatedAt: String
    public let createdBy: String
    public let downloadUrl: String
    public let role: UserRole

    public init(
        documentId: String,
        title: String,
        status: DocumentStatus,
        activeVersionId: String,
        createdAt: String,
        updatedAt: String,
        createdBy: String,
        downloadUrl: String,
        role: UserRole
    ) {
        self.documentId = documentId
        self.title = title
        self.status = status
        self.activeVersionId = activeVersionId
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.createdBy = createdBy
        self.downloadUrl = downloadUrl
        self.role = role
    }
}

public let stampLabels = ["Received", "Damaged", "Hold", "Delivered", "In Transit"]

public struct RolePermissions: Sendable {
    public let canAnnotate: Bool
    public let canFillForms: Bool
    public let canShare: Bool
    public let canUploadVersion: Bool
}

public func permissions(for role: UserRole) -> RolePermissions {
    switch role {
    case .dispatcher:
        return RolePermissions(canAnnotate: true, canFillForms: true, canShare: true, canUploadVersion: true)
    case .terminal:
        return RolePermissions(canAnnotate: true, canFillForms: true, canShare: false, canUploadVersion: false)
    case .viewer:
        return RolePermissions(canAnnotate: false, canFillForms: false, canShare: false, canUploadVersion: false)
    }
}
