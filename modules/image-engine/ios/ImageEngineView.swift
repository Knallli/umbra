import ExpoModulesCore
import CoreImage
import CoreImage.CIFilterBuiltins
import Metal
import QuartzCore
import UIKit

/// Live preview: draws the edited image (same `Pipeline.build` as the export) straight into a Metal layer.
/// Props only write a "latest" snapshot; one queued job renders whatever is newest, so a drag never builds a backlog.
final class ImageEngineView: ExpoView {
  struct Snapshot {
    var src: String?
    var recipe: RecipeValue?
    var showOriginal = false
    var hdr = false
    var histogram = false
    var size = CGSize.zero // drawable pixels
    var background = CIColor(red: 0, green: 0, blue: 0)
    var potentialHeadroom = 1.0
    var currentHeadroom = 1.0
  }

  // One Metal device/queue/context for all views; intermediates are cached because consecutive frames share most of the graph.
  static let device = MTLCreateSystemDefaultDevice()
  static let commandQueue = device?.makeCommandQueue()
  static let context: CIContext? = commandQueue.map { CIContext(mtlCommandQueue: $0, options: [.cacheIntermediates: true]) }
  static let displayP3 = CGColorSpace(name: CGColorSpace.displayP3)!
  static let extendedP3 = CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)!
  /// Headroom the HDR decode is assumed to reach (extendedDynamicRangeAmount 1); the tone map compresses from here.
  static let sourceHeadroom: Float = 4

  let onRendered = EventDispatcher()
  let onHistogram = EventDispatcher()

  // A free-standing layer (not view-backed), so the render queue may configure it; UIKit only polices view layers.
  private let metal = CAMetalLayer()
  private let lock = NSLock()
  private var snapshot = Snapshot()
  private var scheduled = false
  private var lastSent: (aspect: Double, headroom: Double)?
  private let histQueue = DispatchQueue(label: "de.rahns.umbra.image-engine.histogram", qos: .userInitiated)
  private var histImage: CIImage?
  private var histScheduled = false
  private var lastHist = Date.distantPast

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    layer.addSublayer(metal)
    metal.device = Self.device
    metal.framebufferOnly = false // Core Image writes with compute
    metal.isOpaque = true
    NotificationCenter.default.addObserver(self, selector: #selector(headroomChanged), name: UIScreen.brightnessDidChangeNotification, object: nil)
  }

  deinit { NotificationCenter.default.removeObserver(self) }

  @objc private func headroomChanged() { update { _ in } }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    metal.frame = bounds
    metal.contentsScale = window?.screen.scale ?? contentScaleFactor
    CATransaction.commit()
    update { _ in }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    update { _ in }
  }

  /// Main thread: mutate the snapshot (plus the view-derived fields) and make sure a render job is queued.
  func update(_ change: (inout Snapshot) -> Void) {
    let scale = window?.screen.scale ?? contentScaleFactor
    let screen = window?.windowScene?.screen
    var bg = CGFloat(0), g = CGFloat(0), b = CGFloat(0), a = CGFloat(0)
    (backgroundColor ?? .black).getRed(&bg, green: &g, blue: &b, alpha: &a)
    lock.lock()
    change(&snapshot)
    snapshot.size = CGSize(width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
    snapshot.background = CIColor(red: bg, green: g, blue: b)
    snapshot.potentialHeadroom = Double(screen?.potentialEDRHeadroom ?? 1)
    snapshot.currentHeadroom = Double(screen?.currentEDRHeadroom ?? 1)
    let queueIt = !scheduled
    scheduled = true
    lock.unlock()
    if queueIt { ImageEngineModule.queue.async { [weak self] in self?.drain() } }
  }

  private func drain() {
    lock.lock()
    scheduled = false
    let s = snapshot
    lock.unlock()
    autoreleasepool { draw(s) }
  }

  private func draw(_ s: Snapshot) {
    guard let src = s.src, s.size.width >= 1, s.size.height >= 1, let ctx = Self.context, let queue = Self.commandQueue else { return }
    do {
      let url = Source.url(from: src)
      let (image, drawn) = try Source.withAccess(url) { () -> (CIImage, CIImage?) in
        let hdr = s.hdr && s.potentialHeadroom > 1 && Source.isRaw(url)
        let long = min(Double(max(s.size.width, s.size.height)), Source.cacheLimit)
        var img = try Pipeline.build(url, s.showOriginal ? nil : s.recipe, maxDimension: long, edr: hdr ? 1 : 0)
        let e = img.extent.integral
        img = img.cropped(to: e).transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY))
        if hdr {
          let f = CIFilter.toneMapHeadroom()
          f.inputImage = img
          f.sourceHeadroom = Self.sourceHeadroom
          f.targetHeadroom = Float(max(1, s.currentHeadroom))
          img = f.outputImage ?? img
        }
        return (img, hdr ? img : nil)
      }
      let ew = image.extent.width, eh = image.extent.height
      let scale = min(s.size.width / ew, s.size.height / eh)
      let fitted = image
        .transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        .transformed(by: CGAffineTransform(translationX: (s.size.width - ew * scale) / 2, y: (s.size.height - eh * scale) / 2))
      let full = CGRect(origin: .zero, size: s.size)
      let frame = fitted.composited(over: CIImage(color: s.background).cropped(to: full))

      let layer = metal
      let edr = drawn != nil
      layer.drawableSize = s.size
      layer.pixelFormat = edr ? .rgba16Float : .bgra8Unorm
      layer.wantsExtendedDynamicRangeContent = edr
      let cs = edr ? Self.extendedP3 : Self.displayP3
      layer.colorspace = cs
      guard let drawable = layer.nextDrawable(), let cb = queue.makeCommandBuffer() else { return }
      let dest = CIRenderDestination(width: Int(s.size.width), height: Int(s.size.height), pixelFormat: layer.pixelFormat, commandBuffer: cb, mtlTextureProvider: { drawable.texture })
      dest.colorSpace = cs
      dest.isFlipped = true
      _ = try ctx.startTask(toRender: frame, from: full, to: dest, at: .zero)
      cb.present(drawable)
      cb.commit()

      emitRendered(aspect: Double(ew / eh), width: Double(ew), height: Double(eh), headroom: s.potentialHeadroom)
      if s.histogram { scheduleHistogram(image) }
    } catch {
      NSLog("[ImageEngine] view render failed: \(error)")
    }
  }

  private func emitRendered(aspect: Double, width: Double, height: Double, headroom: Double) {
    if let l = lastSent, l.aspect == aspect, l.headroom == headroom { return }
    lastSent = (aspect, headroom)
    DispatchQueue.main.async { [weak self] in
      self?.onRendered(["aspect": aspect, "width": width, "height": height, "headroom": headroom])
    }
  }

  // MARK: histogram (GPU, <= 10 per second, always for the newest frame)

  private func scheduleHistogram(_ image: CIImage) {
    lock.lock()
    histImage = image
    let wait = max(0, 0.1 - Date().timeIntervalSince(lastHist))
    let go = !histScheduled
    histScheduled = true
    lock.unlock()
    guard go else { return }
    histQueue.asyncAfter(deadline: .now() + wait) { [weak self] in self?.computeHistogram() }
  }

  private func computeHistogram() {
    lock.lock()
    let image = histImage
    histScheduled = false
    lastHist = Date()
    lock.unlock()
    guard let image, let ctx = Self.context else { return }
    let long = max(image.extent.width, image.extent.height)
    let small = long > 384 ? image.transformed(by: CGAffineTransform(scaleX: 384 / long, y: 384 / long)) : image
    // What the screen shows: encoded, clamped to 0..1
    let clamp = CIFilter.colorClamp()
    clamp.inputImage = Effects.toEncoded(small)
    let enc = clamp.outputImage ?? small

    func bins(_ img: CIImage) -> [Float] {
      let f = CIFilter.areaHistogram()
      f.inputImage = img
      f.extent = img.extent
      f.count = 256
      f.scale = 1
      var px = [Float](repeating: 0, count: 256 * 4)
      guard let out = f.outputImage else { return px }
      ctx.render(out, toBitmap: &px, rowBytes: 256 * 16, bounds: CGRect(x: 0, y: 0, width: 256, height: 1), format: .RGBAf, colorSpace: nil)
      return px
    }
    let color = bins(enc), luma = bins(Effects.luma(enc))
    var series = [[Double]](repeating: [Double](repeating: 0, count: 64), count: 4)
    for i in 0..<256 {
      for c in 0..<3 { series[c][i >> 2] += Double(color[i * 4 + c]) }
      series[3][i >> 2] += Double(luma[i * 4])
    }
    let peak = max(series.map { $0.max() ?? 0 }.max() ?? 1, 1e-9)

    var clip: [Float] = [0, 0, 0, 0]
    if let mask = Kernels.kernels["clipMask"]?.apply(extent: enc.extent, arguments: [enc]) {
      let avg = CIFilter.areaAverage()
      avg.inputImage = mask
      avg.extent = enc.extent
      if let out = avg.outputImage {
        ctx.render(out, toBitmap: &clip, rowBytes: 16, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBAf, colorSpace: nil)
      }
    }
    let payload: [String: Any] = [
      "r": series[0].map { $0 / peak }, "g": series[1].map { $0 / peak }, "b": series[2].map { $0 / peak }, "luma": series[3].map { $0 / peak },
      "clipShadows": Double(clip[0]), "clipHighlights": Double(clip[1]),
    ]
    DispatchQueue.main.async { [weak self] in self?.onHistogram(payload) }
  }
}
