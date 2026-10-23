# 0006: SSH via libssh2 + mbedTLS for the camera link

## Status
Accepted

## Context
Wi-Fi import is the primary path (supersedes the "USB first" emphasis of ADR 0004; USB stays as fallback). With Access Authentication on, the a6700 only accepts SSH (OpenSSH 7.9, ECDSA host key) and only the **keyboard-interactive** auth method; PTP/IP runs through `direct-tcpip` channels (docs/PTPIP.md §1).

Options:
- swift-nio-ssh / Citadel: modern Swift, but no keyboard-interactive auth, and SwiftNIO publishes no CocoaPods pods; Expo SDK 58 local modules are still CocoaPods-based.
- Go `x/crypto/ssh` via gomobile (as alpha2go does): proven on the a6700, but adds a Go toolchain to the build and a Go runtime to the app.
- libssh2 (C) with mbedTLS: mature, supports keyboard-interactive, ECDSA host keys and direct-tcpip; builds as a small static XCFramework.

## Decision
Use libssh2 with the mbedTLS crypto backend, built by `modules/camera-link/scripts/build-libssh2.sh` into `modules/camera-link/ios/Vendor/libssh2.xcframework` (ios-arm64, ios-arm64-simulator), committed and linked via `vendored_frameworks`. Everything above SSH (PTP/IP framing, Sony ops) is our own code: framing in Swift, parsing and op order in TypeScript.

## Consequences
- No new toolchain; CocoaPods stays the only native dependency mechanism.
- We own updating libssh2/mbedTLS (pinned versions in the build script; rebuild on security releases).
- A C API wrapped in Swift; all calls run on the module's own queue, never on the main thread.
