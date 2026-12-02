import {
  DEFAULT_TRANSITION_DURATION,
  type AspectRatio,
  type NineGridPosition,
  type TextClip,
  type TextTransitionType,
  type ThumbnailOptions,
  type VideoClip,
} from './types'

export type VideoDrawableSource =
  | HTMLVideoElement
  | HTMLCanvasElement
  | ImageBitmap
  | VideoFrame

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

  const baseScale =
    clip.fitMode === 'cover'
      ? Math.max(width / srcW, height / srcH)
      : Math.min(width / srcW, height / srcH)

  const finalScale = baseScale * (clip.scale || 1)
  const drawW = srcW * finalScale
  const drawH = srcH * finalScale

  const maxShiftX =
    drawW > width ? (drawW - width) / 2 : width * 0.25
  const maxShiftY =
    drawH > height ? (drawH - height) / 2 : height * 0.25

  const drawX = (width - drawW) / 2 + clip.offsetX * maxShiftX
  const drawY = (height - drawH) / 2 + clip.offsetY * maxShiftY

  ctx.drawImage(source, drawX, drawY, drawW, drawH)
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

export interface TextTransitionState {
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
  elapsed: number
}): TextTransitionState {
  const dur = Math.max(
    0.05,
    params.transitionDuration ?? DEFAULT_TRANSITION_DURATION,
  )
  const elapsed = Math.max(0, params.elapsed)
  const progress = Math.min(1, elapsed / dur)
  const isFadeOut = params.transitionEndBehavior === 'fade-out'

  // 'stay' uses cubic ease-out to settle cleanly; 'fade-out' uses quadratic ease-out so motion remains active until fade completes
  const eased = isFadeOut
    ? 1 - Math.pow(1 - progress, 2)
    : 1 - Math.pow(1 - progress, 3)

  let alpha = 1
  if (isFadeOut) {
    if (elapsed >= dur) {
      alpha = 0
    } else {
      const smoothFade = progress * progress * (3 - 2 * progress)
      alpha = 1 - smoothFade
    }
  }

  let scale = 1
  let rotationRad = 0
  let offsetXFactor = 0
  let offsetYFactor = 0
  let blurFactor = 0
  let letterSpacingFactor = 0
  let wipeProgress = 1

  switch (params.transition) {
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
      const revealEnd = isFadeOut ? 0.65 : 1.0
      const rp = Math.min(1, progress / revealEnd)
      wipeProgress = 1 - Math.pow(1 - rp, 2)
      break
    }
    case 'tracking':
      letterSpacingFactor = isFadeOut
        ? 0.45 * (progress * progress)
        : 0.55 * (1 - eased)
      break
    case 'blur-in':
      if (isFadeOut) {
        if (progress < 0.45) {
          const bp = 1 - progress / 0.45
          blurFactor = 0.28 * bp * bp
        } else if (progress > 0.55) {
          const bp = (progress - 0.55) / 0.45
          blurFactor = 0.34 * bp * bp
        }
      } else {
        blurFactor = 0.32 * (1 - eased)
      }
      break
    case 'tilt': {
      const deg = -8 * (1 - eased)
      rotationRad = (deg * Math.PI) / 180
      scale = 1.25 - 0.25 * eased
      break
    }
  }

  return {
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

export function drawTextClip(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  clip: TextClip,
  currentTime?: number,
) {
  if (!clip.text && !clip.isTimer) return
  const unitScale = Math.min(width, height) / 1080
  const fontSize = Math.max(12, clip.fontSize * unitScale)
  const lineHeight = fontSize * 1.25

  ctx.save()
  ctx.font = `${clip.fontWeight} ${fontSize}px "Inter Variable", "Noto Sans KR", sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  const displayText = clip.isTimer
    ? (() => {
        const elapsed = Math.max(
          0,
          (currentTime ?? clip.timelineStart) - clip.timelineStart,
        )
        const timerStr = formatStopwatchTime(elapsed)
        if (clip.text.includes('00:00.00')) {
          return clip.text.replace('00:00.00', timerStr)
        }
        return clip.text || timerStr
      })()
    : clip.text

  const lines = displayText.split('\n')
  const totalHeight = lines.length * lineHeight
  const safe = getSafeZoneRect(
    width,
    height,
    height > width ? '9:16' : '16:9',
  )
  const padY = clip.backgroundColor ? fontSize * 0.28 : 0

  const transition = clip.transition ?? 'none'
  const tState =
    transition !== 'none' && currentTime !== undefined
      ? computeTextTransitionState({
          transition,
          transitionDuration: clip.transitionDuration,
          transitionEndBehavior: clip.transitionEndBehavior,
          elapsed: Math.max(0, currentTime - clip.timelineStart),
        })
      : null

  if (tState && tState.alpha <= 0.005) {
    ctx.restore()
    return
  }

  const letterSpacingPx = tState ? tState.letterSpacingFactor * fontSize : 0
  const useFastLineDraw =
    !clip.isTimer &&
    Math.abs(letterSpacingPx) < 0.05 &&
    Object.keys(clip.charColors).length === 0

  // Measure each line first so 9-grid and background box stay exact
  const digitAdvance = clip.isTimer ? ctx.measureText('8').width : 0
  const lineWidths = lines.map((line) => {
    if (useFastLineDraw) {
      return ctx.measureText(line).width
    }
    let w = 0
    for (let idx = 0; idx < line.length; idx++) {
      const ch = line[idx]
      w +=
        clip.isTimer && ch >= '0' && ch <= '9'
          ? digitAdvance
          : ctx.measureText(ch).width
      if (idx < line.length - 1) {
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

  if (tState) {
    if (tState.alpha < 1) {
      ctx.globalAlpha = tState.alpha
    }

    let centerX = anchorX
    if (clip.align === 'left') centerX = anchorX + maxLineWidth / 2
    if (clip.align === 'right') centerX = anchorX - maxLineWidth / 2

    if (clip.transitionStartPos || clip.transitionEndPos) {
      const startCenter = getSafeGridCenter(
        clip.transitionStartPos ?? 'center',
        safe,
        maxLineWidth,
        totalHeight + padY * 2,
      )
      const endCenter = getSafeGridCenter(
        clip.transitionEndPos ?? 'center',
        safe,
        maxLineWidth,
        totalHeight + padY * 2,
      )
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

  let globalCharIndex = 0
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx]
    const lineW = lineWidths[lineIdx]
    const y = startY + lineIdx * lineHeight

    let cursorX = anchorX - lineW / 2
    if (clip.align === 'left') cursorX = anchorX
    if (clip.align === 'right') cursorX = anchorX - lineW

    if (useFastLineDraw) {
      if (clip.strokeWidth > 0) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = clip.strokeWidth * unitScale * 2
        ctx.strokeStyle = clip.strokeColor || '#000000'
        ctx.strokeText(line, cursorX, y)
      }
      ctx.fillStyle = clip.defaultColor
      ctx.fillText(line, cursorX, y)
      globalCharIndex += line.length + 1
      continue
    }

    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      const rawW = ctx.measureText(ch).width
      const isTimerDigit = clip.isTimer && ch >= '0' && ch <= '9'
      const chW = isTimerDigit ? digitAdvance : rawW
      const drawX = isTimerDigit ? cursorX + (digitAdvance - rawW) / 2 : cursorX
      const color = clip.charColors[globalCharIndex] ?? clip.defaultColor

      if (clip.strokeWidth > 0) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = clip.strokeWidth * unitScale * 2
        ctx.strokeStyle = clip.strokeColor || '#000000'
        ctx.strokeText(ch, drawX, y)
      }

      ctx.fillStyle = color
      ctx.fillText(ch, drawX, y)

      cursorX += chW + (i < line.length - 1 ? letterSpacingPx : 0)
      globalCharIndex++
    }
    // Account for '\n' character index
    globalCharIndex++
  }

  ctx.restore()
}

let maskScratchCanvas: HTMLCanvasElement | null = null
let maskAlphaCanvas: HTMLCanvasElement | null = null

function getScratchCanvas(
  kind: 'patch' | 'alpha',
  w: number,
  h: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  if (kind === 'patch') {
    if (!maskScratchCanvas) maskScratchCanvas = document.createElement('canvas')
    if (maskScratchCanvas.width !== w || maskScratchCanvas.height !== h) {
      maskScratchCanvas.width = w
      maskScratchCanvas.height = h
    }
    return maskScratchCanvas
  }
  if (!maskAlphaCanvas) maskAlphaCanvas = document.createElement('canvas')
  if (maskAlphaCanvas.width !== w || maskAlphaCanvas.height !== h) {
    maskAlphaCanvas.width = w
    maskAlphaCanvas.height = h
  }
  return maskAlphaCanvas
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
  } = params

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, width, height)

  if (videoElement && videoClip) {
    drawVideoFrame(ctx, width, height, videoElement, videoClip)
    drawVideoMasks(ctx, width, height, videoElement, videoClip, cleanPlates)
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
  } = params

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, width, height)

  if (videoElement && videoClip) {
    if (options.grayscaleEnabled) {
      if (options.spotColorEnabled && options.spotColorHex) {
        drawVideoFrame(ctx, width, height, videoElement, videoClip)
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
        drawVideoFrame(ctx, width, height, videoElement, videoClip)
        ctx.restore()
      }
    } else {
      drawVideoFrame(ctx, width, height, videoElement, videoClip)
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
        ctx.font = `800 ${mid}px "Inter Variable", "Noto Sans KR", sans-serif`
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

    ctx.font = `800 ${fontSize}px "Inter Variable", "Noto Sans KR", sans-serif`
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
