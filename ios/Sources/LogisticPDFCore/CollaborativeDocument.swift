import Foundation
import YSwift

/// Yjs-compatible collaborative document for annotations.
///
/// Annotation values are stored as JSON strings in `Y.Map("annotations")` so
/// Yrs/YSwift and the web Yjs client share the same representation.
public final class CollaborativeDocument: @unchecked Sendable {
    public static let annotationsKey = "annotations"
    public static let formFieldsKey = "formFields"
    public static let docMetaKey = "docMeta"

    private let document = YDocument()
    private let annotationsMap: YMap<Annotation>
    private var stateVector: [UInt8] = []
    private var mapSubscription: YSubscription?
    private let lock = NSLock()

    public var onAnnotationsChanged: (([Annotation]) -> Void)?

    public init() {
        annotationsMap = document.getOrCreateMap(named: Self.annotationsKey)
        let _: YMap<String> = document.getOrCreateMap(named: Self.formFieldsKey)
        let _: YMap<String> = document.getOrCreateMap(named: Self.docMetaKey)

        mapSubscription = annotationsMap.observe { [weak self] _ in
            guard let self else { return }
            let annotations = self.allAnnotations()
            DispatchQueue.main.async {
                self.onAnnotationsChanged?(annotations)
            }
        }
    }

    deinit {
        mapSubscription = nil
    }

    public func allAnnotations() -> [Annotation] {
        lock.lock()
        defer { lock.unlock() }
        return Array(annotationsMap.toMap().values)
    }

    /// Inserts an annotation and returns a sync-update payload (without WS envelope).
    @discardableResult
    public func upsertAnnotation(_ annotation: Annotation) -> Data {
        lock.lock()
        defer { lock.unlock() }

        let updateBytes: [UInt8] = document.transactSync { txn in
            self.annotationsMap.updateValue(annotation, forKey: annotation.id, transaction: txn)
            let diff = self.document.diff(txn: txn, from: self.stateVector)
            self.stateVector = txn.transactionStateVector()
            return diff
        }

        return Data(updateBytes)
    }

    /// Applies a remote Yjs update payload (without WS envelope).
    public func applyRemoteUpdate(_ data: Data) {
        lock.lock()
        defer { lock.unlock() }

        document.transactSync { txn in
            do {
                try txn.transactionApplyUpdate(update: [UInt8](data))
                self.stateVector = txn.transactionStateVector()
            } catch {
                // Invalid remote updates are ignored to keep the session alive.
            }
        }
    }
}
