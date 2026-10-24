# Design Language

## Principles
1. Photo first. The image is the largest, brightest thing on every screen.
2. Dark, near-black canvas (`bg` #0A0A0B) so photos read true and the screen does not glow.
3. One accent, warm amber #FFB547, used only for the primary action and the active state. Nothing else is amber.
4. Chrome recedes: bars, borders and labels are low contrast until needed.
5. Tools live in a bottom sheet. Every control is reachable one-handed.
6. Progressive disclosure: basic sliders first, advanced controls behind a tap.
7. Numbers use tabular figures so values do not jitter.
8. No decorative gradients, shadows-as-ornament or illustrations.

## Tokens
Source of truth: `src/design/tokens.ts` (CONTRACTS.md section 7). Never hard-code values.

### Color
| Token | Value | Use |
|-------|-------|-----|
| bg | #0A0A0B | canvas |
| surface | #141416 | cards, sheets |
| surfaceRaised | #1C1C1F | raised elements, pressed rows |
| border | #2A2A2E | hairlines |
| text | #F5F5F7 | primary text |
| textSecondary | #A1A1A6 | secondary text |
| textTertiary | #6E6E73 | hints, disabled |
| accent | #FFB547 | primary action, active state |
| accentPressed | #E89F35 | accent pressed |
| onAccent | #1A1206 | text/icon on accent |
| danger | #FF5A52 | destructive, reject |
| success | #4CD07D | uploaded, verified |
| overlay | rgba(0,0,0,0.6) | scrims |

### Category tints
| Token | Value | Use |
|-------|-------|-----|
| tile.camera | #5E7CE2 | settings tile Kamera, setup |
| tile.library | #3FA796 | settings tile Import & Speicher |
| tile.export | #8E6FD6 | settings tile Export |
| tile.immich | #D9695F | settings tile Immich |
| tile.about | #7C8089 | settings tile Über |

Muted, only as the fill of a 30 pt icon tile (white SF Symbol on it). Never amber, never for text or state.

### Spacing
| xxs | xs | sm | md | lg | xl | xxl |
|-----|----|----|----|----|----|-----|
| 4 | 8 | 12 | 16 | 24 | 32 | 48 |

### Radius
| sm | md | lg | pill |
|----|----|----|------|
| 8 | 12 | 20 | 999 |

### Type
| Token | Size | Weight | Extra |
|-------|------|--------|-------|
| largeTitle | 34 | 700 | letterSpacing 0.4 |
| title | 22 | 600 | |
| body | 17 | 400 | |
| callout | 15 | 500 | |
| caption | 13 | 400 | |
| micro | 11 | 600 | letterSpacing 0.6, uppercase |
| value | 13 | 500 | tabular-nums |

### Motion
| fast | base | slow |
|------|------|------|
| 120 ms | 200 ms | 320 ms |

Ease-out. Sheets use springs.

## Typography
SF Pro via the system font (no custom font files). Text uses the `type` tokens and scales with Dynamic Type. Slider values and counts use `value` (tabular figures).

## Iconography
SF Symbols through `expo-symbols`, regular weight, 22 pt, `textSecondary` by default, `accent` when active. Prefer symbols over text labels in tool rows, with a text label on the selected tool.

## Components

- **Button**: `primary` (accent fill, `onAccent` text, one per screen), `secondary` (surfaceRaised fill, `text`), `ghost` (no fill, `textSecondary`, `accent` for active toggles). Height 48, radius `pill` or `md`, min hit target 44. Pressed: `accentPressed` / `surface`. Disabled: `textTertiary`.
- **Slider**: label left, value right (`value` type), track `border`, filled part `accent` only while dragging or when non-zero. Bipolar sliders have a detent at 0: the thumb snaps within a small zone and a light haptic tick fires on entering 0. Double-tap the label or track resets to the neutral value. VoiceOver adjustable with step actions.
- **ToolSheet**: native SwiftUI bottom sheet (`@expo/ui/swift-ui` `BottomSheet`) with two snap points: collapsed (tool row only) and expanded (sliders). `surface` background, `radius.lg` top corners, grabber 36x4. Never covers more than 50% of the screen so the photo stays visible.
- **Segmented**: pill container `surface`, selected segment `surfaceRaised` with `text`; accent only if it is the active mode switch in the editor.
- **PhotoGrid**: 3 columns, 2 pt gaps, square cells, `expo-image` with thumbs, selection shown by an accent check badge, day headers use `callout`.
- **Badge "RAW"**: `micro` type, `surfaceRaised` pill with `textSecondary`, bottom-left of the cell. Not amber.
- **Rating**: five stars (SF Symbol `star` / `star.fill`), filled stars `text`, 44 pt targets; tapping the current rating clears it. Pick and reject are separate flag buttons (`flag.fill`: pick uses `accent`, reject uses `danger`).

## Motion
- Durations from `motion` tokens: fast for press feedback, base for fades and toggles, slow for screen-level transitions.
- Sheets and the editor modal use springs with damping high enough to not overshoot visibly.
- Images never bounce or overshoot; zoom and pan use damped, non-bouncy easing.
- Respect Reduce Motion: replace movement with fades.

## Haptics
| Event | Haptic |
|-------|--------|
| Slider crosses 0 | selection tick (light) |
| Slider reset (double-tap) | light impact |
| Rating set / flag toggled | selection |
| Import finished, upload verified | success notification |
| Reject, destructive confirm | warning notification |
| Error | error notification |
| Tab change, sheet snap | none |

## Accessibility
- Text uses Dynamic Type; layouts allow wrapping up to the accessibility sizes. Photos and icons do not scale.
- VoiceOver labels in German on every control and photo ("Foto, 12. Mai, 3 Sterne, RAW"). Sliders announce name and value ("Belichtung, plus 0,3").
- Minimum hit target 44x44 pt.
- Text contrast at least 4.5:1 against its background. `textTertiary` (#6E6E73 on #0A0A0B, about 3.7:1) is only for non-essential hints and disabled state, never for required information. Verify before use with a contrast check.
- Never use color alone: flags also change icon, states also change label.
- Respect Reduce Motion and Bold Text.

## German copy tone
- du-Form, short, plain. No exclamation marks, no jargon, no filler.
- Buttons are verbs: "Importieren", "Speichern", "Zurücksetzen".
- Errors say what happened and what to do: "Kamera nicht gefunden. Prüfe das Kabel und den USB-Modus."
- Numbers and dates follow the German locale.

## Screens
Notation: `[ ]` button, `( )` toggle/segment, `###` photo.

### Bibliothek
```
┌────────────────────────────┐
│ Bibliothek        (Alle|⚑) │  largeTitle, filter segmented
│ Mittwoch, 12. Mai   42     │  day header (callout)
│ ###|###|###                │
│ ###|###|###                │  3 columns, 2pt gaps, RAW badge
│ Dienstag, 11. Mai   18     │
│ ###|###|###                │
│                            │
│ Bibliothek  Import  Einst. │  tab bar
└────────────────────────────┘
```
Select mode: top-right "Auswählen"; bottom bar with "Preset", "Exportieren", "Album".

### Import
```
┌────────────────────────────┐
│ Import                     │
│                            │
│  Kamera per USB-C verbinden│
│  und USB-Modus "Massen-    │
│  speicher" wählen.         │
│                            │
│  [  Ordner auswählen  ]    │  primary
│                            │
│  Zuletzt: 128 neu, 12 dopp.│
│  ▓▓▓▓▓▓░░░░ 62 / 140       │  progress while importing
└────────────────────────────┘
```

### Foto-Ansicht
```
┌────────────────────────────┐
│ ‹                  ⓘ  ⤴    │  back, EXIF, share (receding)
│                            │
│          ##########        │
│          ##########        │  photo, fit, pinch to zoom
│          ##########        │
│                            │
│ ★ ★ ★ ☆ ☆     ⚑  ✕        │  rating, pick, reject
│ [      Bearbeiten      ]   │  primary
└────────────────────────────┘
```
EXIF opens as a bottom sheet: Kamera, Objektiv, ISO, Blende, Zeit, Brennweite, Datum.

### Editor
```
┌────────────────────────────┐
│ Abbrechen   ⟲ ⟳    Fertig  │  Fertig = primary
│                            │
│         ##########         │  photo takes the top ~60%
│         ##########         │
│ ────────────────────────── │
│ Belichtung        +0,3     │  ToolSheet, collapsed shows tools
│ ━━━━━━━━●━━━━━━━━━━━━━     │
│ Kontrast           0       │
│ ▾ Mehr                     │
│ ✦  ☀  ◐  ▦  ∿  ◌  ▢       │  Auto, Licht, Farbe, ...
└────────────────────────────┘
```
Tools row: Auto-Enhance, Licht, Farbe, Zuschnitt, Kurve, HSL, Looks. Active tool uses accent.

### Einstellungen
```
┌────────────────────────────┐
│ Einstellungen              │
│ Export                     │
│  Format            JPEG ›  │
│  Qualität           90 %   │
│  Auch in Fotos sichern  (●)│
│ Immich                     │
│  Server        photos.… ›  │
│  API-Schlüssel   ••••••  › │
│  Modus   (Aus|Manuell|Auto)│
│  Nur über WLAN         (●) │
│  Album            Keins ›  │
│  Originale auslagern   ( ) │
│  [  Verbindung testen  ]   │
└────────────────────────────┘
```
