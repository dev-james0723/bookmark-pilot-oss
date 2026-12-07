# Bookmark Pilot iOS Share extension

Share an X or Twitter Post URL, choose Bookmark Pilot, and tap **Request adoption or integration**. Each submission creates an owner-authorized work request. The success receipt confirms the server recorded it. The Mac worker tracks installation, integration, assignment and successful use separately.

In the signed-in owner’s Bookmark Pilot Settings choose **授權 iPhone Share 執行**. Enter the one-time token in the extension. The extension stores it in its own device-only Keychain after a successful receipt. Grants expire after 60 days. The Settings reset control revokes all Mac and Share grants.

Requests are saved to the extension’s protected Application Support directory before sending. If the network or credential fails, share the same Post again and retry to resume the pending request. The gateway replays the existing receipt for the same event ID. Ordinary X bookmarks continue through the existing bookmark sync.

Build from this directory with Xcode using the checked-in project:

```sh
xcodebuild -project BookmarkPilotShare.xcodeproj -scheme BookmarkPilotShare -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

## Physical iPhone install and enrollment

Connect and unlock the owner’s iPhone, trust the Mac and enable Developer Mode. Run `xcrun devicectl list devices` and assign the intended physical iPhone identifier to `BP_IPHONE_UDID`. Set `BP_APPLE_TEAM` to the signing team that owns both bundle identifiers. The production checkout uses the checked-in Xcode scheme. From this directory:

```sh
: "${BP_IPHONE_UDID:?Set this to the available owner iPhone identifier}"
: "${BP_APPLE_TEAM:?Set this to the signing team for both bundle IDs}"
BP_DEVICE_BUILD="$(mktemp -d)"
xcodebuild -project BookmarkPilotShare.xcodeproj -scheme BookmarkPilotShare \
  -configuration Debug -sdk iphoneos -destination "id=$BP_IPHONE_UDID" \
  -derivedDataPath "$BP_DEVICE_BUILD" DEVELOPMENT_TEAM="$BP_APPLE_TEAM" \
  CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates build
xcrun devicectl device install app --device "$BP_IPHONE_UDID" \
  "$BP_DEVICE_BUILD/Build/Products/Debug-iphoneos/BookmarkPilotShare.app"
```

The parent bundle is `org.bookmarkpilot.share` and the embedded extension is `org.bookmarkpilot.share.extension`. Open the host app once. In X, share a Post, open More in the share sheet and enable Bookmark Pilot. In the signed-in owner’s web Settings choose **授權 iPhone Share 執行**, enter that one-time grant directly in the extension and tap **Request adoption or integration**. A verified Keychain save and matching server receipt enable Done. If the Keychain is unavailable, unlock and resubmit the same Post with the retained request ID.

To run the storage regression without modifying device or Mac Keychain entries:

```sh
BP_TEST_DIR="$(mktemp -d)"
xcrun swiftc Extension/ShareReceiptStorage.swift Tests/ShareReceiptStorageTest.swift -o "$BP_TEST_DIR/share-storage-test"
"$BP_TEST_DIR/share-storage-test"
```
