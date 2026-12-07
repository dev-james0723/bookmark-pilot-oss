import Foundation
import Security

enum ShareReceiptStorage {
    // Keep the original Keychain item if a replacement fails. An add may race another extension.
    static func saveCredential(_ token: String, update: () -> OSStatus, add: () -> OSStatus, read: () -> String?) -> Bool {
        if read() == token { return true }
        var status = update()
        if status == errSecItemNotFound {
            status = add()
            if status == errSecDuplicateItem { status = update() }
        }
        return status == errSecSuccess && read() == token
    }

    static func finish(_ eventID: String, at file: URL, save: () -> Bool) throws -> Bool {
        guard save() else { return false }
        try acknowledge(eventID, at: file)
        return true
    }

    // Coordinate the read/create and conditional removal across extension instances. Atomic file
    // replacement keeps a process termination from leaving a partially written UUID.
    private static func withOutboxFile<T>(_ url: URL, _ body: (URL) throws -> T) throws -> T {
        var coordinationError: NSError?
        var outcome: Result<T, Error>?
        NSFileCoordinator().coordinate(writingItemAt: url, options: [], error: &coordinationError) { file in
            outcome = Result { try body(file) }
        }
        if let coordinationError { throw coordinationError }
        guard let outcome else { throw CocoaError(.fileWriteUnknown) }
        return try outcome.get()
    }

    static func pendingID(for url: URL) throws -> String {
        return try withOutboxFile(url) { file in
            if FileManager.default.fileExists(atPath: file.path) {
                let value = try String(contentsOf: file, encoding: .utf8)
                guard UUID(uuidString: value) != nil else { throw CocoaError(.fileReadCorruptFile) }
                return value
            }
            let value = UUID().uuidString.lowercased()
            try Data(value.utf8).write(to: file, options: [.atomic, .completeFileProtection])
            return value
        }
    }

    private static func acknowledge(_ eventID: String, at url: URL) throws {
        try withOutboxFile(url) { file in
            guard FileManager.default.fileExists(atPath: file.path),
                  try String(contentsOf: file, encoding: .utf8) == eventID else { return }
            try FileManager.default.removeItem(at: file)
        }
    }

}
