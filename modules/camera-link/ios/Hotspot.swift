import CoreLocation
import Foundation
import Network
import NetworkExtension

private final class PathBox: @unchecked Sendable {
  private let lock = NSLock()
  private var path: Network.NWPath?
  var value: Network.NWPath? {
    get { lock.withLock { path } }
    set { lock.withLock { path = newValue } }
  }
}

enum Hotspot {
  /// Joins the camera AP and returns its IPv4 gateway once the SSID is confirmed.
  static func join(ssid: String, password: String) async throws -> String {
    let config = NEHotspotConfiguration(ssid: ssid, passphrase: password, isWEP: false)
    config.joinOnce = false
    do {
      try await NEHotspotConfigurationManager.shared.apply(config)
    } catch let e as NSError where e.domain == NEHotspotConfigurationErrorDomain && e.code == NEHotspotConfigurationError.alreadyAssociated.rawValue {
    } catch {
      throw BleError.wifiJoin("could not join: \((error as NSError).code)")
    }

    let box = PathBox()
    let monitor = NWPathMonitor(requiredInterfaceType: .wifi)
    monitor.pathUpdateHandler = { box.value = $0 }
    monitor.start(queue: DispatchQueue(label: "de.rahns.umbra.hotspot"))
    defer { monitor.cancel() }

    // fetchCurrent needs Location permission; without it only the gateway can confirm the join.
    let canReadSsid = Gps.permission == "whenInUse" || Gps.permission == "always"
    let deadline = Date().addingTimeInterval(20)
    while Date() < deadline {
      let current = await NEHotspotNetwork.fetchCurrent()?.ssid
      if current == ssid || (!canReadSsid && current == nil), let path = box.value, let gw = gateway(path) { return gw }
      try await Task.sleep(for: .milliseconds(500))
    }
    throw BleError.wifiJoin("Wi-Fi \(ssid) not connected within 20 s")
  }

  static func leave(ssid: String) {
    NEHotspotConfigurationManager.shared.removeConfiguration(forSSID: ssid)
  }

  /// The single IPv4 gateway of the path, or nil.
  private static func gateway(_ path: Network.NWPath) -> String? {
    let v4: [String] = path.gateways.compactMap {
      guard case .hostPort(let host, _) = $0, case .ipv4(let a) = host else { return nil }
      return a.rawValue.map { String($0) }.joined(separator: ".")
    }
    return v4.count == 1 ? v4[0] : nil
  }
}
