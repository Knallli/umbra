# 0010: Tap-to-select masks and on-demand ML models

Status: accepted, 2026-10-24 (extends 0002, 0008)

## Context
Lightroom mobile masks need a subscription and the cloud for "select object". Vision only finds the foreground or people (ADR 0007/0008 `subject`). SAM 2 segments any tapped object. Its Core ML conversion is about 80 MB, too big to ship in the app, and more models (depth) will follow.

## Decision
- **Recipe.** `subject` stays. `masks: Mask[]` (max 8) is new and optional, so stored v2 recipes stay valid. A mask stores its tap prompts (normalized, top-left, uncropped image, positive/negative), `invert`, `feather`, and a `MaskAdjust`; the pixels are never stored, they are recomputed from the prompts. Presets drop masks (photo-specific). Contract: CONTRACTS §1, §2.
- **Models** are downloaded on first use, never bundled, no telemetry. `modules/image-engine/models.json` lists per model id, version, license, source and every file (`url` pinned to a Hugging Face commit, `sha256`, `bytes`); sha256 comes from the Hugging Face LFS metadata (`/api/models/<repo>/tree/<rev>?recursive=true`, field `lfs.oid`), for the small non-LFS `Manifest.json` files it was computed from the pinned download. A unit test checks the manifest (https, huggingface.co, pinned commit, 64-hex checksums, complete packages).
  - `sam2.1-tiny`: `apple/coreml-sam2.1-tiny` (Apache-2.0, rev 39ae0a8): image encoder 67 MB, prompt encoder 2.1 MB, mask decoder 10.2 MB, FLOAT16, 79.6 MB total.
  - `depth-anything-v2-small`: `apple/coreml-depth-anything-v2-small` (Apache-2.0, rev cfef6f6), `DepthAnythingV2SmallF16.mlpackage`, 49.8 MB. Registered for a later feature; nothing uses it yet.
- **ModelStore.swift.** URLSession data task per file, streamed into `<file>.part` and resumed with a `Range` request; only `https://huggingface.co/...` URLs from the manifest are accepted (redirects to its CDN are followed). Each file is verified with CryptoKit SHA-256 before it is renamed into place; a mismatch deletes the part and fails with `ERR_CHECKSUM`. After the last file the `.mlpackage`s are compiled once with `MLModel.compileModel(at:)`, the compiled `.mlmodelc` are kept, the sources deleted. Models load lazily (`.cpuAndNeuralEngine`, `.cpuOnly` in the simulator), and are unloaded on memory warnings. Only the manifest of the app ships to native code via the JS call, native validates host, path and checksum length.
- **Masks.swift.** SAM 2 image encoder at 1024 x 1024 (the frame is squeezed, prompts are normalized so it cancels), outputs cached per source + mtime (last 2). Per tap: prompt encoder -> mask decoder (3 candidates, highest score wins), 256 x 256 logits cached per source + prompts (last 24). Rendering: logits are bilinear-upsampled to the image, ramp `0.9 * logit + 0.5`, clamp. The guided filter of ADR 0008 was not used for refinement: its kernel is self-guided and the sub-pixel logit upsampling already gives clean edges at preview and export size; revisit if edges look soft on hair/foliage.
- **Threading.** `maskEncode`, `maskFromPrompts` and `Pipeline.build` run on `ImageEngineModule.queue`, so masks need no extra locks beyond the cache lock; downloads run off the queue. A render that needs a mask whose model is missing skips it.
- **UI.** Tool "Masken" next to "Motiv" (Motiv stays one-tap Vision foreground/background). The sheet "KI-Modell laden" asks before the first download.

## Consequences
- First mask costs a one-time 80 MB download and a few seconds for the image encoder per photo (CPU in the simulator is much slower than the ANE on device).
- Deleting the model keeps recipes intact; their masks render only after it is downloaded again.
- Mask edges are as good as SAM's 256 px logits allow; very fine structures (hair) are soft.
