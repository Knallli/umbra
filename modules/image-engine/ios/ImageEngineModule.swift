import ExpoModulesCore
import CoreImage

final class DecodeException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
final class EncodeException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
final class IoException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}

struct HslValue: Record {
  @Field var h: Double = 0
  @Field var s: Double = 0
  @Field var l: Double = 0
}

struct CropValue: Record {
  @Field var x: Double = 0
  @Field var y: Double = 0
  @Field var w: Double = 1
  @Field var h: Double = 1
  @Field var angle: Double = 0
  @Field var aspect: String = "free"
}

struct GradeWheelValue: Record {
  @Field var hue: Double = 0
  @Field var sat: Double = 0
}

struct GradingValue: Record {
  @Field var shadows: GradeWheelValue = GradeWheelValue()
  @Field var midtones: GradeWheelValue = GradeWheelValue()
  @Field var highlights: GradeWheelValue = GradeWheelValue()
  @Field var balance: Double = 0
}

struct MaskAdjustValue: Record {
  @Field var exposure: Double = 0
  @Field var contrast: Double = 0
  @Field var clarity: Double = 0
  @Field var saturation: Double = 0
  @Field var temperature: Double = 0
  @Field var blur: Double = 0 // background only
}

struct SubjectValue: Record {
  @Field var fg: MaskAdjustValue = MaskAdjustValue()
  @Field var bg: MaskAdjustValue = MaskAdjustValue()
}

struct MaskPromptValue: Record {
  @Field var x: Double = 0
  @Field var y: Double = 0
  @Field var positive: Bool = true
}

struct MaskValue: Record {
  @Field var id: String = ""
  @Field var name: String = ""
  @Field var prompts: [MaskPromptValue] = []
  @Field var invert: Bool = false
  @Field var feather: Double = 0
  @Field var adjust: MaskAdjustValue = MaskAdjustValue()
}

struct PointValue: Record {
  @Field var x: Double = 0
  @Field var y: Double = 0
}

struct LensBlurValue: Record {
  @Field var amount: Double = 0
  @Field var range: Double = 50
  @Field var focus: PointValue? // nil = auto
}

struct SubjectOptions: Record {
  @Field var maxDimension: Double?
}

// Every field defaults to neutral so stored version-1 recipes still decode.
struct RecipeValue: Record {
  @Field var exposure: Double = 0
  @Field var contrast: Double = 0
  @Field var highlights: Double = 0
  @Field var shadows: Double = 0
  @Field var whites: Double = 0
  @Field var blacks: Double = 0
  @Field var texture: Double = 0
  @Field var clarity: Double = 0
  @Field var dehaze: Double = 0
  @Field var temperature: Double = 0
  @Field var tint: Double = 0
  @Field var vibrance: Double = 0
  @Field var saturation: Double = 0
  @Field var sharpen: Double = 0
  @Field var noise: Double = 0
  @Field var colorNoise: Double = 0
  @Field var vignette: Double = 0
  @Field var grain: Double = 0
  @Field var curve: [[Double]] = []
  @Field var hsl: [String: HslValue] = [:]
  @Field var grading: GradingValue = GradingValue()
  @Field var subject: SubjectValue?
  @Field var masks: [MaskValue] = []
  @Field var lensBlur: LensBlurValue?
  @Field var crop: CropValue?
}

struct AutoOptions: Record {
  @Field var subject: Bool = false
}

struct RenderOptions: Record {
  @Field var maxDimension: Double?
  @Field var format: String = "jpeg"
  @Field var quality: Double?
  @Field var destUri: String?
  @Field var hdr: Bool?
}

public class ImageEngineModule: Module {
  /// Expo may run AsyncFunctions concurrently; the decode cache (Source.Entry) is mutated outside its lock,
  /// so everything that touches it runs on this one serial queue.
  static let queue = DispatchQueue(label: "de.rahns.umbra.image-engine", qos: .userInitiated)

  public func definition() -> ModuleDefinition {
    Name("ImageEngine")

    AsyncFunction("render") { (src: String, recipe: RecipeValue?, opts: RenderOptions) -> String in
      try Pipeline.render(src: src, recipe: recipe, opts: opts)
    }.runOnQueue(Self.queue)

    AsyncFunction("autoEnhance") { (src: String, opts: AutoOptions?) -> [String: Any] in
      try AutoEnhance.run(src: src, subject: opts?.subject ?? false)
    }.runOnQueue(Self.queue)

    AsyncFunction("histogram") { (uri: String) -> [String: Any] in
      try Analysis.histogram(uri: uri)
    }.runOnQueue(Self.queue)

    AsyncFunction("subjectMask") { (src: String, opts: SubjectOptions?) -> [String: Any]? in
      try Subject.maskFile(src: src, maxDimension: opts?.maxDimension ?? 1600)
    }.runOnQueue(Self.queue)

    Events("onModelProgress", "onMergeProgress")

    AsyncFunction("maskEncode") { (src: String) in
      try Masks.encode(src: src)
    }.runOnQueue(Self.queue)

    AsyncFunction("maskFromPrompts") { (src: String, prompts: [MaskPromptValue]) -> [String: Any]? in
      try Masks.file(src: src, prompts: prompts)
    }.runOnQueue(Self.queue)

    AsyncFunction("modelStatus") { (spec: ModelSpecValue) -> [String: Any] in
      try ModelStore.status(spec)
    }

    AsyncFunction("downloadModel") { (spec: ModelSpecValue) in
      try await ModelStore.download(spec) { [weak self] written, total in
        self?.sendEvent("onModelProgress", ["id": spec.id, "written": written, "total": total])
      }
    }

    AsyncFunction("cancelModelDownload") { (id: String) in ModelStore.cancel(id) }

    AsyncFunction("deleteModel") { (id: String) in
      try Self.queue.sync { try ModelStore.delete(id) }
    }

    AsyncFunction("analyze") { (src: String) -> [String: Any] in
      try Culling.run(src: src)
    }.runOnQueue(Self.queue)

    // Own queue (ADR 0014): a merge takes minutes and must not block the editor's render and analysis calls.
    AsyncFunction("mergePhotos") { [weak self] (srcs: [String], mode: String, out: String) -> [String: Any] in
      try Merge.run(srcs: srcs, mode: mode, out: out) { self?.sendEvent("onMergeProgress", ["fraction": $0]) }
    }.runOnQueue(Merge.queue)

    AsyncFunction("cancelMerge") { Merge.cancel() }

    AsyncFunction("readMetadata") { (src: String) -> [String: Any] in
      try Metadata.read(src: src)
    }

    View(ImageEngineView.self) {
      Events("onRendered", "onHistogram")
      Prop("src") { (view: ImageEngineView, v: String?) in view.update { $0.src = v } }
      Prop("recipe") { (view: ImageEngineView, v: RecipeValue?) in view.update { $0.recipe = v } }
      Prop("showOriginal") { (view: ImageEngineView, v: Bool?) in view.update { $0.showOriginal = v ?? false } }
      Prop("hdr") { (view: ImageEngineView, v: Bool?) in view.update { $0.hdr = v ?? false } }
      Prop("histogram") { (view: ImageEngineView, v: Bool?) in view.update { $0.histogram = v ?? false } }
    }
  }
}
