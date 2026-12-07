import Foundation
import Security

@main
struct ShareReceiptStorageTest {
    static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("42")
        let id = try ShareReceiptStorage.pendingID(for: file)
        let token = "fixture"
        for (update, add, readback) in [
            (errSecInteractionNotAllowed, errSecSuccess, nil as String?),
            (errSecItemNotFound, errSecMissingEntitlement, nil),
            (errSecSuccess, errSecSuccess, "previous-token")
        ] {
            let finished = try ShareReceiptStorage.finish(id, at: file) {
                ShareReceiptStorage.saveCredential(token, update: { update }, add: { add }, read: { readback })
            }
            precondition(!finished)
            let retained = try ShareReceiptStorage.pendingID(for: file)
            precondition(retained == id)
        }
        var updates = [errSecItemNotFound, errSecSuccess]
        var reads: [String?] = [nil,token]
        let finished = try ShareReceiptStorage.finish(id, at: file) {
            ShareReceiptStorage.saveCredential(token, update: { updates.removeFirst() },
                                               add: { errSecDuplicateItem }, read: { reads.removeFirst() })
        }
        precondition(finished && updates.isEmpty && reads.isEmpty)
        precondition(!FileManager.default.fileExists(atPath: file.path))
        let next = try ShareReceiptStorage.pendingID(for: file)
        precondition(next != id)
        let stale = try ShareReceiptStorage.finish(id, at: file) {
            ShareReceiptStorage.saveCredential(token, update: { fatalError("unexpected write") },
                                               add: { fatalError("unexpected add") }, read: { token })
        }
        let retained = try ShareReceiptStorage.pendingID(for: file)
        precondition(stale && retained == next)
        print("Share receipt storage passed")
    }
}
