export type AspectRatio = '16:9' | '9:16'

export const DEFAULT_ASPECT_RATIO: AspectRatio = '16:9'

export const DEFAULT_FPS = 30
export const DEFAULT_TRANSITION_DURATION = 2

export const CANVAS_PRESETS: Record<
  AspectRatio,
  { width: number; height: number; label: string; shortLabel: string }
> = {
  '16:9': {
    width: 1920,
    height: 1080,
    label: 'FHD 16:9 (1920×1080)',
    shortLabel: '16:9 가로',
  },
  '9:16': {
    width: 1080,
    height: 1920,
    label: 'FHD 9:16 (1080×1920)',
    shortLabel: '9:16 숏폼',
  },
}

export interface MediaAsset {
  id: string
  name: string
  kind: 'video' | 'audio'
  url: string
  file: File
  duration: number
  width: number
  height: number
  resolutionTag: string
  relativePath?: string
}

export interface VideoMaskRegion {
  id: string
  mode: 'clean-plate' | 'blur'
  points: { x: number; y: number }[] // normalized 0..1 canvas coordinates
  refSourceTime?: number // source video timestamp (sec) for clean-plate mode
  featherPx?: number // 1080p-relative feather radius (default 14)
  blurPx?: number // 1080p-relative blur radius for blur mode (default 24)
  invert?: boolean // when true in blur mode, blurs outside the drawn mask region
}

export interface VideoOutOfFocus {
  enabled: boolean
  shape: 'radial' | 'linear' // radial = circle/ellipse focus, linear = tilt-shift focus band
  centerX: number // 0..1 normalized focus center X
  centerY: number // 0..1 normalized focus center Y
  radiusX: number // 0.05..0.85 normalized horizontal focus radius (radial)
  radiusY: number // 0.05..0.85 normalized vertical focus radius (radial) or half-band width (linear)
  feather: number // 0.05..0.60 normalized falloff softness
  rotationDeg: number // -90..90 degrees
  blurPx: number // 1080p-relative max blur radius (2..48)
  vignette: number // 0..0.6 subtle optical lens corner darkening
}

export const DEFAULT_OUT_OF_FOCUS: VideoOutOfFocus = {
  enabled: false,
  shape: 'radial',
  centerX: 0.5,
  centerY: 0.5,
  radiusX: 0.28,
  radiusY: 0.34,
  feather: 0.28,
  rotationDeg: 0,
  blurPx: 16,
  vignette: 0.12,
}

export type VideoRotation = 0 | 90 | 180 | 270

export type VideoTransitionType =
  | 'none'
  | 'dissolve'
  | 'fade'
  | 'slide-left'
  | 'slide-right'
  | 'wipe-left'
  | 'wipe-right'
  | 'zoom'

export const DEFAULT_VIDEO_TRANSITION_DURATION = 0.4

export interface VideoClip {
  id: string
  assetId: string
  name: string
  timelineStart: number
  duration: number
  sourceStart: number
  sourceDuration: number
  fitMode: 'cover' | 'contain'
  scale: number
  offsetX: number // -1 to 1 normalized pan
  offsetY: number // -1 to 1 normalized pan
  rotation?: VideoRotation // clockwise degrees (default 0)
  flipHorizontal?: boolean // screen-space horizontal flip (default false)
  volume: number // 0 to 1
  muted: boolean
  transitionIn?: VideoTransitionType
  transitionInDuration?: number
  masks?: VideoMaskRegion[]
  outOfFocus?: VideoOutOfFocus
  removeMusic?: boolean
  removeMusicStrength?: number // 0 to 1, default 0.75
  aiCleanAudioUrl?: string
  useAiCleanAudio?: boolean
  aiTransientPreserve?: number // 0 to 1, default 0.75 (preserves barbell drops / impacts)
  aiAmbienceBlend?: number // 0 to 1, default 0
}

export type TextTransitionType =
  | 'none'
  | 'shrink'
  | 'grow'
  | 'slide'
  | 'pop'
  | 'slam'
  | 'wipe'
  | 'tracking'
  | 'tilt'
  | 'typewriter'
  | 'split-letters'
  | 'gradient-sweep'
  | 'blur-reveal'
  | 'word-rotator'
  | 'flip-3d'
  | 'wave'
  | 'marker-highlight'
  | 'underline-draw'
  | 'number-counter'

export type CounterStepEffectType =
  | 'none'
  | 'pop'
  | 'slam'
  | 'slide-up'
  | 'flip-3d'
  | 'blur-reveal'
  | 'tilt'

export type DefaultCaptionRole = 'title' | 'bottom-caption' | 'top-caption'

export interface CaptionSegment {
  id: string
  text: string
  charColors: Record<number, string>
  linkedVideoClipId?: string
  manualRightBoundary?: boolean
  manualRightOffsetFromVideoStart?: number
}

export interface TextClip {
  id: string
  text: string
  defaultColor: string
  /** Sparse map of character index -> hex color */
  charColors: Record<number, string>
  fontSize: number // in 1080p-relative px
  fontWeight: number
  fontFamily?: string
  strokeColor: string
  strokeWidth: number
  backgroundColor: string // '' or 'rgba(...)'
  timelineStart: number
  duration: number
  layer?: number // 0-indexed text layer (0 = bottom, higher = on top)
  x: number // 0..1 normalized
  y: number // 0..1 normalized
  align: 'left' | 'center' | 'right'
  defaultRole?: DefaultCaptionRole
  captionSegments?: CaptionSegment[]
  captionBoundaries?: number[]
  syncSegmentsToVideoClips?: boolean
  isDynamic?: boolean
  isTimer?: boolean
  timerEndSec?: number // elapsed seconds where timer stops and holds final value (undefined = count until clip end)
  isCounter?: boolean
  counterStart?: number
  counterEnd?: number
  counterBoundaries?: number[] // normalized (0..1) ascending split points (length = stepCount - 1)
  counterStepEffect?: CounterStepEffectType
  transition?: TextTransitionType
  transitionDuration?: number // seconds, default 2
  transitionStartPos?: NineGridPosition
  transitionEndPos?: NineGridPosition
  transitionEndBehavior?: 'stay' | 'fade-out'
  fadeOutStart?: number // seconds from clip start (default 0)
  fadeOutDuration?: number // seconds (default: transitionDuration ?? DEFAULT_TRANSITION_DURATION)
  transitionAccentColor?: string
}

export interface MusicClip {
  id: string
  assetId: string
  name: string
  sourceDuration: number
  volume: number // 0..1
  fadeInSec: number // default 1
  fadeOutSec: number // default 1
  loop: boolean
  enabled: boolean
}

export type NineGridPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'center'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'

export interface ThumbnailOptions {
  dimEnabled: boolean
  dimPercent: number // default 30 when dimEnabled is checked
  blurEnabled?: boolean
  blurPx?: number // 1080p-relative blur radius (2..48, default 12)
  grayscaleEnabled?: boolean
  spotColorEnabled?: boolean
  spotColorHex?: string
  spotColorTolerance?: number // 5..80, default 28
  overrideTextEnabled: boolean
  overrideText: string
  overrideTextColor: string
  overrideCharColors?: Record<number, string>
  overrideStrokeColor: string
  overrideFontFamily?: string
  placementMode: 'safe-fill' | 'grid-9'
  gridPosition: NineGridPosition
  gridFontSize: number
}

export type SelectionTarget =
  | { kind: 'video'; id: string }
  | { kind: 'text'; id: string }
  | { kind: 'music'; id: string }
  | null

export function detectResolutionTag(width: number, height: number): string {
  const maxDim = Math.max(width, height)
  if (maxDim >= 3800) return '4K'
  if (maxDim >= 2500) return '2.7K'
  if (maxDim >= 1900) return 'FHD'
  if (maxDim >= 1200) return 'HD'
  return `${width}×${height}`
}
