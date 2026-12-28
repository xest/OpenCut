import { buildCanvasFontString } from './fonts'
import {
  formatCounterDisplayText,
  resolveCaptionSegmentAtTime,
  resolveCounterStateAtTime,
} from './timelineOps'
import {
  DEFAULT_OUT_OF_FOCUS,
  DEFAULT_TRANSITION_DURATION,
  type AspectRatio,
  type NineGridPosition,
  type TextClip,
  type TextTransitionType,
  type ThumbnailOptions,
  type VideoClip,
  type VideoOutOfFocus,
  type VideoRotation,
  type VideoTransitionType,
} from './types'

export type VideoDrawableSource =
  | HTMLVideoElement
  | HTMLCanvasElement
  | ImageBitmap
  | VideoFrame

export interface VideoTransitionRenderInput {
  type: Exclude<VideoTransitionType, 'none'>
  progress: number
  outgoingFrame?: VideoDrawableSource | null
}

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D
  width: number
  height: number
  aspectRatio: AspectRatio
  videoElement: VideoDrawableSource | null
  videoClip: VideoClip | null
  activeTexts: TextClip[]
  cleanPlates?: Map<string, HTMLCanvasElement>
  currentTime?: number
  showSafeZone?: boolean
  videoTransition?: VideoTransitionRenderInput | null
}

export function getSafeZoneRect(
  width: number,
  height: number,
  aspectRatio: AspectRatio,
) {
  if (aspectRatio === '9:16') {
    // Shorts / Reels / TikTok safe zone
    const left = width * 0.08
    const right = width * 0.14 // extra room on right for Shorts icons
    const top = height * 0.12
    const bottom = height * 0.2
    return {
      x: left,
      y: top,
      w: width - left - right,
      h: height - top - bottom,
    }
  }
  const marginX = width * 0.08
  const marginY = height * 0.08
  return {
    x: marginX,
    y: marginY,
    w: width - marginX * 2,
    h: height - marginY * 2,
  }
}

export function getNaverSafeZoneRect(
  width: number,
  height: number,
  aspectRatio: AspectRatio,
) {
  const safe = getSafeZoneRect(width, height, aspectRatio)
  const cx = width / 2
  const cy = height / 2
  const halfSize = Math.max(
    0,
    Math.min(
      cx - safe.x,
      safe.x + safe.w - cx,
      cy - safe.y,
      safe.y + safe.h - cy,
    ),
  )
  const size = halfSize * 2
  return {
    x: cx - halfSize,
    y: cy - halfSize,
    w: size,
    h: size,
  }
}

export function normalizeClipRotation(deg?: number): VideoRotation {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return 0
  const snapped = (((Math.round(deg / 90) * 90) % 360) + 360) % 360
  if (snapped === 90 || snapped === 180 || snapped === 270) return snapped
  return 0
}

export function computeVideoDrawTransform(
  width: number,
  height: number,
  srcW: number,
  srcH: number,
  clip: Pick<
    VideoClip,
    'fitMode' | 'scale' | 'offsetX' | 'offsetY' | 'rotation' | 'flipHorizontal'
  >,
) {
  const rotation = normalizeClipRotation(clip.rotation)
  const flipHorizontal = Boolean(clip.flipHorizontal)
  const isQuarterTurn = rotation === 90 || rotation === 270
  const effW = isQuarterTurn ? srcH : srcW
  const effH = isQuarterTurn ? srcW : srcH

  const baseScale =
    clip.fitMode === 'cover'
      ? Math.max(width / effW, height / effH)
      : Math.min(width / effW, height / effH)

  const finalScale = baseScale * (clip.scale || 1)
  const effDrawW = effW * finalScale
  const effDrawH = effH * finalScale
  const rawDrawW = srcW * finalScale
  const rawDrawH = srcH * finalScale

  const maxShiftX =
    effDrawW > width ? (effDrawW - width) / 2 : width * 0.25
  const maxShiftY =
    effDrawH > height ? (effDrawH - height) / 2 : height * 0.25

  const cx = width / 2 + clip.offsetX * maxShiftX
  const cy = height / 2 + clip.offsetY * maxShiftY

  return {
    rotation,
    flipHorizontal,
    rawDrawW,
    rawDrawH,
    effDrawW,
    effDrawH,
    cx,
    cy,
  }
}

export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  source: VideoDrawableSource,
  clip: VideoClip,
) {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : 'displayWidth' in source
        ? source.displayWidth
        : source.width
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : 'displayHeight' in source
        ? source.displayHeight
        : source.height

  if (!srcW || !srcH) return

  const { rotation, flipHorizontal, rawDrawW, rawDrawH, cx, cy } =
    computeVideoDrawTransform(width, height, srcW, srcH, clip)

  if (rotation === 0 && !flipHorizontal) {
    ctx.drawImage(
      source,
      cx - rawDrawW / 2,
      cy - rawDrawH / 2,
      rawDrawW,
      rawDrawH,
    )
    return
  }

  ctx.save()
  ctx.translate(cx, cy)
  if (flipHorizontal) ctx.scale(-1, 1)
  if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(source, -rawDrawW / 2, -rawDrawH / 2, rawDrawW, rawDrawH)
  ctx.restore()
}

function getSafeGridCenter(
  pos: NineGridPosition,
  safe: { x: number; y: number; w: number; h: number },
  blockW: number,
  blockH: number,
): { cx: number; cy: number } {
  const [vKey, hKey] = pos.split('-') as [
    'top' | 'middle' | 'bottom',
    'left' | 'center' | 'right' | undefined,
  ]
  const vAlign: 'top' | 'middle' | 'bottom' = pos === 'center' ? 'middle' : vKey
  const hAlign: 'left' | 'center' | 'right' =
    pos === 'center' ? 'center' : (hKey ?? 'center')

  const halfW = Math.min(safe.w / 2, blockW / 2)
  const halfH = Math.min(safe.h / 2, blockH / 2)

  const cx =
    hAlign === 'left'
      ? safe.x + halfW
      : hAlign === 'right'
        ? safe.x + safe.w - halfW
        : safe.x + safe.w / 2

  const cy =
    vAlign === 'top'
      ? safe.y + halfH
      : vAlign === 'bottom'
        ? safe.y + safe.h - halfH
        : safe.y + safe.h / 2

  return { cx, cy }
}

export function formatStopwatchTime(elapsedSec: number): string {
  const totalCentis = Math.max(0, Math.floor(elapsedSec * 100 + 1e-6))
  const cs = totalCentis % 100
  const totalSecs = Math.floor(totalCentis / 100)
  const secs = totalSecs % 60
  const mins = Math.floor(totalSecs / 60)
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

export function resolveTimerElapsedSec(
  clip: Pick<TextClip, 'timelineStart' | 'timerEndSec'>,
  currentTime: number,
): number {
  const rawElapsed = Math.max(0, currentTime - clip.timelineStart)
  if (
    typeof clip.timerEndSec === 'number' &&
    Number.isFinite(clip.timerEndSec) &&
    clip.timerEndSec >= 0
  ) {
    return Math.min(rawElapsed, clip.timerEndSec)
  }
  return rawElapsed
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function getStaggeredProgress(
  revealP: number,
  index: number,
  total: number,
  staggerShare: number,
): number {
  if (total <= 1) return clamp01(revealP)
  const charShare = Math.max(0.05, 1 - staggerShare)
  const start = (index / (total - 1)) * staggerShare
  return clamp01((revealP - start) / charShare)
}

export function formatNumberCounterText(text: string, progress: number): string {
  const p = clamp01(progress)
  if (p >= 0.999) return text
  const eased = 1 - Math.pow(1 - p, 3)

  return text.replace(
    /\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?/g,
    (match) => {
      const hasComma = match.includes(',')
      const raw = match.replace(/,/g, '')
      const target = Number(raw)
      if (!Number.isFinite(target)) return match

      const dotIdx = raw.indexOf('.')
      const decimals = dotIdx >= 0 ? raw.length - dotIdx - 1 : 0
      const intLen = dotIdx >= 0 ? dotIdx : raw.length
      const leadingZero = decimals === 0 && raw.length > 1 && raw.startsWith('0')

      const current = target * eased
      const fixed =
        decimals > 0
          ? current.toFixed(decimals)
          : leadingZero
            ? String(Math.round(current)).padStart(intLen, '0')
            : String(Math.round(current))

      if (!hasComma) return fixed
      const parts = fixed.split('.')
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
      return parts.join('.')
    },
  )
}

export interface TextTransitionState {
  progress: number
  revealProgress: number
  elapsed: number
  isFadeOut: boolean
  eased: number
  scale: number
  alpha: number
  rotationRad: number
  offsetXFactor: number
  offsetYFactor: number
  blurFactor: number
  letterSpacingFactor: number
  wipeProgress: number
}

export function computeTextTransitionState(params: {
  transition: Exclude<TextTransitionType, 'none'>
  transitionDuration?: number
  transitionEndBehavior?: 'stay' | 'fade-out'
  fadeOutStart?: number
  fadeOutDuration?: number
  elapsed: number
}): TextTransitionState {
  const normalized =
    (params.transition as string) === 'blur-in'
      ? 'blur-reveal'
      : params.transition
  const dur = Math.max(
    0.05,
    params.transitionDuration ?? DEFAULT_TRANSITION_DURATION,
  )
  const elapsed = Math.max(0, params.elapsed)
  const progress = Math.min(1, elapsed / dur)
  const isFadeOut = params.transitionEndBehavior === 'fade-out'
  const fadeStart = Math.max(0, params.fadeOutStart ?? 0)
  const fadeDur = Math.max(0.05, params.fadeOutDuration ?? dur)
  const fadeEnd = fadeStart + fadeDur
  const fadeProgress = isFadeOut
    ? elapsed <= fadeStart
      ? 0
      : Math.min(1, (elapsed - fadeStart) / fadeDur)
    : 0
  const earlyFadeOverlap = isFadeOut && fadeStart < dur * 0.65
  const revealEnd = earlyFadeOverlap ? 0.65 : 1.0
  const revealProgress = Math.min(1, progress / revealEnd)

  // 'stay' uses cubic ease-out to settle cleanly; early-fading transitions use quadratic ease-out so motion remains active until fade completes
  const eased = earlyFadeOverlap
    ? 1 - Math.pow(1 - progress, 2)
    : 1 - Math.pow(1 - progress, 3)

  let alpha = 1
  if (isFadeOut) {
    if (elapsed >= fadeEnd) {
      alpha = 0
    } else if (elapsed > fadeStart) {
      alpha = 1 - fadeProgress * fadeProgress * (3 - 2 * fadeProgress)
    }
  }

  let scale = 1
  let rotationRad = 0
  let offsetXFactor = 0
  let offsetYFactor = 0
  let blurFactor = 0
  let letterSpacingFactor = 0
  let wipeProgress = 1

  switch (normalized) {
    case 'shrink':
      scale = 2.4 - 1.4 * eased
      break
    case 'grow':
      scale = 0.25 + 0.75 * eased
      break
    case 'slide':
      scale = 1
      break
    case 'pop': {
      const c1 = 2.2
      const c3 = c1 + 1
      const t = progress - 1
      const backOut = 1 + c3 * t * t * t + c1 * t * t
      scale = 0.2 + 0.8 * backOut
      break
    }
    case 'slam': {
      if (progress < 0.35) {
        const lp = progress / 0.35
        scale = 3.2 - 2.2 * (lp * lp)
      } else if (progress < 0.7) {
        const sp = (progress - 0.35) / 0.35
        const decay = 1 - sp
        offsetXFactor = Math.sin(sp * Math.PI * 6) * 0.22 * decay
        offsetYFactor = Math.cos(sp * Math.PI * 5) * 0.16 * decay
      }
      break
    }
    case 'wipe': {
      const rp = Math.min(1, progress / revealEnd)
      wipeProgress = 1 - Math.pow(1 - rp, 2)
      break
    }
    case 'tracking':
      letterSpacingFactor = earlyFadeOverlap
        ? 0.45 * (fadeProgress * fadeProgress)
        : 0.55 * (1 - eased) +
          (isFadeOut ? 0.45 * (fadeProgress * fadeProgress) : 0)
      break
    case 'blur-reveal':
      if (isFadeOut && fadeProgress > 0.65) {
        const bp = (fadeProgress - 0.65) / 0.35
        blurFactor = 0.28 * bp * bp
      }
      break
    case 'tilt': {
      const deg = -8 * (1 - eased)
      rotationRad = (deg * Math.PI) / 180
      scale = 1.25 - 0.25 * eased
      break
    }
    case 'typewriter':
    case 'split-letters':
    case 'gradient-sweep':
    case 'word-rotator':
    case 'flip-3d':
    case 'wave':
    case 'marker-highlight':
    case 'underline-draw':
    case 'number-counter':
      scale = 1
      break
  }

  return {
    progress,
    revealProgress,
    elapsed,
    isFadeOut,
    eased,
    scale,
    alpha,
    rotationRad,
    offsetXFactor,
    offsetYFactor,
    blurFactor,
    letterSpacingFactor,
    wipeProgress,
  }
}

let textFxCanvas: HTMLCanvasElement | null = null

function getTextFxCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  if (!textFxCanvas) textFxCanvas = document.createElement('canvas')
  if (textFxCanvas.width !== w || textFxCanvas.height !== h) {
    textFxCanvas.width = w
    textFxCanvas.height = h
  }
  return textFxCanvas
}

export function drawTextClip(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  clip: TextClip,
  currentTime?: number,
) {
  const activeSegment =
    clip.captionSegments && clip.captionSegments.length > 0
      ? resolveCaptionSegmentAtTime(clip, currentTime ?? clip.timelineStart)
      : null
  const effectiveText = activeSegment ? activeSegment.segment.text : clip.text
  const effectiveCharColors = activeSegment
    ? activeSegment.segment.charColors
    : clip.charColors
  if (!effectiveText && !clip.isTimer && !clip.isCounter) return
  const unitScale = Math.min(width, height) / 1080
  const fontSize = Math.max(12, clip.fontSize * unitScale)
  const lineHeight = fontSize * 1.25

  ctx.save()
  ctx.font = buildCanvasFontString(clip.fontFamily, clip.fontWeight, fontSize)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  const rawTransition = clip.transition ?? 'none'
  const transition: TextTransitionType =
    (rawTransition as string) === 'blur-in' ? 'blur-reveal' : rawTransition

  const transitionOriginTime = activeSegment
    ? activeSegment.segmentStartSec
    : clip.timelineStart

  const tState =
    transition !== 'none' && currentTime !== undefined
      ? computeTextTransitionState({
          transition,
          transitionDuration: clip.transitionDuration,
          transitionEndBehavior: clip.transitionEndBehavior,
          fadeOutStart: clip.fadeOutStart,
          fadeOutDuration: clip.fadeOutDuration,
          elapsed: Math.max(0, currentTime - transitionOriginTime),
        })
      : null

  if (tState && tState.alpha <= 0.005) {
    ctx.restore()
    return
  }

  const counterState = clip.isCounter
    ? resolveCounterStateAtTime(clip, currentTime ?? clip.timelineStart)
    : null

  let displayText = clip.isTimer
    ? (() => {
        const elapsed = resolveTimerElapsedSec(
          clip,
          currentTime ?? clip.timelineStart,
        )
        const timerStr = formatStopwatchTime(elapsed)
        if (effectiveText.includes('00:00.00')) {
          return effectiveText.replace('00:00.00', timerStr)
        }
        return effectiveText || timerStr
      })()
    : counterState
      ? formatCounterDisplayText(effectiveText, counterState.value)
      : effectiveText

  if (!clip.isCounter && transition === 'number-counter' && tState) {
    displayText = formatNumberCounterText(displayText, tState.revealProgress)
  }

  const lines = displayText.split('\n')
  const isWordRotator = transition === 'word-rotator' && tState !== null
  const effectiveLineCount = isWordRotator ? 1 : lines.length
  const totalHeight = effectiveLineCount * lineHeight
  const safe = getSafeZoneRect(
    width,
    height,
    height > width ? '9:16' : '16:9',
  )
  const padY = clip.backgroundColor ? fontSize * 0.28 : 0

  const letterSpacingPx = tState ? tState.letterSpacingFactor * fontSize : 0
  const useTabularDigits = Boolean(
    clip.isTimer ||
      clip.isCounter ||
      (transition === 'number-counter' && tState !== null),
  )
  const isPerCharTransition =
    tState !== null &&
    (transition === 'typewriter' ||
      transition === 'split-letters' ||
      transition === 'blur-reveal' ||
      transition === 'flip-3d' ||
      transition === 'wave')
  const useFastLineDraw =
    !useTabularDigits &&
    !isPerCharTransition &&
    Math.abs(letterSpacingPx) < 0.05 &&
    Object.keys(effectiveCharColors).length === 0

  // Measure each line first so 9-grid and background box stay exact
  const digitAdvance = useTabularDigits ? ctx.measureText('8').width : 0
  const lineCharsList = lines.map((line) => Array.from(line))
  const lineOffsets: number[] = []
  {
    let accOffset = 0
    for (const line of lines) {
      lineOffsets.push(accOffset)
      accOffset += line.length + 1
    }
  }
  const lineWidths = lines.map((line, lineIdx) => {
    if (useFastLineDraw) {
      return ctx.measureText(line).width
    }
    const chars = lineCharsList[lineIdx]
    let w = 0
    for (let idx = 0; idx < chars.length; idx++) {
      const ch = chars[idx]
      w +=
        useTabularDigits && ch >= '0' && ch <= '9'
          ? digitAdvance
          : ctx.measureText(ch).width
      if (idx < chars.length - 1) {
        w += letterSpacingPx
      }
    }
    return w
  })
  const maxLineWidth = Math.max(0, ...lineWidths)

  const halfBlockH = totalHeight / 2 + padY
  const minCenterY = safe.y + halfBlockH
  const maxCenterY = safe.y + safe.h - halfBlockH
  let anchorY =
    minCenterY <= maxCenterY
      ? Math.max(minCenterY, Math.min(maxCenterY, clip.y * height))
      : safe.y + safe.h / 2

  let anchorX = clip.x * width
  const baseAlpha = tState ? tState.alpha : 1

  if (tState) {
    if (baseAlpha < 1) {
      ctx.globalAlpha = baseAlpha
    }

    let centerX = anchorX
    if (clip.align === 'left') centerX = anchorX + maxLineWidth / 2
    if (clip.align === 'right') centerX = anchorX - maxLineWidth / 2

    if (clip.transitionStartPos || clip.transitionEndPos) {
      const startCenter = clip.transitionStartPos
        ? getSafeGridCenter(
            clip.transitionStartPos,
            safe,
            maxLineWidth,
            totalHeight + padY * 2,
          )
        : { cx: centerX, cy: anchorY }
      const endCenter = clip.transitionEndPos
        ? getSafeGridCenter(
            clip.transitionEndPos,
            safe,
            maxLineWidth,
            totalHeight + padY * 2,
          )
        : { cx: centerX, cy: anchorY }
      centerX = startCenter.cx + (endCenter.cx - startCenter.cx) * tState.eased
      anchorY = startCenter.cy + (endCenter.cy - startCenter.cy) * tState.eased
      anchorX =
        clip.align === 'left'
          ? centerX - maxLineWidth / 2
          : clip.align === 'right'
            ? centerX + maxLineWidth / 2
            : centerX
    }

    const shakeX = tState.offsetXFactor * fontSize
    const shakeY = tState.offsetYFactor * fontSize

    ctx.translate(centerX + shakeX, anchorY + shakeY)
    if (tState.rotationRad !== 0) {
      ctx.rotate(tState.rotationRad)
    }
    if (tState.scale !== 1) {
      ctx.scale(tState.scale, tState.scale)
    }
    ctx.translate(-centerX, -anchorY)

    if (tState.wipeProgress < 0.999) {
      const bgPadX = clip.backgroundColor ? fontSize * 0.45 : 0
      const bgPadY = clip.backgroundColor ? fontSize * 0.28 : 0
      const strokePad = Math.max(
        fontSize * 0.35,
        clip.strokeWidth * unitScale * 2 + 8,
      )
      let blockLeft = anchorX - maxLineWidth / 2 - bgPadX - strokePad
      if (clip.align === 'left') blockLeft = anchorX - bgPadX - strokePad
      if (clip.align === 'right') {
        blockLeft = anchorX - maxLineWidth - bgPadX - strokePad
      }
      const blockW = maxLineWidth + (bgPadX + strokePad) * 2
      const blockTop = anchorY - totalHeight / 2 - bgPadY - strokePad
      const blockH = totalHeight + (bgPadY + strokePad) * 2
      ctx.beginPath()
      ctx.rect(blockLeft, blockTop, Math.max(0, blockW * tState.wipeProgress), blockH)
      ctx.clip()
    }

    const blurPx = tState.blurFactor * fontSize
    if (blurPx > 0.2) {
      ctx.filter = `blur(${blurPx.toFixed(1)}px)`
    }
  }

  const startY = anchorY - totalHeight / 2 + lineHeight / 2
  const getLineStartX = (lineW: number) => {
    if (clip.align === 'left') return anchorX
    if (clip.align === 'right') return anchorX - lineW
    return anchorX - lineW / 2
  }
  const blockCenterX =
    clip.align === 'left'
      ? anchorX + maxLineWidth / 2
      : clip.align === 'right'
        ? anchorX - maxLineWidth / 2
        : anchorX

  const drawSingleLineText = (
    lineStr: string,
    drawXStart: number,
    drawY: number,
    charOffsetBase: number,
    lineAlpha: number,
  ) => {
    if (lineAlpha <= 0.01) return
    ctx.save()
    ctx.globalAlpha = lineAlpha
    const chars = Array.from(lineStr)
    if (
      !useTabularDigits &&
      Math.abs(letterSpacingPx) < 0.05 &&
      Object.keys(clip.charColors).length === 0
    ) {
      if (clip.strokeWidth > 0) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = clip.strokeWidth * unitScale * 2
        ctx.strokeStyle = clip.strokeColor || '#000000'
        ctx.strokeText(lineStr, drawXStart, drawY)
      }
      ctx.fillStyle = clip.defaultColor
      ctx.fillText(lineStr, drawXStart, drawY)
      ctx.restore()
      return
    }
    let cursorX = drawXStart
    let gIdx = charOffsetBase
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      const rawW = ctx.measureText(ch).width
      const isTD = useTabularDigits && ch >= '0' && ch <= '9'
      const chW = isTD ? digitAdvance : rawW
      const drawX = isTD ? cursorX + (digitAdvance - rawW) / 2 : cursorX
      if (clip.strokeWidth > 0) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = clip.strokeWidth * unitScale * 2
        ctx.strokeStyle = clip.strokeColor || '#000000'
        ctx.strokeText(ch, drawX, drawY)
      }
      ctx.fillStyle = effectiveCharColors[gIdx] ?? clip.defaultColor
      ctx.fillText(ch, drawX, drawY)
      cursorX += chW + (i < chars.length - 1 ? letterSpacingPx : 0)
      gIdx += ch.length
    }
    ctx.restore()
  }

  const measureLineStrWidth = (lineStr: string) => {
    const chars = Array.from(lineStr)
    let w = 0
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      w +=
        useTabularDigits && ch >= '0' && ch <= '9'
          ? digitAdvance
          : ctx.measureText(ch).width
      if (i < chars.length - 1) w += letterSpacingPx
    }
    return w
  }

  const stepEffect = clip.counterStepEffect ?? 'pop'
  const stepAnimDur = counterState
    ? Math.min(0.28, counterState.stepDurationSec * 0.65)
    : 0
  const hasCounterStepAnim =
    Boolean(counterState && currentTime !== undefined && stepEffect !== 'none') &&
    (counterState?.stepElapsedSec ?? 999) < stepAnimDur

  if (clip.backgroundColor) {
    const bgPadX = fontSize * 0.45
    const bgPadY = fontSize * 0.28
    let boxX = anchorX - maxLineWidth / 2 - bgPadX
    if (clip.align === 'left') boxX = anchorX - bgPadX
    if (clip.align === 'right') boxX = anchorX - maxLineWidth - bgPadX
    const boxY = anchorY - totalHeight / 2 - bgPadY
    ctx.fillStyle = clip.backgroundColor
    ctx.beginPath()
    ctx.roundRect(
      boxX,
      boxY,
      maxLineWidth + bgPadX * 2,
      totalHeight + bgPadY * 2,
      fontSize * 0.22,
    )
    ctx.fill()
  }

  // Marker Highlight behind text
  if (transition === 'marker-highlight') {
    const revealP = tState ? tState.revealProgress : 1
    const markerRgb = parseHexRgb(clip.transitionAccentColor || '#facc15') ?? [
      250, 204, 21,
    ]
    const padX = fontSize * 0.18
    const skewX = fontSize * 0.1
    const topOff = fontSize * 0.44
    const botOff = fontSize * 0.46
    ctx.save()
    ctx.fillStyle = `rgba(${markerRgb[0]}, ${markerRgb[1]}, ${markerRgb[2]}, 0.56)`
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const lineW = lineWidths[lineIdx]
      if (lineW <= 0) continue
      const lp = clamp01(revealP * lines.length - lineIdx)
      if (lp <= 0.005) continue
      const le = 1 - Math.pow(1 - lp, 2)
      const lx = getLineStartX(lineW) - padX
      const rx = lx + (lineW + padX * 2) * le
      const ly = startY + lineIdx * lineHeight
      ctx.beginPath()
      ctx.moveTo(lx + skewX * 0.5, ly - topOff)
      ctx.lineTo(rx + skewX * 0.5, ly - topOff)
      ctx.lineTo(rx - skewX * 0.5, ly + botOff)
      ctx.lineTo(lx - skewX * 0.5, ly + botOff)
      ctx.closePath()
      ctx.fill()
    }
    ctx.restore()
  }

  // Counter per-step animation (applied cleanly to text/number layer)
  if (hasCounterStepAnim && counterState && stepEffect === 'slide-up') {
    const sp = clamp01(counterState.stepElapsedSec / Math.max(0.04, stepAnimDur))
    const se = 1 - Math.pow(1 - sp, 3)
    const padX = Math.max(fontSize * 0.5, clip.strokeWidth * unitScale * 2 + 12)
    let clipLeft = anchorX - maxLineWidth / 2 - padX
    if (clip.align === 'left') clipLeft = anchorX - padX
    if (clip.align === 'right') clipLeft = anchorX - maxLineWidth - padX
    const clipW = Math.max(maxLineWidth, fontSize * 2) + padX * 2
    const clipTop = anchorY - totalHeight * 0.78
    const clipH = totalHeight * 1.56

    ctx.save()
    ctx.beginPath()
    ctx.rect(clipLeft, clipTop, clipW, clipH)
    ctx.clip()

    if (counterState.prevValue !== null && sp < 0.99) {
      const prevLines = formatCounterDisplayText(
        effectiveText,
        counterState.prevValue,
      ).split('\n')
      let prevOffset = 0
      const outYShift = -fontSize * 0.65 * se
      for (let idx = 0; idx < prevLines.length; idx++) {
        const pl = prevLines[idx]
        const pw = measureLineStrWidth(pl)
        const ly = startY + idx * lineHeight + outYShift
        drawSingleLineText(
          pl,
          getLineStartX(pw),
          ly,
          prevOffset,
          baseAlpha * (1 - se),
        )
        prevOffset += pl.length + 1
      }
    }

    const inYShift = fontSize * 0.65 * (1 - se)
    for (let idx = 0; idx < lines.length; idx++) {
      const ly = startY + idx * lineHeight + inYShift
      drawSingleLineText(
        lines[idx],
        getLineStartX(lineWidths[idx]),
        ly,
        lineOffsets[idx],
        baseAlpha * se,
      )
    }

    ctx.restore()
    ctx.restore()
    return
  }

  let effectiveBaseAlpha = baseAlpha
  if (hasCounterStepAnim && counterState) {
    const sp = clamp01(counterState.stepElapsedSec / Math.max(0.04, stepAnimDur))
    const se = 1 - Math.pow(1 - sp, 3)
    let sScaleX = 1
    let sScaleY = 1
    let sSkewX = 0
    let sRot = 0
    let sDx = 0
    let sDy = 0
    let sBlurPx = 0

    if (stepEffect === 'pop') {
      const sc = 1 + 0.34 * Math.sin(sp * Math.PI) * (1 - sp * 0.35)
      sScaleX = sc
      sScaleY = sc
    } else if (stepEffect === 'slam') {
      if (sp < 0.45) {
        const lp = sp / 0.45
        const sc = 1.85 - 0.85 * (lp * lp)
        sScaleX = sc
        sScaleY = sc
      } else {
        const shakeP = (sp - 0.45) / 0.55
        const decay = 1 - shakeP
        sDx = Math.sin(shakeP * Math.PI * 4) * fontSize * 0.14 * decay
        sDy = Math.cos(shakeP * Math.PI * 4) * fontSize * 0.1 * decay
      }
    } else if (stepEffect === 'flip-3d') {
      const theta = (1 - se) * (Math.PI * 0.5)
      sScaleY = Math.max(0.05, Math.cos(theta))
      sSkewX = Math.sin(theta) * 0.22
      effectiveBaseAlpha = baseAlpha * Math.min(1, sp * 2.5)
    } else if (stepEffect === 'blur-reveal') {
      sBlurPx = Math.round((fontSize * 0.22 * (1 - se)) / 2) * 2
      effectiveBaseAlpha = baseAlpha * Math.min(1, sp * 2)
    } else if (stepEffect === 'tilt') {
      sRot = (-10 * (1 - se) * Math.PI) / 180
      const sc = 1.22 - 0.22 * se
      sScaleX = sc
      sScaleY = sc
    }

    if (effectiveBaseAlpha !== baseAlpha) {
      ctx.globalAlpha = effectiveBaseAlpha
    }
    if (sBlurPx >= 2) {
      ctx.filter =
        ctx.filter && ctx.filter !== 'none'
          ? `${ctx.filter} blur(${sBlurPx}px)`
          : `blur(${sBlurPx}px)`
    }
    ctx.translate(blockCenterX + sDx, anchorY + sDy)
    if (sRot !== 0) ctx.rotate(sRot)
    if (sScaleX !== 1 || sScaleY !== 1 || sSkewX !== 0) {
      ctx.transform(sScaleX, 0, sSkewX, sScaleY, 0, 0)
    }
    ctx.translate(-blockCenterX, -anchorY)
  }

  if (isWordRotator && tState) {
    const padX = Math.max(fontSize * 0.5, clip.strokeWidth * unitScale * 2 + 12)
    let clipLeft = anchorX - maxLineWidth / 2 - padX
    if (clip.align === 'left') clipLeft = anchorX - padX
    if (clip.align === 'right') clipLeft = anchorX - maxLineWidth - padX
    const clipW = maxLineWidth + padX * 2
    const clipTop = anchorY - lineHeight * 0.72
    const clipH = lineHeight * 1.44

    ctx.save()
    ctx.beginPath()
    ctx.rect(clipLeft, clipTop, clipW, clipH)
    ctx.clip()

    const drawRotatorLine = (lineIdx: number, drawY: number, lineAlpha: number) => {
      if (lineAlpha <= 0.01) return
      const line = lines[lineIdx]
      const lineW = lineWidths[lineIdx]
      const cursorStart = getLineStartX(lineW)
      ctx.save()
      ctx.globalAlpha = baseAlpha * lineAlpha
      if (useFastLineDraw) {
        if (clip.strokeWidth > 0) {
          ctx.lineJoin = 'round'
          ctx.miterLimit = 2
          ctx.lineWidth = clip.strokeWidth * unitScale * 2
          ctx.strokeStyle = clip.strokeColor || '#000000'
          ctx.strokeText(line, cursorStart, drawY)
        }
        ctx.fillStyle = clip.defaultColor
        ctx.fillText(line, cursorStart, drawY)
      } else {
        const chars = lineCharsList[lineIdx]
        let cursorX = cursorStart
        let gIdx = lineOffsets[lineIdx]
        for (let i = 0; i < chars.length; i++) {
          const ch = chars[i]
          const rawW = ctx.measureText(ch).width
          const isTD = useTabularDigits && ch >= '0' && ch <= '9'
          const chW = isTD ? digitAdvance : rawW
          const drawX = isTD ? cursorX + (digitAdvance - rawW) / 2 : cursorX
          if (clip.strokeWidth > 0) {
            ctx.lineJoin = 'round'
            ctx.miterLimit = 2
            ctx.lineWidth = clip.strokeWidth * unitScale * 2
            ctx.strokeStyle = clip.strokeColor || '#000000'
            ctx.strokeText(ch, drawX, drawY)
          }
          ctx.fillStyle = effectiveCharColors[gIdx] ?? clip.defaultColor
          ctx.fillText(ch, drawX, drawY)
          cursorX += chW + (i < chars.length - 1 ? letterSpacingPx : 0)
          gIdx += ch.length
        }
      }
      ctx.restore()
    }

    const rp = tState.revealProgress
    const totalWords = lines.length
    if (totalWords <= 1) {
      const enterE = 1 - Math.pow(1 - clamp01(rp / 0.5), 3)
      drawRotatorLine(
        0,
        anchorY + lineHeight * 0.72 * (1 - enterE),
        Math.min(1, rp * 4),
      )
    } else if (rp >= 0.999) {
      drawRotatorLine(totalWords - 1, anchorY, 1)
    } else {
      const scaled = rp * totalWords
      const currIdx = Math.min(totalWords - 1, Math.floor(scaled))
      const localT = scaled - currIdx
      if (currIdx >= totalWords - 1 || localT < 0.65) {
        drawRotatorLine(currIdx, anchorY, 1)
      } else {
        const swapP = (localT - 0.65) / 0.35
        const swapE = swapP * swapP * (3 - 2 * swapP)
        drawRotatorLine(currIdx, anchorY - lineHeight * 0.85 * swapE, 1 - swapE)
        drawRotatorLine(
          currIdx + 1,
          anchorY + lineHeight * 0.85 * (1 - swapE),
          swapE,
        )
      }
    }

    ctx.restore()
    ctx.restore()
    return
  }

  const totalVisibleChars = lineCharsList.reduce(
    (sum, chars) => sum + chars.length,
    0,
  )
  const revealP = tState ? tState.revealProgress : 1
  const typewriterVisibleCount =
    transition === 'typewriter' && tState
      ? Math.floor(revealP * totalVisibleChars + (revealP >= 0.999 ? 0.5 : 0))
      : totalVisibleChars
  let cursorPos: { x: number; y: number } | null =
    transition === 'typewriter' && tState && typewriterVisibleCount === 0
      ? { x: getLineStartX(lineWidths[0] ?? 0), y: startY }
      : null

  let globalCharIndex = 0
  let seqCharIndex = 0
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx]
    const lineW = lineWidths[lineIdx]
    const y = startY + lineIdx * lineHeight
    const cursorStart = getLineStartX(lineW)

    if (useFastLineDraw) {
      if (clip.strokeWidth > 0) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = clip.strokeWidth * unitScale * 2
        ctx.strokeStyle = clip.strokeColor || '#000000'
        ctx.strokeText(line, cursorStart, y)
      }
      ctx.fillStyle = clip.defaultColor
      ctx.fillText(line, cursorStart, y)
      globalCharIndex += line.length + 1
      seqCharIndex += lineCharsList[lineIdx].length
      continue
    }

    const chars = lineCharsList[lineIdx]
    let cursorX = cursorStart
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]
      const rawW = ctx.measureText(ch).width
      const isTimerDigit = useTabularDigits && ch >= '0' && ch <= '9'
      const chW = isTimerDigit ? digitAdvance : rawW
      const drawX = isTimerDigit ? cursorX + (digitAdvance - rawW) / 2 : cursorX
      const color = effectiveCharColors[globalCharIndex] ?? clip.defaultColor

      if (transition === 'typewriter' && tState) {
        if (seqCharIndex < typewriterVisibleCount) {
          if (clip.strokeWidth > 0) {
            ctx.lineJoin = 'round'
            ctx.miterLimit = 2
            ctx.lineWidth = clip.strokeWidth * unitScale * 2
            ctx.strokeStyle = clip.strokeColor || '#000000'
            ctx.strokeText(ch, drawX, y)
          }
          ctx.fillStyle = color
          ctx.fillText(ch, drawX, y)
          cursorPos = { x: cursorX + chW + fontSize * 0.04, y }
        }
      } else if (isPerCharTransition && tState) {
        let cAlpha = effectiveBaseAlpha
        let dx = 0
        let dy = 0
        let cScaleX = 1
        let cScaleY = 1
        let cSkewX = 0
        let cRot = 0
        let cBlurPx = 0

        if (transition === 'split-letters') {
          const cp = getStaggeredProgress(
            revealP,
            seqCharIndex,
            totalVisibleChars,
            0.55,
          )
          const ce = 1 - Math.pow(1 - cp, 3)
          dx =
            (seqCharIndex - (totalVisibleChars - 1) / 2) *
            (1 - ce) *
            fontSize *
            0.08
          dy = (1 - ce) * fontSize * 0.65
          cScaleX = 0.6 + 0.4 * ce
          cScaleY = cScaleX
          cAlpha = effectiveBaseAlpha * ce
        } else if (transition === 'blur-reveal') {
          const cp = getStaggeredProgress(
            revealP,
            seqCharIndex,
            totalVisibleChars,
            0.6,
          )
          const ce = 1 - Math.pow(1 - cp, 2)
          cAlpha = effectiveBaseAlpha * Math.min(1, cp * 1.6)
          cBlurPx = Math.round((fontSize * 0.28 * (1 - ce)) / 2) * 2
        } else if (transition === 'flip-3d') {
          const cp = getStaggeredProgress(
            revealP,
            seqCharIndex,
            totalVisibleChars,
            0.55,
          )
          const ce = 1 - Math.pow(1 - cp, 3)
          const theta = (1 - ce) * (Math.PI * 0.5)
          cScaleY = Math.max(0.02, Math.cos(theta))
          cSkewX = Math.sin(theta) * 0.24
          dy = -Math.sin(theta) * fontSize * 0.16
          cAlpha = effectiveBaseAlpha * Math.min(1, cp * 2.2)
        } else if (transition === 'wave') {
          if (tState.progress < 1) {
            const damping = Math.pow(1 - tState.progress, 1.3)
            const phase = tState.progress * Math.PI * 4 - seqCharIndex * 0.55
            dy = Math.sin(phase) * fontSize * 0.34 * damping
            cRot = Math.cos(phase) * 0.12 * damping
          }
        }

        if (cAlpha > 0.01) {
          ctx.save()
          ctx.globalAlpha = cAlpha
          if (cBlurPx >= 2) {
            ctx.filter = `blur(${cBlurPx}px)`
          }
          const cx = drawX + chW / 2
          ctx.translate(cx + dx, y + dy)
          if (cRot !== 0) {
            ctx.rotate(cRot)
          }
          if (cScaleX !== 1 || cScaleY !== 1 || cSkewX !== 0) {
            ctx.transform(cScaleX, 0, cSkewX, cScaleY, 0, 0)
          }
          ctx.translate(-cx, -y)

          if (clip.strokeWidth > 0) {
            ctx.lineJoin = 'round'
            ctx.miterLimit = 2
            ctx.lineWidth = clip.strokeWidth * unitScale * 2
            ctx.strokeStyle = clip.strokeColor || '#000000'
            ctx.strokeText(ch, drawX, y)
          }
          ctx.fillStyle = color
          ctx.fillText(ch, drawX, y)
          ctx.restore()
        }
      } else {
        if (clip.strokeWidth > 0) {
          ctx.lineJoin = 'round'
          ctx.miterLimit = 2
          ctx.lineWidth = clip.strokeWidth * unitScale * 2
          ctx.strokeStyle = clip.strokeColor || '#000000'
          ctx.strokeText(ch, drawX, y)
        }

        ctx.fillStyle = color
        ctx.fillText(ch, drawX, y)
      }

      cursorX += chW + (i < chars.length - 1 ? letterSpacingPx : 0)
      globalCharIndex += ch.length
      seqCharIndex++
    }
    // Account for '\n' character index
    globalCharIndex++
  }

  // Typewriter blinking cursor
  if (
    transition === 'typewriter' &&
    tState &&
    revealP < 0.999 &&
    cursorPos !== null &&
    (Math.floor(tState.elapsed * 5) % 2 === 0 || revealP > 0)
  ) {
    const caretW = Math.max(2, fontSize * 0.07)
    const caretH = fontSize * 0.92
    ctx.save()
    ctx.fillStyle = clip.defaultColor || '#ffffff'
    ctx.fillRect(cursorPos.x, cursorPos.y - caretH / 2, caretW, caretH)
    ctx.restore()
  }

  // Underline Draw below each line
  if (transition === 'underline-draw') {
    const ulColor = clip.transitionAccentColor || '#38bdf8'
    const ulWidth = Math.max(3, fontSize * 0.085)
    ctx.save()
    ctx.lineCap = 'round'
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const lineW = lineWidths[lineIdx]
      if (lineW <= 0) continue
      const lp = clamp01(revealP * lines.length - lineIdx)
      if (lp <= 0.005) continue
      const le = 1 - Math.pow(1 - lp, 2)
      const lx = getLineStartX(lineW)
      const rx = lx + lineW * le
      const uY = startY + lineIdx * lineHeight + fontSize * 0.54
      if (clip.strokeWidth > 0) {
        ctx.beginPath()
        ctx.lineWidth = ulWidth + clip.strokeWidth * unitScale
        ctx.strokeStyle = clip.strokeColor || '#000000'
        ctx.moveTo(lx, uY)
        ctx.lineTo(rx, uY)
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.lineWidth = ulWidth
      ctx.strokeStyle = ulColor
      ctx.moveTo(lx, uY)
      ctx.lineTo(rx, uY)
      ctx.stroke()
    }
    ctx.restore()
  }

  // Gradient Sweep highlight pass across rendered glyph fills
  if (transition === 'gradient-sweep' && tState && tState.progress < 0.999) {
    const transDur = clip.transitionDuration ?? DEFAULT_TRANSITION_DURATION
    const sweepEnd =
      tState.isFadeOut && (clip.fadeOutStart ?? 0) < transDur * 0.65 ? 0.75 : 1.0
    const sp = clamp01(tState.progress / sweepEnd)
    if (sp > 0.001 && sp < 0.999 && maxLineWidth > 0) {
      const pad = Math.max(fontSize * 0.4, clip.strokeWidth * unitScale * 2 + 8)
      let blockLeft = anchorX - maxLineWidth / 2 - pad
      if (clip.align === 'left') blockLeft = anchorX - pad
      if (clip.align === 'right') blockLeft = anchorX - maxLineWidth - pad
      const blockTop = anchorY - totalHeight / 2 - pad
      const patchW = Math.max(1, Math.ceil(maxLineWidth + pad * 2))
      const patchH = Math.max(1, Math.ceil(totalHeight + pad * 2))
      const fxCanvas = getTextFxCanvas(patchW, patchH)
      const fxCtx = fxCanvas?.getContext('2d')
      if (fxCanvas && fxCtx) {
        fxCtx.clearRect(0, 0, patchW, patchH)
        fxCtx.save()
        fxCtx.font = ctx.font
        fxCtx.textAlign = 'left'
        fxCtx.textBaseline = 'middle'
        fxCtx.fillStyle = '#ffffff'
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          const lineW = lineWidths[lineIdx]
          const yLocal = startY - blockTop + lineIdx * lineHeight
          const xLocal = getLineStartX(lineW) - blockLeft
          if (useFastLineDraw) {
            fxCtx.fillText(lines[lineIdx], xLocal, yLocal)
          } else {
            let cx = xLocal
            for (let i = 0; i < lineCharsList[lineIdx].length; i++) {
              const ch = lineCharsList[lineIdx][i]
              const rawW = fxCtx.measureText(ch).width
              const chW =
                useTabularDigits && ch >= '0' && ch <= '9'
                  ? digitAdvance
                  : rawW
              fxCtx.fillText(ch, cx, yLocal)
              cx +=
                chW +
                (i < lineCharsList[lineIdx].length - 1 ? letterSpacingPx : 0)
            }
          }
        }
        fxCtx.globalCompositeOperation = 'source-in'
        const se = 1 - Math.pow(1 - sp, 2)
        const bandW = Math.max(fontSize * 1.6, patchW * 0.3)
        const sweepCenter = -bandW + (patchW + bandW * 2) * se
        const rgb = parseHexRgb(clip.transitionAccentColor || '#ffffff') ?? [
          255, 255, 255,
        ]
        const grad = fxCtx.createLinearGradient(
          sweepCenter - bandW / 2,
          0,
          sweepCenter + bandW / 2,
          patchH * 0.28,
        )
        grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`)
        grad.addColorStop(0.5, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.92)`)
        grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`)
        fxCtx.fillStyle = grad
        fxCtx.fillRect(0, 0, patchW, patchH)
        fxCtx.restore()

        ctx.save()
        ctx.globalAlpha = effectiveBaseAlpha * 0.9
        ctx.drawImage(fxCanvas, blockLeft, blockTop)
        ctx.restore()
      }
    }
  }

  ctx.restore()
}

let maskScratchCanvas: HTMLCanvasElement | null = null
let maskAlphaCanvas: HTMLCanvasElement | null = null
let oofSrcCanvas: HTMLCanvasElement | null = null
let oofPadCanvas: HTMLCanvasElement | null = null
let oofBlurCanvas: HTMLCanvasElement | null = null
let oofMaskCanvas: HTMLCanvasElement | null = null

function ensureSizedCanvas(
  existing: HTMLCanvasElement | null,
  w: number,
  h: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const canvas = existing ?? document.createElement('canvas')
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  return canvas
}

function getScratchCanvas(
  kind: 'patch' | 'alpha',
  w: number,
  h: number,
): HTMLCanvasElement | null {
  if (kind === 'patch') {
    maskScratchCanvas = ensureSizedCanvas(maskScratchCanvas, w, h)
    return maskScratchCanvas
  }
  maskAlphaCanvas = ensureSizedCanvas(maskAlphaCanvas, w, h)
  return maskAlphaCanvas
}

function clampFinite(
  v: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  return Math.max(min, Math.min(max, v))
}

export function normalizeOutOfFocus(
  oof?: Partial<VideoOutOfFocus> | null,
): VideoOutOfFocus {
  return {
    enabled: Boolean(oof?.enabled),
    shape: oof?.shape === 'linear' ? 'linear' : 'radial',
    centerX: clampFinite(oof?.centerX, DEFAULT_OUT_OF_FOCUS.centerX, 0, 1),
    centerY: clampFinite(oof?.centerY, DEFAULT_OUT_OF_FOCUS.centerY, 0, 1),
    radiusX: clampFinite(oof?.radiusX, DEFAULT_OUT_OF_FOCUS.radiusX, 0.05, 0.85),
    radiusY: clampFinite(oof?.radiusY, DEFAULT_OUT_OF_FOCUS.radiusY, 0.05, 0.85),
    feather: clampFinite(oof?.feather, DEFAULT_OUT_OF_FOCUS.feather, 0.05, 0.6),
    rotationDeg: clampFinite(
      oof?.rotationDeg,
      DEFAULT_OUT_OF_FOCUS.rotationDeg,
      -90,
      90,
    ),
    blurPx: clampFinite(oof?.blurPx, DEFAULT_OUT_OF_FOCUS.blurPx, 0, 64),
    vignette: clampFinite(oof?.vignette, DEFAULT_OUT_OF_FOCUS.vignette, 0, 0.6),
  }
}

function fillClampPaddedCanvas(
  srcCanvas: HTMLCanvasElement,
  padCanvas: HTMLCanvasElement,
  sw: number,
  sh: number,
  pad: number,
): CanvasRenderingContext2D | null {
  const pCtx = padCanvas.getContext('2d')
  if (!pCtx) return null
  pCtx.save()
  pCtx.setTransform(1, 0, 0, 1, 0, 0)
  pCtx.globalCompositeOperation = 'source-over'
  pCtx.filter = 'none'
  pCtx.clearRect(0, 0, sw + pad * 2, sh + pad * 2)
  pCtx.drawImage(srcCanvas, pad, pad)
  pCtx.drawImage(srcCanvas, 0, 0, sw, 1, pad, 0, sw, pad)
  pCtx.drawImage(srcCanvas, 0, sh - 1, sw, 1, pad, pad + sh, sw, pad)
  pCtx.drawImage(srcCanvas, 0, 0, 1, sh, 0, pad, pad, sh)
  pCtx.drawImage(srcCanvas, sw - 1, 0, 1, sh, pad + sw, pad, pad, sh)
  pCtx.drawImage(srcCanvas, 0, 0, 1, 1, 0, 0, pad, pad)
  pCtx.drawImage(srcCanvas, sw - 1, 0, 1, 1, pad + sw, 0, pad, pad)
  pCtx.drawImage(srcCanvas, 0, sh - 1, 1, 1, 0, pad + sh, pad, pad)
  pCtx.drawImage(srcCanvas, sw - 1, sh - 1, 1, 1, pad + sw, pad + sh, pad, pad)
  pCtx.restore()
  return pCtx
}

function applyEdgeSafeBlurToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  blurRadius: number,
) {
  if (blurRadius <= 0.05) return
  const pad = Math.min(96, Math.ceil(blurRadius * 2) + 4)
  oofSrcCanvas = ensureSizedCanvas(oofSrcCanvas, width, height)
  oofPadCanvas = ensureSizedCanvas(
    oofPadCanvas,
    width + pad * 2,
    height + pad * 2,
  )
  if (!oofSrcCanvas || !oofPadCanvas) return
  const sCtx = oofSrcCanvas.getContext('2d')
  if (!sCtx) return

  sCtx.save()
  sCtx.setTransform(1, 0, 0, 1, 0, 0)
  sCtx.globalCompositeOperation = 'source-over'
  sCtx.filter = 'none'
  sCtx.clearRect(0, 0, width, height)
  sCtx.drawImage(ctx.canvas, 0, 0, width, height)
  sCtx.restore()

  if (!fillClampPaddedCanvas(oofSrcCanvas, oofPadCanvas, width, height, pad)) {
    return
  }

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
  ctx.clearRect(0, 0, width, height)
  ctx.filter = `blur(${blurRadius.toFixed(2)}px)`
  ctx.drawImage(oofPadCanvas, -pad, -pad)
  ctx.restore()
}

function renderEdgeSafeBlurredFrame(
  videoElement: VideoDrawableSource,
  clip: VideoClip,
  width: number,
  height: number,
  blurRadius: number,
): { canvas: HTMLCanvasElement; sw: number; sh: number } | null {
  const ds = blurRadius >= 6 ? 0.5 : 1
  const sw = Math.max(1, Math.round(width * ds))
  const sh = Math.max(1, Math.round(height * ds))
  const sr = blurRadius * ds
  const pad = Math.min(64, Math.ceil(sr * 1.6) + 4)

  oofSrcCanvas = ensureSizedCanvas(oofSrcCanvas, sw, sh)
  oofPadCanvas = ensureSizedCanvas(oofPadCanvas, sw + pad * 2, sh + pad * 2)
  oofBlurCanvas = ensureSizedCanvas(oofBlurCanvas, sw, sh)
  if (!oofSrcCanvas || !oofPadCanvas || !oofBlurCanvas) return null

  const sCtx = oofSrcCanvas.getContext('2d')
  const bCtx = oofBlurCanvas.getContext('2d')
  if (!sCtx || !bCtx) return null

  sCtx.save()
  sCtx.setTransform(1, 0, 0, 1, 0, 0)
  sCtx.globalCompositeOperation = 'source-over'
  sCtx.filter = 'none'
  sCtx.fillStyle = '#000000'
  sCtx.fillRect(0, 0, sw, sh)
  drawVideoFrame(sCtx, sw, sh, videoElement, clip)
  sCtx.restore()

  // CLAMP_TO_EDGE padding prevents dark vignetting around the frame border when blurring
  if (!fillClampPaddedCanvas(oofSrcCanvas, oofPadCanvas, sw, sh, pad)) {
    return null
  }

  bCtx.save()
  bCtx.setTransform(1, 0, 0, 1, 0, 0)
  bCtx.globalCompositeOperation = 'source-over'
  bCtx.clearRect(0, 0, sw, sh)
  if (sr > 0.05) bCtx.filter = `blur(${sr.toFixed(2)}px)`
  bCtx.drawImage(oofPadCanvas, -pad, -pad)
  bCtx.restore()

  return { canvas: oofBlurCanvas, sw, sh }
}

/**
 * Renders Stage-1 optical depth-of-field / out-of-focus blur (radial or linear tilt-shift)
 * around a sharp focal region, with optional subtle corner vignetting.
 */
export function drawVideoOutOfFocus(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  videoElement: VideoDrawableSource | null,
  clip: VideoClip,
) {
  if (!videoElement || !clip.outOfFocus?.enabled) return
  const oof = normalizeOutOfFocus(clip.outOfFocus)
  const unitScale = Math.min(width, height) / 1080
  const fullBlur = oof.blurPx * unitScale

  const drawMaskedBlurTier = (
    blurR: number,
    tierStart: number,
    tierEnd: number,
  ) => {
    const blurred = renderEdgeSafeBlurredFrame(
      videoElement,
      clip,
      width,
      height,
      blurR,
    )
    if (!blurred) return
    const { canvas: blurCanvas, sw, sh } = blurred
    oofMaskCanvas = ensureSizedCanvas(oofMaskCanvas, sw, sh)
    if (!oofMaskCanvas) return
    const mCtx = oofMaskCanvas.getContext('2d')
    const bCtx = blurCanvas.getContext('2d')
    if (!mCtx || !bCtx) return

    mCtx.save()
    mCtx.setTransform(1, 0, 0, 1, 0, 0)
    mCtx.globalCompositeOperation = 'source-over'
    mCtx.filter = 'none'
    mCtx.clearRect(0, 0, sw, sh)

    const rad = (oof.rotationDeg * Math.PI) / 180
    if (oof.shape === 'radial') {
      const rx = Math.max(4, oof.radiusX * sw)
      const ry = Math.max(4, oof.radiusY * sh)
      const outerMult = 1 + oof.feather * 2.5
      const r0 = Math.max(
        0.01,
        tierStart === 0 ? 0.85 : 1 + (outerMult - 1) * tierStart,
      )
      const r1 = Math.max(r0 + 0.05, 1 + (outerMult - 1) * tierEnd)

      mCtx.translate(oof.centerX * sw, oof.centerY * sh)
      mCtx.rotate(rad)
      mCtx.scale(rx, ry)

      const grad = mCtx.createRadialGradient(0, 0, r0, 0, 0, r1)
      grad.addColorStop(0, 'rgba(255, 255, 255, 0)')
      grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.26)')
      grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.76)')
      grad.addColorStop(1, 'rgba(255, 255, 255, 1)')

      const extent = Math.ceil((sw + sh) / Math.max(4, Math.min(rx, ry))) + 4
      mCtx.fillStyle = grad
      mCtx.fillRect(-extent, -extent, extent * 2, extent * 2)
    } else {
      const bandHalf = Math.max(4, oof.radiusY * sh)
      const featherPx = Math.max(4, oof.feather * sh)
      const innerH = Math.max(
        1,
        tierStart === 0 ? bandHalf * 0.85 : bandHalf + featherPx * tierStart,
      )
      const outerH = Math.max(innerH + 2, bandHalf + featherPx * tierEnd)

      mCtx.translate(oof.centerX * sw, oof.centerY * sh)
      mCtx.rotate(rad)

      const span = Math.max(
        0.01,
        Math.min(0.49, 0.5 - (innerH / outerH) * 0.5),
      )
      const grad = mCtx.createLinearGradient(0, -outerH, 0, outerH)
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)')
      grad.addColorStop(span * 0.3, 'rgba(255, 255, 255, 0.76)')
      grad.addColorStop(span * 0.65, 'rgba(255, 255, 255, 0.26)')
      grad.addColorStop(span, 'rgba(255, 255, 255, 0)')
      grad.addColorStop(1 - span, 'rgba(255, 255, 255, 0)')
      grad.addColorStop(1 - span * 0.65, 'rgba(255, 255, 255, 0.26)')
      grad.addColorStop(1 - span * 0.3, 'rgba(255, 255, 255, 0.76)')
      grad.addColorStop(1, 'rgba(255, 255, 255, 1)')

      const diag = Math.ceil(Math.hypot(sw, sh)) + 4
      mCtx.fillStyle = grad
      mCtx.fillRect(-diag, -diag, diag * 2, diag * 2)
    }
    mCtx.restore()

    bCtx.save()
    bCtx.setTransform(1, 0, 0, 1, 0, 0)
    bCtx.filter = 'none'
    bCtx.globalCompositeOperation = 'destination-in'
    bCtx.drawImage(oofMaskCanvas, 0, 0)
    bCtx.restore()

    ctx.save()
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(blurCanvas, 0, 0, sw, sh, 0, 0, width, height)
    ctx.restore()
  }

  if (fullBlur >= 4) {
    drawMaskedBlurTier(fullBlur * 0.42, 0, 0.65)
    drawMaskedBlurTier(fullBlur, 0.22, 1.0)
  } else if (fullBlur > 0.2) {
    drawMaskedBlurTier(fullBlur, 0, 1.0)
  }

  if (oof.vignette > 0.001) {
    ctx.save()
    const vx = (oof.centerX * 0.5 + 0.25) * width
    const vy = (oof.centerY * 0.5 + 0.25) * height
    const vInner = Math.min(width, height) * 0.35
    const vOuter = Math.max(vInner + 10, Math.hypot(width, height) * 0.62)
    const vGrad = ctx.createRadialGradient(vx, vy, vInner, vx, vy, vOuter)
    vGrad.addColorStop(0, 'rgba(0, 0, 0, 0)')
    vGrad.addColorStop(
      0.55,
      `rgba(0, 0, 0, ${(oof.vignette * 0.25).toFixed(4)})`,
    )
    vGrad.addColorStop(1, `rgba(0, 0, 0, ${oof.vignette.toFixed(4)})`)
    ctx.fillStyle = vGrad
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
  }
}

/**
 * Renders freehand object-removal masks (clean-plate background replacement or blur)
 * onto the target 2D canvas. Works identically on live preview overlay and export canvas.
 */
export function drawVideoMasks(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  videoElement: VideoDrawableSource | null,
  clip: VideoClip,
  cleanPlates?: Map<string, HTMLCanvasElement>,
) {
  const masks = clip.masks
  if (!masks || masks.length === 0) return
  const unitScale = Math.min(width, height) / 1080

  for (const mask of masks) {
    if (mask.points.length < 3) continue
    const feather = Math.max(0, (mask.featherPx ?? 14) * unitScale)
    const blurRadius =
      mask.mode === 'blur' ? Math.max(2, (mask.blurPx ?? 24) * unitScale) : 0

    if (mask.mode === 'blur' && mask.invert) {
      if (!videoElement) continue
      const blurred = renderEdgeSafeBlurredFrame(
        videoElement,
        clip,
        width,
        height,
        blurRadius,
      )
      if (!blurred) continue
      const patchCanvas = getScratchCanvas('patch', width, height)
      const alphaCanvas = getScratchCanvas('alpha', width, height)
      if (!patchCanvas || !alphaCanvas) continue
      const pCtx = patchCanvas.getContext('2d')
      const aCtx = alphaCanvas.getContext('2d')
      if (!pCtx || !aCtx) continue

      aCtx.save()
      aCtx.clearRect(0, 0, width, height)
      aCtx.fillStyle = '#ffffff'
      aCtx.fillRect(0, 0, width, height)
      aCtx.globalCompositeOperation = 'destination-out'
      if (feather > 0) aCtx.filter = `blur(${feather}px)`
      aCtx.beginPath()
      aCtx.moveTo(mask.points[0].x * width, mask.points[0].y * height)
      for (let i = 1; i < mask.points.length; i++) {
        aCtx.lineTo(mask.points[i].x * width, mask.points[i].y * height)
      }
      aCtx.closePath()
      aCtx.fill()
      aCtx.restore()

      pCtx.save()
      pCtx.clearRect(0, 0, width, height)
      pCtx.imageSmoothingEnabled = true
      pCtx.imageSmoothingQuality = 'high'
      pCtx.drawImage(
        blurred.canvas,
        0,
        0,
        blurred.sw,
        blurred.sh,
        0,
        0,
        width,
        height,
      )
      pCtx.globalCompositeOperation = 'destination-in'
      pCtx.drawImage(alphaCanvas, 0, 0)
      pCtx.restore()

      ctx.drawImage(patchCanvas, 0, 0)
      continue
    }

    let minX = width
    let minY = height
    let maxX = 0
    let maxY = 0
    for (const pt of mask.points) {
      const px = pt.x * width
      const py = pt.y * height
      if (px < minX) minX = px
      if (py < minY) minY = py
      if (px > maxX) maxX = px
      if (py > maxY) maxY = py
    }
    const pad = Math.ceil(feather * 2 + blurRadius * 2 + 8)
    const bx = Math.max(0, Math.floor(minX - pad))
    const by = Math.max(0, Math.floor(minY - pad))
    const bx2 = Math.min(width, Math.ceil(maxX + pad))
    const by2 = Math.min(height, Math.ceil(maxY + pad))
    const bw = bx2 - bx
    const bh = by2 - by
    if (bw <= 0 || bh <= 0) continue

    const sourceImage =
      mask.mode === 'blur'
        ? videoElement
        : cleanPlates?.get(
            `${clip.assetId}:${(mask.refSourceTime ?? clip.sourceStart).toFixed(2)}`,
          )
    if (!sourceImage) continue

    const patchCanvas = getScratchCanvas('patch', width, height)
    const alphaCanvas = getScratchCanvas('alpha', width, height)
    if (!patchCanvas || !alphaCanvas) continue
    const pCtx = patchCanvas.getContext('2d')
    const aCtx = alphaCanvas.getContext('2d')
    if (!pCtx || !aCtx) continue

    aCtx.clearRect(bx, by, bw, bh)
    aCtx.save()
    aCtx.beginPath()
    aCtx.rect(bx, by, bw, bh)
    aCtx.clip()
    if (feather > 0) aCtx.filter = `blur(${feather}px)`
    aCtx.fillStyle = '#ffffff'
    aCtx.beginPath()
    aCtx.moveTo(mask.points[0].x * width, mask.points[0].y * height)
    for (let i = 1; i < mask.points.length; i++) {
      aCtx.lineTo(mask.points[i].x * width, mask.points[i].y * height)
    }
    aCtx.closePath()
    aCtx.fill()
    aCtx.restore()

    pCtx.clearRect(bx, by, bw, bh)
    pCtx.save()
    pCtx.beginPath()
    pCtx.rect(bx, by, bw, bh)
    pCtx.clip()
    if (blurRadius > 0) pCtx.filter = `blur(${blurRadius}px)`
    drawVideoFrame(pCtx, width, height, sourceImage, clip)
    pCtx.filter = 'none'
    pCtx.globalCompositeOperation = 'destination-in'
    pCtx.drawImage(alphaCanvas, bx, by, bw, bh, bx, by, bw, bh)
    pCtx.restore()

    ctx.drawImage(patchCanvas, bx, by, bw, bh, bx, by, bw, bh)
  }
}

export function drawSafeZoneGuide(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  aspectRatio: AspectRatio,
) {
  const safe = getSafeZoneRect(width, height, aspectRatio)
  const lw = Math.max(3, Math.min(width, height) * 0.004)
  ctx.save()
  ctx.setLineDash([14, 8])
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)'
  ctx.lineWidth = lw + 2
  ctx.strokeRect(safe.x, safe.y, safe.w, safe.h)

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)'
  ctx.lineWidth = lw
  ctx.strokeRect(safe.x, safe.y, safe.w, safe.h)

  // Naver safe zone: centered square within existing safe zone (green dashed)
  const naver = getNaverSafeZoneRect(width, height, aspectRatio)
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)'
  ctx.lineWidth = lw + 2
  ctx.strokeRect(naver.x, naver.y, naver.w, naver.h)

  ctx.strokeStyle = 'rgba(74, 222, 128, 0.95)'
  ctx.lineWidth = lw
  ctx.strokeRect(naver.x, naver.y, naver.w, naver.h)
  ctx.restore()
}

let incomingTransitionScratchCanvas: HTMLCanvasElement | null = null

function getIncomingTransitionScratch(
  width: number,
  height: number,
): HTMLCanvasElement {
  if (!incomingTransitionScratchCanvas) {
    incomingTransitionScratchCanvas = document.createElement('canvas')
  }
  if (
    incomingTransitionScratchCanvas.width !== width ||
    incomingTransitionScratchCanvas.height !== height
  ) {
    incomingTransitionScratchCanvas.width = width
    incomingTransitionScratchCanvas.height = height
  }
  return incomingTransitionScratchCanvas
}

export function computeFadeTransitionBlackAlpha(progress: number): number {
  const p = Math.max(0, Math.min(1, progress))
  const ease = (t: number) => t * t * (3 - 2 * t)
  if (p < 0.5) {
    return ease(p * 2)
  }
  return 1 - ease((p - 0.5) * 2)
}

export function drawVideoTransitionComposite(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  outgoingFrame: VideoDrawableSource | null,
  incomingFrame: VideoDrawableSource,
  type: Exclude<VideoTransitionType, 'none'>,
  progress: number,
) {
  const p = Math.max(0, Math.min(1, progress))
  const e = p * p * (3 - 2 * p)

  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, width, height)

  switch (type) {
    case 'dissolve': {
      if (outgoingFrame) {
        ctx.drawImage(outgoingFrame, 0, 0, width, height)
      }
      ctx.globalAlpha = e
      ctx.drawImage(incomingFrame, 0, 0, width, height)
      break
    }
    case 'slide-left': {
      if (outgoingFrame) {
        ctx.drawImage(outgoingFrame, -e * width, 0, width, height)
      }
      ctx.drawImage(incomingFrame, (1 - e) * width, 0, width, height)
      break
    }
    case 'slide-right': {
      if (outgoingFrame) {
        ctx.drawImage(outgoingFrame, e * width, 0, width, height)
      }
      ctx.drawImage(incomingFrame, -(1 - e) * width, 0, width, height)
      break
    }
    case 'wipe-left': {
      if (outgoingFrame) {
        ctx.drawImage(outgoingFrame, 0, 0, width, height)
      }
      ctx.save()
      ctx.beginPath()
      ctx.rect(width * (1 - e), 0, width * e, height)
      ctx.clip()
      ctx.drawImage(incomingFrame, 0, 0, width, height)
      ctx.restore()
      break
    }
    case 'wipe-right': {
      if (outgoingFrame) {
        ctx.drawImage(outgoingFrame, 0, 0, width, height)
      }
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, width * e, height)
      ctx.clip()
      ctx.drawImage(incomingFrame, 0, 0, width, height)
      ctx.restore()
      break
    }
    case 'zoom': {
      if (outgoingFrame) {
        ctx.save()
        ctx.globalAlpha = 1 - e
        ctx.translate(width / 2, height / 2)
        const outScale = 1 + 0.18 * e
        ctx.scale(outScale, outScale)
        ctx.drawImage(outgoingFrame, -width / 2, -height / 2, width, height)
        ctx.restore()
      }
      ctx.save()
      ctx.globalAlpha = e
      ctx.translate(width / 2, height / 2)
      const inScale = 0.88 + 0.12 * e
      ctx.scale(inScale, inScale)
      ctx.drawImage(incomingFrame, -width / 2, -height / 2, width, height)
      ctx.restore()
      break
    }
    case 'fade': {
      ctx.drawImage(incomingFrame, 0, 0, width, height)
      const blackAlpha = computeFadeTransitionBlackAlpha(p)
      if (blackAlpha > 0.001) {
        ctx.fillStyle = `rgba(0, 0, 0, ${blackAlpha.toFixed(4)})`
        ctx.fillRect(0, 0, width, height)
      }
      break
    }
  }

  ctx.restore()
}

export function drawVideoLayerWithTransition(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  videoElement: VideoDrawableSource,
  videoClip: VideoClip,
  cleanPlates?: Map<string, HTMLCanvasElement>,
  videoTransition?: VideoTransitionRenderInput | null,
) {
  if (!videoTransition) {
    drawVideoFrame(ctx, width, height, videoElement, videoClip)
    drawVideoOutOfFocus(ctx, width, height, videoElement, videoClip)
    drawVideoMasks(ctx, width, height, videoElement, videoClip, cleanPlates)
    return
  }

  if (videoTransition.type === 'fade') {
    drawVideoFrame(ctx, width, height, videoElement, videoClip)
    drawVideoOutOfFocus(ctx, width, height, videoElement, videoClip)
    drawVideoMasks(ctx, width, height, videoElement, videoClip, cleanPlates)
    const blackAlpha = computeFadeTransitionBlackAlpha(videoTransition.progress)
    if (blackAlpha > 0.001) {
      ctx.save()
      ctx.fillStyle = `rgba(0, 0, 0, ${blackAlpha.toFixed(4)})`
      ctx.fillRect(0, 0, width, height)
      ctx.restore()
    }
    return
  }

  const scratch = getIncomingTransitionScratch(width, height)
  const sCtx = scratch.getContext('2d')
  if (!sCtx) {
    drawVideoFrame(ctx, width, height, videoElement, videoClip)
    drawVideoOutOfFocus(ctx, width, height, videoElement, videoClip)
    drawVideoMasks(ctx, width, height, videoElement, videoClip, cleanPlates)
    return
  }

  sCtx.save()
  sCtx.setTransform(1, 0, 0, 1, 0, 0)
  sCtx.globalAlpha = 1
  sCtx.globalCompositeOperation = 'source-over'
  sCtx.filter = 'none'
  sCtx.fillStyle = '#000000'
  sCtx.fillRect(0, 0, width, height)
  drawVideoFrame(sCtx, width, height, videoElement, videoClip)
  drawVideoOutOfFocus(sCtx, width, height, videoElement, videoClip)
  drawVideoMasks(sCtx, width, height, videoElement, videoClip, cleanPlates)
  sCtx.restore()

  drawVideoTransitionComposite(
    ctx,
    width,
    height,
    videoTransition.outgoingFrame ?? null,
    scratch,
    videoTransition.type,
    videoTransition.progress,
  )
}

export function renderFrame(params: RenderFrameParams) {
  const {
    ctx,
    width,
    height,
    aspectRatio,
    videoElement,
    videoClip,
    activeTexts,
    cleanPlates,
    currentTime,
    showSafeZone,
    videoTransition,
  } = params

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, width, height)

  if (videoElement && videoClip) {
    drawVideoLayerWithTransition(
      ctx,
      width,
      height,
      videoElement,
      videoClip,
      cleanPlates,
      videoTransition,
    )
  }

  for (const textClip of activeTexts) {
    drawTextClip(ctx, width, height, textClip, currentTime)
  }

  if (showSafeZone) {
    drawSafeZoneGuide(ctx, width, height, aspectRatio)
  }

  ctx.restore()
}

function getGridAnchor(
  pos: NineGridPosition,
  safe: { x: number; y: number; w: number; h: number },
): {
  x: number
  y: number
  hAlign: 'left' | 'center' | 'right'
  vAlign: 'top' | 'middle' | 'bottom'
} {
  const [vKey, hKey] = pos.split('-') as [
    'top' | 'middle' | 'bottom',
    'left' | 'center' | 'right' | undefined,
  ]
  // 'center' splits into ['center', undefined]
  const resolvedV: 'top' | 'middle' | 'bottom' =
    pos === 'center' ? 'middle' : vKey
  const resolvedH: 'left' | 'center' | 'right' =
    pos === 'center' ? 'center' : (hKey ?? 'center')

  const x =
    resolvedH === 'left'
      ? safe.x
      : resolvedH === 'right'
        ? safe.x + safe.w
        : safe.x + safe.w / 2

  const y =
    resolvedV === 'top'
      ? safe.y
      : resolvedV === 'bottom'
        ? safe.y + safe.h
        : safe.y + safe.h / 2

  return { x, y, hAlign: resolvedH, vAlign: resolvedV }
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '')
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16)
    const g = parseInt(clean[1] + clean[1], 16)
    const b = parseInt(clean[2] + clean[2], 16)
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null
    return [r, g, b]
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16)
    const g = parseInt(clean.slice(2, 4), 16)
    const b = parseInt(clean.slice(4, 6), 16)
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null
    return [r, g, b]
  }
  return null
}

function rgbToHsl(
  r: number,
  g: number,
  b: number,
): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0)
  } else if (max === gn) {
    h = (bn - rn) / d + 2
  } else {
    h = (rn - gn) / d + 4
  }
  return { h: h * 60, s, l }
}

function applySelectiveColorSplash(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  targetHex: string,
  tolerance = 28,
) {
  const parsed = parseHexRgb(targetHex)
  if (!parsed) return
  const [tr, tg, tb] = parsed
  const targetHsl = rgbToHsl(tr, tg, tb)
  const tol = Math.max(5, Math.min(80, tolerance))
  const tolHue = Math.max(8, tol * 0.9)
  const minSat = Math.max(0.06, targetHsl.s * 0.25)
  const isChromatic = targetHsl.s > 0.12

  const img = ctx.getImageData(0, 0, width, height)
  const data = img.data

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b

    const dr = r - tr
    const dg = g - tg
    const db = b - tb
    const rgbDist = Math.sqrt(dr * dr + dg * dg + db * db) / 4.4
    const rgbScore = rgbDist / Math.max(8, tol)

    let dist = rgbScore
    if (isChromatic) {
      const hsl = rgbToHsl(r, g, b)
      const rawDh = Math.abs(hsl.h - targetHsl.h)
      const dh = rawDh > 180 ? 360 - rawDh : rawDh
      const hueScore = dh / tolHue
      const satPenalty = hsl.s < minSat ? (minSat - hsl.s) / minSat : 0
      const dl = Math.abs(hsl.l - targetHsl.l)
      const lightPenalty = dl > 0.45 ? (dl - 0.45) * 2.5 : 0
      const hslScore = Math.max(
        hueScore,
        hueScore * 0.7 + satPenalty + lightPenalty,
      )
      dist = Math.min(hslScore, rgbScore)
    }

    let keep = 0
    if (dist <= 0.75) {
      keep = 1
    } else if (dist < 1.15) {
      const t = (1.15 - dist) / (1.15 - 0.75)
      keep = t * t * (3 - 2 * t)
    }

    if (keep < 1) {
      data[i] = gray + (r - gray) * keep
      data[i + 1] = gray + (g - gray) * keep
      data[i + 2] = gray + (b - gray) * keep
    }
  }

  ctx.putImageData(img, 0, 0)
}

export function sampleVideoFrameColorHex(
  width: number,
  height: number,
  videoElement: HTMLVideoElement | HTMLCanvasElement | ImageBitmap | null,
  videoClip: VideoClip | null,
  normX: number,
  normY: number,
): string | null {
  if (!videoElement || !videoClip || typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, width, height)
  drawVideoFrame(ctx, width, height, videoElement, videoClip)

  const cx = Math.max(0, Math.min(width - 1, Math.round(normX * width)))
  const cy = Math.max(0, Math.min(height - 1, Math.round(normY * height)))
  const x0 = Math.max(0, cx - 1)
  const y0 = Math.max(0, cy - 1)
  const x1 = Math.min(width - 1, cx + 1)
  const y1 = Math.min(height - 1, cy + 1)
  const sw = x1 - x0 + 1
  const sh = y1 - y0 + 1
  const data = ctx.getImageData(x0, y0, sw, sh).data

  let sr = 0
  let sg = 0
  let sb = 0
  const count = sw * sh
  for (let i = 0; i < data.length; i += 4) {
    sr += data[i]
    sg += data[i + 1]
    sb += data[i + 2]
  }
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v / count)))
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(sr)}${toHex(sg)}${toHex(sb)}`.toUpperCase()
}

export function renderThumbnailFrame(params: {
  ctx: CanvasRenderingContext2D
  width: number
  height: number
  aspectRatio: AspectRatio
  videoElement: VideoDrawableSource | null
  videoClip: VideoClip | null
  activeTexts: TextClip[]
  currentTime?: number
  options: ThumbnailOptions
  showSafeZone?: boolean
  videoTransition?: VideoTransitionRenderInput | null
}) {
  const {
    ctx,
    width,
    height,
    aspectRatio,
    videoElement,
    videoClip,
    activeTexts,
    currentTime,
    options,
    showSafeZone,
    videoTransition,
  } = params

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, width, height)

  if (videoElement && videoClip) {
    const drawThumbVideo = (targetCtx: CanvasRenderingContext2D) => {
      if (videoTransition) {
        drawVideoLayerWithTransition(
          targetCtx,
          width,
          height,
          videoElement,
          videoClip,
          undefined,
          videoTransition,
        )
      } else {
        drawVideoFrame(targetCtx, width, height, videoElement, videoClip)
        drawVideoOutOfFocus(targetCtx, width, height, videoElement, videoClip)
      }
    }
    if (options.grayscaleEnabled) {
      if (options.spotColorEnabled && options.spotColorHex) {
        drawThumbVideo(ctx)
        applySelectiveColorSplash(
          ctx,
          width,
          height,
          options.spotColorHex,
          options.spotColorTolerance ?? 28,
        )
      } else {
        ctx.save()
        ctx.filter = 'grayscale(100%)'
        drawThumbVideo(ctx)
        ctx.restore()
      }
    } else {
      drawThumbVideo(ctx)
    }

    if (options.blurEnabled && (options.blurPx ?? 12) > 0) {
      const unitScale = Math.min(width, height) / 1080
      const blurRadius = Math.max(0, Math.min(64, options.blurPx ?? 12)) * unitScale
      applyEdgeSafeBlurToCanvas(ctx, width, height, blurRadius)
    }
  }

  // Optional Dim (default 20% when checked) — applied only to background video, NOT captions
  if (options.dimEnabled && options.dimPercent > 0) {
    const alpha = Math.max(0, Math.min(0.95, options.dimPercent / 100))
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`
    ctx.fillRect(0, 0, width, height)
  }

  // If NOT replacing text, keep original active timeline captions bright above dim
  if (!options.overrideTextEnabled) {
    for (const textClip of activeTexts) {
      drawTextClip(ctx, width, height, textClip, currentTime)
    }
  }

  // Replacement overlay text
  if (options.overrideTextEnabled && options.overrideText.trim().length > 0) {
    const safe = getSafeZoneRect(width, height, aspectRatio)
    const lines = options.overrideText.split('\n')
    const unitScale = Math.min(width, height) / 1080

    let fontSize: number
    let anchorX: number
    let anchorY: number
    let hAlign: 'left' | 'center' | 'right' = 'center'
    let vAlign: 'top' | 'middle' | 'bottom' = 'middle'

    if (options.placementMode === 'safe-fill') {
      // Binary search largest fontSize that fits inside safe zone
      let low = 24
      let high = Math.floor(Math.min(safe.w, safe.h) * 0.9)
      let best = low

      while (low <= high) {
        const mid = Math.floor((low + high) / 2)
        ctx.font = buildCanvasFontString(options.overrideFontFamily, 700, mid)
        const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width))
        const totalH = lines.length * mid * 1.18
        if (maxW <= safe.w * 0.96 && totalH <= safe.h * 0.94) {
          best = mid
          low = mid + 2
        } else {
          high = mid - 2
        }
      }

      fontSize = best
      anchorX = safe.x + safe.w / 2
      anchorY = safe.y + safe.h / 2
      hAlign = 'center'
      vAlign = 'middle'
    } else {
      fontSize = Math.max(24, options.gridFontSize * unitScale)
      const anchor = getGridAnchor(options.gridPosition, safe)
      anchorX = anchor.x
      anchorY = anchor.y
      hAlign = anchor.hAlign
      vAlign = anchor.vAlign
    }

    const lineHeight = fontSize * 1.18
    const totalHeight = lines.length * lineHeight
    let startY = anchorY - totalHeight / 2 + lineHeight / 2
    if (vAlign === 'top') startY = anchorY + lineHeight / 2
    if (vAlign === 'bottom') startY = anchorY - totalHeight + lineHeight / 2

    ctx.font = buildCanvasFontString(options.overrideFontFamily, 700, fontSize)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.miterLimit = 2
    ctx.lineWidth = Math.max(4, fontSize * 0.1)
    ctx.strokeStyle = options.overrideStrokeColor || '#000000'

    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
    ctx.shadowBlur = fontSize * 0.18
    ctx.shadowOffsetY = fontSize * 0.05

    const defaultColor = options.overrideTextColor || '#FFFFFF'
    const charColors = options.overrideCharColors ?? {}
    let globalCharIndex = 0
    for (let i = 0; i < lines.length; i++) {
      const lineChars = Array.from(lines[i])
      const lineW = lineChars.reduce(
        (acc, ch) => acc + ctx.measureText(ch).width,
        0,
      )
      const y = startY + i * lineHeight
      let cursorX = anchorX - lineW / 2
      if (hAlign === 'left') cursorX = anchorX
      if (hAlign === 'right') cursorX = anchorX - lineW

      for (const ch of lineChars) {
        const chW = ctx.measureText(ch).width
        ctx.strokeText(ch, cursorX, y)
        ctx.fillStyle = charColors[globalCharIndex] ?? defaultColor
        ctx.fillText(ch, cursorX, y)
        cursorX += chW
        globalCharIndex += 1
      }
      globalCharIndex += 1 // '\n'
    }
  }

  if (showSafeZone) {
    drawSafeZoneGuide(ctx, width, height, aspectRatio)
  }

  ctx.restore()
}
