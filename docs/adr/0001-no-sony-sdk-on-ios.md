# 0001: No Sony Camera Remote SDK on iOS

## Status
Accepted

## Context
Remote shutter, live view and Wi-Fi transfer (phase 2) need a camera protocol client. Sony's Camera Remote SDK supports the a6700 (ILCE-6700) but ships as C++ for Windows, macOS and Linux (USB and Wi-Fi), not iOS (https://support.d-imaging.sony.co.jp/app/sdk/en/index.html). Its license also restricts redistribution. The underlying wire protocol is PTP/IP with Sony vendor operations, which libgphoto2 implements openly.

## Decision
Do not use the Sony SDK. In phase 2 implement a minimal PTP/IP client ourselves in Swift (Network.framework), following `docs/PTPIP.md`. The MVP does not need it (USB mass storage, ADR 0004).

## Consequences
- No dependency on a closed binary; fits App Store and TestFlight.
- We own protocol correctness and must verify behavior on real hardware (open questions in PTPIP.md).
- Sony firmware updates can break undocumented behavior; keep the client small and isolated in one module.
