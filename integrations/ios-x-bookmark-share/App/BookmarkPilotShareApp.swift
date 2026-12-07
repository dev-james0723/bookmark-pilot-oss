import SwiftUI

@main
struct BookmarkPilotShareApp: App {
    var body: some Scene {
        WindowGroup {
            VStack(alignment: .leading, spacing: 18) {
                Text("Bookmark Pilot Share").font(.largeTitle.bold())
                Text("In the X app, tap Share on a Post and choose Bookmark Pilot. This is a user-invoked Share Extension, not an interceptor for X's native Bookmark button.")
                Text("On first use, enter your revocable Bookmark Pilot iPhone Share execution token in the extension. It will be kept in this extension's own device Keychain.")
                Link("Open Bookmark Pilot Settings", destination: URL(string: "http://localhost:3000/settings")!)
                Spacer()
            }
            .padding(24)
        }
    }
}
