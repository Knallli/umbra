# 0011: Lens blur from depth

Status: accepted, 2026-10-24 (extends 0010)

## Context
Phone-style "portrait" blur needs depth. The a6700 records none, and Vision's subject mask (ADR 0007/0008 `subject`) is a binary cut-out: everything that is not the subject gets the same blur. Depth Anything V2 Small (`depth-anything-v2-small`, registered in `models.json` by ADR 0010) estimates relative depth for any photo on-device.

## Decision
- **Recipe.** New optional `lensBlur: { amount, range, focus } | null` (absent = none, so stored v2 recipes stay valid). `amount` 0..100 (100 = max blur radius 2.5 % of the short side), `range` 0..100 (depth band around the focus that stays sharp), `focus` normalized tap point (top-left, uncropped image) or null = auto (median depth of the Vision subject, else the nearest 10 % of the frame). Presets drop it (photo-specific); `isNeutral` is false while `amount > 0`.
- **Depth.swift.** Runs the model once per source + mtime on the uncropped image (cached, last 2), normalizes the output to 0..1 (1 = near) per image, and keeps it as a small float CIImage. Upsampled to the working size and edge-refined with the existing guided filter (`Kernels.guided`, guide = image luma), so the blur boundary follows the image edges, not the model's coarse grid.
- **Rendering.** Step 5c, after masks, before crop: blur weight `w = clamp((|d - d_focus| - band) / ramp, 0, 1)`, radius `amount * w`, via `CIMaskedVariableBlur`. Model missing = skipped (preview == export either way).
- **UI.** Tool "Unschärfe" after "Masken": sliders Stärke and Schärfebereich, tap on the photo sets the focus, "Auto-Fokus" resets it. First use opens the shared model sheet for the depth model (ADR 0010).

## Consequences
- One-time 50 MB download; depth inference per photo once (cached).
- `CIMaskedVariableBlur` lets sharp foreground bleed slightly into the blurred background at the edge; acceptable for v1, revisit with a layered (near/far) blur if visible.
- Relative depth only: the band is in normalized depth, not metres.
