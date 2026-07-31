import XCTest
@testable import LogisticPDFCore

final class ModelsTests: XCTestCase {
    func testRolePermissions() {
        let dispatcher = permissions(for: .dispatcher)
        XCTAssertTrue(dispatcher.canAnnotate)
        XCTAssertTrue(dispatcher.canUploadVersion)

        let viewer = permissions(for: .viewer)
        XCTAssertFalse(viewer.canAnnotate)
        XCTAssertFalse(viewer.canFillForms)
    }

    func testAnnotationEncoding() throws {
        let annotation = Annotation(
            id: "a1",
            type: .stamp,
            page: 1,
            authorId: "user-1",
            createdAt: "2026-01-01T00:00:00Z",
            payload: .stamp(
                rect: PdfRect(x: 10, y: 20, width: 100, height: 40),
                label: "Received",
                color: "#dc2626"
            )
        )

        let data = try JSONEncoder().encode(annotation)
        let decoded = try JSONDecoder().decode(Annotation.self, from: data)
        XCTAssertEqual(decoded.id, "a1")
        XCTAssertEqual(decoded.type, .stamp)
    }

    func testOfflineQueue() async {
        let queue = OfflineUpdateQueue()
        let update = PendingUpdate(documentId: "doc-1", data: Data([1, 2, 3]))

        await queue.enqueue(update)
        let count = await queue.count(for: "doc-1")
        XCTAssertEqual(count, 1)

        let dequeued = await queue.dequeueAll(for: "doc-1")
        XCTAssertEqual(dequeued.count, 1)
    }
}
