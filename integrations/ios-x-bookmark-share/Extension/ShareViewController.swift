import UIKit
import UniformTypeIdentifiers
import Security

private struct ShareReceipt: Decodable { let eventId: String; let status: String }

final class ShareViewController: UIViewController {
    private let status = UILabel()
    private let tokenField = UITextField()
    private let submitButton = UIButton(type: .system)
    private var sharedURL: URL?
    private let service = "org.bookmarkpilot.ios-share-execute-v1"

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let title = UILabel()
        title.text = "Bookmark Pilot"
        title.font = .preferredFont(forTextStyle: .title2)
        title.adjustsFontForContentSizeCategory = true
        status.text = "Reading shared X Post…"
        status.numberOfLines = 0
        tokenField.placeholder = "Owner-issued Share execution token"
        tokenField.isSecureTextEntry = true
        tokenField.autocapitalizationType = .none
        tokenField.autocorrectionType = .no
        tokenField.textContentType = .password
        tokenField.text = storedToken()
        tokenField.borderStyle = .roundedRect
        submitButton.setTitle("Request adoption or integration", for: .normal)
        submitButton.addTarget(self, action: #selector(submit), for: .touchUpInside)
        submitButton.isEnabled = false
        let cancel = UIButton(type: .system)
        cancel.setTitle("Cancel", for: .normal)
        cancel.addTarget(self, action: #selector(cancelShare), for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [title, status, tokenField, submitButton, cancel])
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -20),
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 24)
        ])
        receiveSharedURL()
    }

    private func receiveSharedURL() {
        guard let item = (extensionContext?.inputItems as? [NSExtensionItem])?.first,
              let provider = item.attachments?.first else {
            status.text = "No shared URL received"
            return
        }
        let urlType = UTType.url.identifier
        let type = provider.hasItemConformingToTypeIdentifier(urlType) ? urlType : UTType.plainText.identifier
        guard provider.hasItemConformingToTypeIdentifier(type) else {
            status.text = "Share a Post URL from X"
            return
        }
        provider.loadItem(forTypeIdentifier: type, options: nil) { [weak self] raw, _ in
            let value: URL? = (raw as? URL) ?? (raw as? String).flatMap { Self.findURL(in: $0) }
            DispatchQueue.main.async {
                guard let self else { return }
                self.sharedURL = value
                if let value, Self.postID(value) != nil {
                    self.status.text = "Submit to request adoption, integration or a reusable skill for this Post."
                    self.submitButton.isEnabled = true
                } else {
                    self.status.text = "Only x.com or twitter.com Post links are supported"
                }
            }
        }
    }

    nonisolated static func findURL(in text: String) -> URL? {
        let pattern = #"https://(?:www\.|mobile\.)?(?:x\.com|twitter\.com)/[^\s<>]+"#
        guard let range = text.range(of: pattern, options: .regularExpression) else { return nil }
        return URL(string: String(text[range]))
    }

    static func postID(_ url: URL) -> String? {
        guard url.scheme == "https", let host = url.host?.lowercased(),
              ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"].contains(host) else { return nil }
        let parts = url.pathComponents
        guard let index = parts.firstIndex(of: "status"), index + 1 < parts.count else { return nil }
        let value = parts[index + 1]
        return (1...25).contains(value.count) && value.utf8.allSatisfy { (48...57).contains($0) } ? value : nil
    }

    @objc private func finishShare() { extensionContext?.completeRequest(returningItems: nil) }

    @objc private func cancelShare() { extensionContext?.cancelRequest(withError: NSError(domain: "BookmarkPilot", code: 1)) }

    @objc private func submit() {
        guard let url = sharedURL, let postID = Self.postID(url) else { return }
        let token = (tokenField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
        guard (50...110).contains(token.count), token.unicodeScalars.allSatisfy({ allowed.contains($0) }) else {
            status.text = "Enter an iPhone Share execution token from Bookmark Pilot Settings."
            return
        }
        submitButton.isEnabled = false
        status.text = "Saving execution request…"
        Task { @MainActor in
            do {
                let directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                           appropriateFor: nil, create: true)
                    .appendingPathComponent("ShareOutbox", isDirectory: true)
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                let pendingFile = directory.appendingPathComponent(postID)
                let eventID = try ShareReceiptStorage.pendingID(for: pendingFile)
                var request = URLRequest(url: URL(string: "http://localhost:3000/api/social-feed/actions")!)
                request.httpMethod = "POST"
                request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try JSONSerialization.data(withJSONObject: ["postId": postID, "eventId": eventID])
                let (data, response) = try await URLSession.shared.data(for: request)
                let code = (response as? HTTPURLResponse)?.statusCode
                guard [200, 201].contains(code ?? 0),
                      let receipt = try? JSONDecoder().decode(ShareReceipt.self, from: data),
                      receipt.eventId == eventID, ["accepted", "replayed"].contains(receipt.status) else {
                    switch code {
                    case 401, 403:
                        status.text = "Request retained. Create an iPhone Share execution token in Settings, enter it here and retry."
                    case 409:
                        status.text = "This request ID conflicts with a different Post. Keep the request and contact the owner for reconciliation."
                    default:
                        status.text = "Receipt unavailable. Retry this Post to resume the same request."
                    }
                    submitButton.isEnabled = true
                    return
                }
                guard try ShareReceiptStorage.finish(eventID, at: pendingFile, save: { self.storeToken(token) }) else {
                    status.text = "Request received. The iPhone could not save and verify your token. Unlock the device and retry this Post. Your request ID is retained."
                    submitButton.isEnabled = true
                    return
                }
                status.text = "Execution request received. Adoption and agent assignment are pending. Tap Done."
                submitButton.setTitle("Done", for: .normal)
                submitButton.removeTarget(self, action: #selector(submit), for: .touchUpInside)
                submitButton.addTarget(self, action: #selector(finishShare), for: .touchUpInside)
                submitButton.isEnabled = true
            } catch {
                status.text = "Receipt unavailable. Retry this Post to resume the same request."
                submitButton.isEnabled = true
            }
        }
    }

    private func storedToken() -> String? {
        let query: [String: Any] = [kSecClass as String:kSecClassGenericPassword,
                                     kSecAttrService as String:service,
                                     kSecReturnData as String:true,
                                     kSecMatchLimit as String:kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data:data,encoding:.utf8)
    }

    private func storeToken(_ token: String) -> Bool {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        let attributes: [String: Any] = [
            kSecValueData as String: Data(token.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        return ShareReceiptStorage.saveCredential(token, update: {
            SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        }, add: {
            let item = query.merging(attributes) { _, new in new }
            return SecItemAdd(item as CFDictionary, nil)
        }, read: { self.storedToken() })
    }
}
