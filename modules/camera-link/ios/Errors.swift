import ExpoModulesCore

enum CameraError: Error {
  case hostKey(actual: String)
  case auth
  case initFailed(String)
  case timeout
  case io(String)
  case ptp(UInt16)

  /// Errors after which the connection is unusable.
  var isFatal: Bool {
    switch self {
    case .timeout, .io: return true
    default: return false
    }
  }

  var exception: Exception {
    switch self {
    case .hostKey(let actual): return HostKeyException("Host key does not match, actual: \(actual)")
    case .auth: return AuthException("Authentication failed")
    case .initFailed(let m): return InitException(m)
    case .timeout: return TimeoutException("Camera did not answer in time")
    case .io(let m): return CameraIoException(m)
    case .ptp(let code): return PtpException("PTP response 0x" + String(code, radix: 16, uppercase: true))
    }
  }
}

// Codes are explicit: the derived ones would be ERR_HOST_KEY etc.
final class HostKeyException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_HOSTKEY" }
  override var reason: String { param }
}
final class AuthException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_AUTH" }
  override var reason: String { param }
}
final class InitException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_INIT" }
  override var reason: String { param }
}
final class TimeoutException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_TIMEOUT" }
  override var reason: String { param }
}
final class CameraIoException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_IO" }
  override var reason: String { param }
}
final class PtpException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_PTP" }
  override var reason: String { param }
}

/// BLE, camera Wi-Fi and hotspot errors (docs/BLE.md).
enum BleError: Error {
  case off
  case timeout(String)
  case pairing(String)
  case wifiStart(String)
  case wifiJoin(String)
  case disconnected

  var exception: Exception {
    switch self {
    case .off: return BleOffException("Bluetooth is off or not authorized")
    case .timeout(let m): return BleTimeoutException(m)
    case .disconnected: return BleTimeoutException("BLE link lost")
    case .pairing(let m): return BlePairingException(m)
    case .wifiStart(let m): return WifiStartException(m)
    case .wifiJoin(let m): return WifiJoinException(m)
    }
  }
}

final class BleOffException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_BLE_OFF" }
  override var reason: String { param }
}
final class BleTimeoutException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_BLE_TIMEOUT" }
  override var reason: String { param }
}
final class BlePairingException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_BLE_PAIRING" }
  override var reason: String { param }
}
final class WifiStartException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_WIFI_START" }
  override var reason: String { param }
}
final class WifiJoinException: GenericException<String>, @unchecked Sendable {
  override var code: String { "ERR_WIFI_JOIN" }
  override var reason: String { param }
}
