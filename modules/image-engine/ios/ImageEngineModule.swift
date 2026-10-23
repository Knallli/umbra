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

struct RecipeValue: Record {
  @Field var exposure: Double = 0
  @Field var contrast: Double = 0
  @Field var highlights: Double = 0
  @Field var shadows: Double = 0
  @Field var whites: Double = 0
  @Field var blacks: Double = 0
  @Field var temperature: Double = 0
  @Field var tint: Double = 0
  @Field var vibrance: Double = 0
  @Field var saturation: Double = 0
  @Field var curve: [[Double]] = []
  @Field var hsl: [String: HslValue] = [:]
  @Field var crop: CropValue?
}

struct RenderOptions: Record {
  @Field var maxDimension: Double?
  @Field var format: String = "jpeg"
  @Field var quality: Double?
  @Field var destUri: String?
}

public class ImageEngineModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ImageEngine")

    // Expo runs AsyncFunctions on a background serial queue (never the main thread).
    AsyncFunction("render") { (src: String, recipe: RecipeValue?, opts: RenderOptions) -> String in
      try Pipeline.render(src: src, recipe: recipe, opts: opts)
    }

    AsyncFunction("autoEnhance") { (src: String) -> [String: Any] in
      try AutoEnhance.run(src: src)
    }

    AsyncFunction("readMetadata") { (src: String) -> [String: Any] in
      try Metadata.read(src: src)
    }
  }
}
