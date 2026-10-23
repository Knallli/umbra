# 0004: USB mass storage first

## Status
Accepted; amended by ADR 0006 (Wi-Fi is now the primary path, USB the fallback)

## Context
iOS 18 supports USB-C external storage. With the a6700 set to USB connection "Mass Storage (MSC)", the card appears like a drive in the Files picker. In Expo SDK 58, `expo-file-system` offers `Directory.pickDirectoryAsync`, which returns a directory object and handles the iOS security-scoped bookmark access, so files under it can be listed and copied directly. Alternatives (PTP over USB via ImageCaptureCore in a custom native module, or Wi-Fi PTP/IP) need native code and hardware testing and cost far more.

## Decision
MVP import uses the document picker through `Directory.pickDirectoryAsync`, then copies files into `Documents/originals` with `expo-file-system`. No custom native transfer module. Verify the API against the SDK 58 docs before implementing.

## Consequences
- Fast, reliable, full-resolution RAW copy with no pairing step; works offline.
- User must set the camera to MSC and pick the folder (a small onboarding hint covers this).
- No remote control over USB; that comes with Wi-Fi in phase 2 (ADR 0001).
- Permission persistence across launches is unverified; fall back to re-picking if the stored access fails.
