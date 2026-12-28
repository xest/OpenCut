import {
  DEFAULT_TRANSITION_DURATION,
  DEFAULT_VIDEO_TRANSITION_DURATION,
  type CaptionSegment,
  type MusicClip,
  type TextClip,
  type VideoClip,
  type VideoTransitionType,
} from './types'

const MIN_CLIP_DURATION = 0.1

export function getVideoTimelineDuration(clips: VideoClip[]): number {
  if (clips.length === 0) return 0
  return clips.reduce(
    (max, clip) => Math.max(max, clip.timelineStart + clip.duration),
    0,
  )
}

export function getProjectDuration(
  clips: VideoClip[],
  texts: TextClip[],
): number {
  const videoEnd = getVideoTimelineDuration(clips)
  const textEnd = texts.reduce(
    (max, t) => Math.max(max, t.timelineStart + t.duration),
    0,
  )
  return Math.max(videoEnd, textEnd)
}

export function findActiveVideoClip(
  clips: VideoClip[],
  time: number,
): VideoClip | null {
  // Prefer the latest-starting clip if any overlap exists
  let match: VideoClip | null = null
  for (const clip of clips) {
    if (time >= clip.timelineStart && time < clip.timelineStart + clip.duration) {
      if (!match || clip.timelineStart >= match.timelineStart) {
        match = clip
      }
    }
  }
  return match
}

export function findActiveTextClips(
  texts: TextClip[],
  time: number,
): TextClip[] {
  return texts
    .filter((t) => time >= t.timelineStart && time < t.timelineStart + t.duration)
    .sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0))
}

/**
 * Returns the lowest 0-indexed text layer that has no overlapping text clip
 * in the interval [start, start + duration).
 */
export function findFreeTextLayer(
  texts: TextClip[],
  start: number,
  duration: number,
): number {
  const end = start + duration
  let layer = 0
  while (true) {
    const conflict = texts.some((t) => {
      if ((t.layer ?? 0) !== layer) return false
      const tEnd = t.timelineStart + t.duration
      return start < tEnd - 0.001 && end > t.timelineStart + 0.001
    })
    if (!conflict) return layer
    layer += 1
  }
}

/**
 * Trim selected clip's left edge (start) to playheadTime, ripple current and subsequent clips left,
 * and return the new playhead position (the clip's original start).
 */
export function trimClipLeft(
  clips: VideoClip[],
  clipId: string,
  playheadTime: number,
): { clips: VideoClip[]; nextPlayhead: number | null } {
  const target = clips.find((c) => c.id === clipId)
  if (!target) return { clips, nextPlayhead: null }
  const clipEnd = target.timelineStart + target.duration
  if (
    playheadTime <= target.timelineStart ||
    playheadTime >= clipEnd - MIN_CLIP_DURATION
  ) {
    return { clips, nextPlayhead: null }
  }
  const oldStart = target.timelineStart
  const delta = playheadTime - oldStart

  const nextClips = clips.map((clip) => {
    if (clip.id === clipId) {
      return {
        ...clip,
        timelineStart: oldStart,
        sourceStart: clip.sourceStart + delta,
        duration: clip.duration - delta,
      }
    }
    if (clip.timelineStart > oldStart) {
      return {
        ...clip,
        timelineStart: Math.max(0, clip.timelineStart - delta),
      }
    }
    return clip
  })

  return { clips: nextClips, nextPlayhead: oldStart }
}

/**
 * Trim selected clip's right edge (end) to playheadTime and ripple subsequent clips left.
 */
export function trimClipRight(
  clips: VideoClip[],
  clipId: string,
  playheadTime: number,
): VideoClip[] {
  const target = clips.find((c) => c.id === clipId)
  if (!target) return clips
  const clipEnd = target.timelineStart + target.duration
  if (
    playheadTime >= clipEnd ||
    playheadTime <= target.timelineStart + MIN_CLIP_DURATION
  ) {
    return clips
  }
  const trimmedAmount = clipEnd - playheadTime

  return clips.map((clip) => {
    if (clip.id === clipId) {
      return {
        ...clip,
        duration: playheadTime - clip.timelineStart,
      }
    }
    if (clip.timelineStart >= clipEnd - 0.001) {
      return {
        ...clip,
        timelineStart: Math.max(
          playheadTime,
          clip.timelineStart - trimmedAmount,
        ),
      }
    }
    return clip
  })
}

/**
 * Split clip into two independent clips at playheadTime.
 */
export function splitClipAtTime(
  clips: VideoClip[],
  clipId: string,
  playheadTime: number,
  createId: () => string,
): { clips: VideoClip[]; rightId: string | null } {
  const index = clips.findIndex((c) => c.id === clipId)
  if (index === -1) return { clips, rightId: null }

  const clip = clips[index]
  const clipEnd = clip.timelineStart + clip.duration
  if (
    playheadTime <= clip.timelineStart + MIN_CLIP_DURATION ||
    playheadTime >= clipEnd - MIN_CLIP_DURATION
  ) {
    return { clips, rightId: null }
  }

  const leftDuration = playheadTime - clip.timelineStart
  const rightDuration = clipEnd - playheadTime
  const rightId = createId()

  const leftClip: VideoClip = {
    ...clip,
    duration: leftDuration,
  }

  const rightClip: VideoClip = {
    ...clip,
    id: rightId,
    timelineStart: playheadTime,
    sourceStart: clip.sourceStart + leftDuration,
    duration: rightDuration,
    transitionIn: undefined,
    transitionInDuration: undefined,
  }

  const next = [...clips]
  next.splice(index, 1, leftClip, rightClip)
  return { clips: next, rightId }
}

export function splitTextClipAtTime(
  texts: TextClip[],
  clipId: string,
  playheadTime: number,
  createId: () => string,
): { texts: TextClip[]; rightId: string | null } {
  const index = texts.findIndex((t) => t.id === clipId)
  if (index === -1) return { texts, rightId: null }

  const clip = texts[index]
  const clipEnd = clip.timelineStart + clip.duration
  if (
    playheadTime <= clip.timelineStart + MIN_CLIP_DURATION ||
    playheadTime >= clipEnd - MIN_CLIP_DURATION
  ) {
    return { texts, rightId: null }
  }

  const leftDuration = playheadTime - clip.timelineStart
  const rightDuration = clipEnd - playheadTime
  const rightId = createId()

  const leftClip: TextClip = { ...clip, duration: leftDuration }
  const rightClip: TextClip = {
    ...clip,
    id: rightId,
    timelineStart: playheadTime,
    duration: rightDuration,
  }

  const next = [...texts]
  next.splice(index, 1, leftClip, rightClip)
  return { texts: next, rightId }
}

/**
 * Linked ripple trim-left: trims video clip and shifts/trims overlapping or subsequent text clips in sync.
 */
export function trimClipLeftLinked(
  clips: VideoClip[],
  texts: TextClip[],
  clipId: string,
  playheadTime: number,
): { clips: VideoClip[]; texts: TextClip[]; nextPlayhead: number | null } {
  const target = clips.find((c) => c.id === clipId)
  const { clips: nextClips, nextPlayhead } = trimClipLeft(
    clips,
    clipId,
    playheadTime,
  )
  if (!target || nextPlayhead === null) {
    return { clips: nextClips, texts, nextPlayhead }
  }

  const oldStart = target.timelineStart
  const delta = playheadTime - oldStart
  const nextTexts: TextClip[] = []

  for (const t of texts) {
    const tEnd = t.timelineStart + t.duration
    if (tEnd <= oldStart + 0.001) {
      // Strictly before cut clip
      nextTexts.push(t)
    } else if (t.timelineStart < playheadTime - 0.001) {
      if (tEnd <= playheadTime + MIN_CLIP_DURATION) {
        // Entirely inside trimmed-out left region -> drop
        continue
      }
      // Spans across playheadTime -> trim left to align with oldStart
      nextTexts.push({
        ...t,
        timelineStart: oldStart,
        duration: tEnd - playheadTime,
      })
    } else {
      // Starts at or after playheadTime -> ripple left
      nextTexts.push({
        ...t,
        timelineStart: Math.max(oldStart, t.timelineStart - delta),
      })
    }
  }

  return { clips: nextClips, texts: nextTexts, nextPlayhead }
}

/**
 * Linked ripple trim-right: trims video clip and shifts/trims overlapping or subsequent text clips in sync.
 */
export function trimClipRightLinked(
  clips: VideoClip[],
  texts: TextClip[],
  clipId: string,
  playheadTime: number,
): { clips: VideoClip[]; texts: TextClip[] } {
  const target = clips.find((c) => c.id === clipId)
  if (!target) return { clips, texts }
  const oldEnd = target.timelineStart + target.duration
  const nextClips = trimClipRight(clips, clipId, playheadTime)
  if (nextClips === clips) return { clips, texts }

  const trimmedAmount = oldEnd - playheadTime
  const nextTexts: TextClip[] = []

  for (const t of texts) {
    const tEnd = t.timelineStart + t.duration
    if (tEnd <= playheadTime + 0.001) {
      nextTexts.push(t)
    } else if (t.timelineStart < playheadTime - 0.001) {
      // Spans across playheadTime -> clamp end to playheadTime (unless it extends past oldEnd, in which case shorten by trimmedAmount)
      if (tEnd <= oldEnd + 0.001) {
        nextTexts.push({
          ...t,
          duration: Math.max(MIN_CLIP_DURATION, playheadTime - t.timelineStart),
        })
      } else {
        nextTexts.push({
          ...t,
          duration: Math.max(MIN_CLIP_DURATION, t.duration - trimmedAmount),
        })
      }
    } else if (t.timelineStart < oldEnd - 0.001) {
      if (tEnd <= oldEnd + MIN_CLIP_DURATION) {
        // Entirely inside trimmed-out right region -> drop
        continue
      }
      nextTexts.push({
        ...t,
        timelineStart: playheadTime,
        duration: Math.max(MIN_CLIP_DURATION, tEnd - oldEnd),
      })
    } else {
      // Subsequent text clips ripple left
      nextTexts.push({
        ...t,
        timelineStart: Math.max(playheadTime, t.timelineStart - trimmedAmount),
      })
    }
  }

  return { clips: nextClips, texts: nextTexts }
}

/**
 * Remove all gaps between video clips and shift linked text clips by the same delta
 * as the video clip they belong to.
 */
export function removeGapsLinked(
  clips: VideoClip[],
  texts: TextClip[],
): { clips: VideoClip[]; texts: TextClip[] } {
  const sorted = [...clips].sort((a, b) => a.timelineStart - b.timelineStart)
  const deltas: { oldStart: number; oldEnd: number; delta: number }[] = []
  let cursor = 0
  const nextClips = sorted.map((clip) => {
    const delta = cursor - clip.timelineStart
    deltas.push({
      oldStart: clip.timelineStart,
      oldEnd: clip.timelineStart + clip.duration,
      delta,
    })
    const updated: VideoClip = {
      ...clip,
      timelineStart: cursor,
    }
    cursor += clip.duration
    return updated
  })

  const nextTexts = texts.map((t) => {
    const tMid = t.timelineStart + t.duration / 2
    let match = deltas.find(
      (d) => tMid >= d.oldStart - 0.001 && tMid <= d.oldEnd + 0.001,
    )
    if (!match) {
      match = deltas.find(
        (d) =>
          t.timelineStart >= d.oldStart - 0.001 &&
          t.timelineStart < d.oldEnd + 0.001,
      )
    }
    if (!match && deltas.length > 0) {
      // Fallback to nearest preceding video clip
      for (let i = deltas.length - 1; i >= 0; i--) {
        if (t.timelineStart >= deltas[i].oldStart - 0.001) {
          match = deltas[i]
          break
        }
      }
    }
    if (!match) return t
    return {
      ...t,
      timelineStart: Math.max(0, t.timelineStart + match.delta),
    }
  })

  return { clips: nextClips, texts: nextTexts }
}

/**
 * Remove all gaps between video clips by sorting by timelineStart and packing sequentially from 0s.
 */
export function removeGaps(clips: VideoClip[]): VideoClip[] {
  const sorted = [...clips].sort((a, b) => a.timelineStart - b.timelineStart)
  let cursor = 0
  return sorted.map((clip) => {
    const updated: VideoClip = {
      ...clip,
      timelineStart: cursor,
    }
    cursor += clip.duration
    return updated
  })
}

/**
 * Linked ripple extract: removes [rangeStart, rangeEnd] across video clips and linked text clips,
 * splitting clips that span the extracted range and rippling subsequent clips left by the removed duration.
 */
export function extractRangeLinked(
  clips: VideoClip[],
  texts: TextClip[],
  rangeStart: number,
  rangeEnd: number,
  createVideoId: () => string,
): { clips: VideoClip[]; texts: TextClip[]; nextPlayhead: number | null } {
  const start = Math.max(0, Math.min(rangeStart, rangeEnd))
  const end = Math.max(0, Math.max(rangeStart, rangeEnd))
  const cutDur = end - start
  if (cutDur < MIN_CLIP_DURATION) {
    return { clips, texts, nextPlayhead: null }
  }

  const nextClips: VideoClip[] = []
  for (const c of clips) {
    const cStart = c.timelineStart
    const cEnd = cStart + c.duration
    if (cEnd <= start + 0.001) {
      nextClips.push(c)
    } else if (cStart >= end - 0.001) {
      nextClips.push({
        ...c,
        timelineStart: Math.max(start, cStart - cutDur),
      })
    } else if (cStart < start - 0.001 && cEnd > end + 0.001) {
      const leftDur = start - cStart
      const rightDur = cEnd - end
      if (leftDur >= MIN_CLIP_DURATION) {
        nextClips.push({
          ...c,
          duration: leftDur,
        })
      }
      if (rightDur >= MIN_CLIP_DURATION) {
        nextClips.push({
          ...c,
          id: createVideoId(),
          timelineStart: start,
          duration: rightDur,
          sourceStart: c.sourceStart + (end - cStart),
        })
      }
    } else if (cStart < start - 0.001) {
      const leftDur = start - cStart
      if (leftDur >= MIN_CLIP_DURATION) {
        nextClips.push({
          ...c,
          duration: leftDur,
        })
      }
    } else if (cEnd > end + 0.001) {
      const rightDur = cEnd - end
      if (rightDur >= MIN_CLIP_DURATION) {
        nextClips.push({
          ...c,
          timelineStart: start,
          duration: rightDur,
          sourceStart: c.sourceStart + (end - cStart),
        })
      }
    }
    // Else: entirely inside [start, end] -> drop
  }

  const nextTexts: TextClip[] = []
  for (const t of texts) {
    const tStart = t.timelineStart
    const tEnd = tStart + t.duration
    if (tEnd <= start + 0.001) {
      nextTexts.push(t)
    } else if (tStart >= end - 0.001) {
      nextTexts.push({
        ...t,
        timelineStart: Math.max(start, tStart - cutDur),
      })
    } else if (tStart < start - 0.001 && tEnd > end + 0.001) {
      const nextDur = t.duration - cutDur
      if (nextDur >= MIN_CLIP_DURATION) {
        nextTexts.push({
          ...t,
          duration: nextDur,
        })
      }
    } else if (tStart < start - 0.001) {
      const leftDur = start - tStart
      if (leftDur >= MIN_CLIP_DURATION) {
        nextTexts.push({
          ...t,
          duration: leftDur,
        })
      }
    } else if (tEnd > end + 0.001) {
      const rightDur = tEnd - end
      if (rightDur >= MIN_CLIP_DURATION) {
        nextTexts.push({
          ...t,
          timelineStart: start,
          duration: rightDur,
        })
      }
    }
    // Else: entirely inside [start, end] -> drop
  }

  return { clips: nextClips, texts: nextTexts, nextPlayhead: start }
}

/**
 * Compute background music gain at `time` relative to `totalVideoDuration`.
 * Applies automatic fade-in [0, fadeInSec] and fade-out [totalDuration - fadeOutSec, totalDuration].
 */
export function computeMusicGainAtTime(
  music: MusicClip,
  time: number,
  totalVideoDuration: number,
): number {
  if (!music.enabled || totalVideoDuration <= 0) return 0
  if (time < 0 || time > totalVideoDuration) return 0
  if (!music.loop && time > music.sourceDuration) return 0

  let factor = 1
  if (music.fadeInSec > 0 && time < music.fadeInSec) {
    factor = Math.min(factor, Math.max(0, time / music.fadeInSec))
  }
  const fadeOutStart = Math.max(0, totalVideoDuration - music.fadeOutSec)
  if (music.fadeOutSec > 0 && time > fadeOutStart) {
    const remaining = Math.max(0, totalVideoDuration - time)
    factor = Math.min(factor, remaining / music.fadeOutSec)
  }

  return Math.max(0, Math.min(1, music.volume * factor))
}

export function formatTimecode(seconds: number, fps = 30): string {
  const clamped = Math.max(0, seconds)
  const mins = Math.floor(clamped / 60)
  const secs = Math.floor(clamped % 60)
  const frames = Math.floor((clamped % 1) * fps)
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(frames).padStart(2, '0')}`
}

export const TIMELINE_ZOOM_LEVELS = [
  1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 18, 22, 27, 33, 40, 48, 58, 70, 85,
  102, 122, 146, 175, 205, 240,
] as const

export const MIN_TIMELINE_ZOOM = TIMELINE_ZOOM_LEVELS[0]
export const MAX_TIMELINE_ZOOM =
  TIMELINE_ZOOM_LEVELS[TIMELINE_ZOOM_LEVELS.length - 1]

export function clampTimelineZoom(val: number): number {
  if (!Number.isFinite(val)) return MIN_TIMELINE_ZOOM
  return Math.max(MIN_TIMELINE_ZOOM, Math.min(MAX_TIMELINE_ZOOM, val))
}

export function getNearestZoomIndex(pxPerSec: number): number {
  const clamped = clampTimelineZoom(pxPerSec)
  const logVal = Math.log(clamped)
  let bestIdx = 0
  let bestDiff = Infinity
  for (let i = 0; i < TIMELINE_ZOOM_LEVELS.length; i++) {
    const diff = Math.abs(Math.log(TIMELINE_ZOOM_LEVELS[i]) - logVal)
    if (diff < bestDiff) {
      bestDiff = diff
      bestIdx = i
    }
  }
  return bestIdx
}

export function stepTimelineZoom(current: number, direction: 1 | -1): number {
  const clamped = clampTimelineZoom(current)
  if (direction === 1) {
    for (let i = 0; i < TIMELINE_ZOOM_LEVELS.length; i++) {
      if (TIMELINE_ZOOM_LEVELS[i] > clamped + 0.01) {
        return TIMELINE_ZOOM_LEVELS[i]
      }
    }
    return MAX_TIMELINE_ZOOM
  }
  for (let i = TIMELINE_ZOOM_LEVELS.length - 1; i >= 0; i--) {
    if (TIMELINE_ZOOM_LEVELS[i] < clamped - 0.01) {
      return TIMELINE_ZOOM_LEVELS[i]
    }
  }
  return MIN_TIMELINE_ZOOM
}

export const MAX_COUNTER_STEPS = 100

export function getCounterStepValues(start: number, end: number): number[] {
  const s = Number.isFinite(start) ? Math.round(start) : 1
  const e = Number.isFinite(end) ? Math.round(end) : s
  const step = e >= s ? 1 : -1
  const count = Math.min(MAX_COUNTER_STEPS, Math.abs(e - s) + 1)
  return Array.from({ length: count }, (_, i) => s + i * step)
}

export function getCounterBoundaries(
  start: number,
  end: number,
  rawBoundaries?: number[],
): number[] {
  const n = getCounterStepValues(start, end).length
  if (n <= 1) return []
  const expectedLen = n - 1
  if (
    Array.isArray(rawBoundaries) &&
    rawBoundaries.length === expectedLen &&
    rawBoundaries.every((v) => Number.isFinite(v))
  ) {
    const minGap = Math.min(0.005, 0.5 / n)
    const out: number[] = []
    let prev = 0
    for (let i = 0; i < expectedLen; i++) {
      const remaining = expectedLen - 1 - i
      const minVal = prev + minGap
      const maxVal = 1 - (remaining + 1) * minGap
      const clamped = Math.max(minVal, Math.min(maxVal, rawBoundaries[i]))
      out.push(clamped)
      prev = clamped
    }
    return out
  }
  return Array.from({ length: expectedLen }, (_, i) => (i + 1) / n)
}

export function moveCounterBoundary(
  boundaries: number[],
  index: number,
  nextNorm: number,
  minGap = 0.01,
): number[] {
  if (index < 0 || index >= boundaries.length || !Number.isFinite(nextNorm)) {
    return boundaries
  }
  const safeGap = Math.min(minGap, 0.45 / Math.max(1, boundaries.length + 1))
  const prev = index === 0 ? 0 : boundaries[index - 1]
  const next = index === boundaries.length - 1 ? 1 : boundaries[index + 1]
  const clamped = Math.max(prev + safeGap, Math.min(next - safeGap, nextNorm))
  return boundaries.map((b, i) => (i === index ? clamped : b))
}

export function setCounterBoundaryAndRedistributeRest(
  boundaries: number[],
  index: number,
  nextNorm: number,
  minGap = 0.01,
): number[] {
  if (index < 0 || index >= boundaries.length || !Number.isFinite(nextNorm)) {
    return boundaries
  }
  const safeGap = Math.min(minGap, 0.45 / Math.max(1, boundaries.length + 1))
  const remaining = boundaries.length - 1 - index
  const prev = index === 0 ? 0 : boundaries[index - 1]
  const clamped = Math.max(
    prev + safeGap,
    Math.min(1 - (remaining + 1) * safeGap, nextNorm),
  )
  const out = [...boundaries]
  out[index] = clamped
  for (let j = index + 1; j < boundaries.length; j++) {
    out[j] = clamped + ((1 - clamped) * (j - index)) / (remaining + 1)
  }
  return out
}

export function resolveCounterStateAtTime(
  clip: Pick<
    TextClip,
    | 'timelineStart'
    | 'duration'
    | 'counterStart'
    | 'counterEnd'
    | 'counterBoundaries'
  >,
  currentTime: number,
): {
  value: number
  prevValue: number | null
  stepIndex: number
  stepCount: number
  stepElapsedSec: number
  stepDurationSec: number
  boundaries: number[]
  values: number[]
} {
  const start = clip.counterStart ?? 1
  const end = clip.counterEnd ?? 5
  const values = getCounterStepValues(start, end)
  const boundaries = getCounterBoundaries(start, end, clip.counterBoundaries)
  const dur = Math.max(0.05, clip.duration)
  const elapsed = Math.max(0, currentTime - clip.timelineStart)
  const norm = Math.min(0.999999, elapsed / dur)

  let stepIndex = values.length - 1
  for (let i = 0; i < boundaries.length; i++) {
    if (norm < boundaries[i]) {
      stepIndex = i
      break
    }
  }

  const startB = stepIndex === 0 ? 0 : boundaries[stepIndex - 1]
  const endB = stepIndex === values.length - 1 ? 1 : boundaries[stepIndex]
  const stepStartSec = startB * dur
  const stepDurationSec = Math.max(0.01, (endB - startB) * dur)
  const stepElapsedSec = Math.max(0, elapsed - stepStartSec)

  return {
    value: values[stepIndex] ?? start,
    prevValue: stepIndex > 0 ? values[stepIndex - 1] : null,
    stepIndex,
    stepCount: values.length,
    stepElapsedSec,
    stepDurationSec,
    boundaries,
    values,
  }
}

export function formatCounterDisplayText(template: string, value: number): string {
  if (template.includes('{n}')) {
    return template.replace(/\{n\}/g, String(value))
  }
  if (/\d+/.test(template)) {
    return template.replace(/\d+/, String(value))
  }
  if (!template.trim()) {
    return String(value)
  }
  return `${template} ${value}`
}

const MIN_CAPTION_SEGMENT_GAP_SEC = 0.05
const CAPTION_SYNC_EPS = 1e-5

export function getTextLayerLabel(layerIdx: number): string {
  if (layerIdx === 0) return '타이틀'
  if (layerIdx === 1) return '하단 캡션'
  if (layerIdx === 2) return '상단 캡션'
  return `캡션 ${layerIdx + 1}`
}

export function getTitleTransitionEndTime(textClips: TextClip[]): number | null {
  const titleClip = textClips.find((t) => t.defaultRole === 'title')
  if (!titleClip) return null
  if ((titleClip.transition ?? 'none') === 'none') {
    return titleClip.timelineStart
  }
  const transDur = Math.max(
    MIN_CAPTION_SEGMENT_GAP_SEC,
    titleClip.transitionDuration ?? DEFAULT_TRANSITION_DURATION,
  )
  return titleClip.timelineStart + transDur
}

export function getSegmentedCaptionBoundaries(
  segmentCount: number,
  rawBoundaries?: number[],
): number[] {
  if (segmentCount <= 1) return []
  const expectedLen = segmentCount - 1
  if (
    Array.isArray(rawBoundaries) &&
    rawBoundaries.length === expectedLen &&
    rawBoundaries.every((v) => Number.isFinite(v))
  ) {
    const minGap = Math.min(0.005, 0.5 / segmentCount)
    const out: number[] = []
    let prev = 0
    for (let i = 0; i < expectedLen; i++) {
      const remaining = expectedLen - 1 - i
      const minVal = prev + minGap
      const maxVal = 1 - (remaining + 1) * minGap
      const clamped = Math.max(minVal, Math.min(maxVal, rawBoundaries[i]))
      out.push(clamped)
      prev = clamped
    }
    return out
  }
  return Array.from({ length: expectedLen }, (_, i) => (i + 1) / segmentCount)
}

export function resolveCaptionSegmentAtTime(
  clip: Pick<
    TextClip,
    'timelineStart' | 'duration' | 'captionSegments' | 'captionBoundaries'
  >,
  currentTime: number,
): {
  segmentIndex: number
  segmentCount: number
  segment: CaptionSegment
  segmentStartSec: number
  segmentEndSec: number
  segmentDurationSec: number
  boundaries: number[]
} | null {
  const segments = clip.captionSegments
  if (!segments || segments.length === 0) return null
  const segmentCount = segments.length
  const boundaries = getSegmentedCaptionBoundaries(
    segmentCount,
    clip.captionBoundaries,
  )
  const dur = Math.max(MIN_CAPTION_SEGMENT_GAP_SEC, clip.duration)
  const elapsed = Math.max(0, currentTime - clip.timelineStart)
  const norm = Math.min(0.999999, elapsed / dur)

  let segmentIndex = segmentCount - 1
  for (let i = 0; i < boundaries.length; i++) {
    if (norm < boundaries[i]) {
      segmentIndex = i
      break
    }
  }

  const startB = segmentIndex === 0 ? 0 : boundaries[segmentIndex - 1]
  const endB = segmentIndex === segmentCount - 1 ? 1 : boundaries[segmentIndex]
  const segmentStartSec = clip.timelineStart + startB * dur
  const segmentEndSec = clip.timelineStart + endB * dur
  const segmentDurationSec = Math.max(
    MIN_CAPTION_SEGMENT_GAP_SEC,
    segmentEndSec - segmentStartSec,
  )

  return {
    segmentIndex,
    segmentCount,
    segment: segments[segmentIndex],
    segmentStartSec,
    segmentEndSec,
    segmentDurationSec,
    boundaries,
  }
}

function areCharColorsEqual(
  a: Record<number, string>,
  b: Record<number, string>,
): boolean {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const k of aKeys) {
    if (a[Number(k)] !== b[Number(k)]) return false
  }
  return true
}

function areCaptionSegmentsEqual(
  a: CaptionSegment[] | undefined,
  b: CaptionSegment[] | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const sa = a[i]
    const sb = b[i]
    if (
      sa.id !== sb.id ||
      sa.text !== sb.text ||
      sa.linkedVideoClipId !== sb.linkedVideoClipId ||
      sa.manualRightBoundary !== sb.manualRightBoundary ||
      (sa.manualRightOffsetFromVideoStart === undefined) !==
        (sb.manualRightOffsetFromVideoStart === undefined) ||
      (sa.manualRightOffsetFromVideoStart !== undefined &&
        sb.manualRightOffsetFromVideoStart !== undefined &&
        Math.abs(
          sa.manualRightOffsetFromVideoStart -
            sb.manualRightOffsetFromVideoStart,
        ) > CAPTION_SYNC_EPS) ||
      !areCharColorsEqual(sa.charColors, sb.charColors)
    ) {
      return false
    }
  }
  return true
}

function areBoundariesEqual(
  a: number[] | undefined,
  b: number[] | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > CAPTION_SYNC_EPS) return false
  }
  return true
}

function getOverlapDuration(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart))
}

interface CutPoint {
  time: number
  isManual: boolean
  manualAnchorVideoId?: string
  manualOffsetFromVideoStart?: number
}

function syncSegmentedCaptionClipToVideos(
  clip: TextClip,
  videoClips: VideoClip[],
  spanStart: number,
  spanEnd: number,
  createSegmentId: () => string,
  forceResetToVideos: boolean,
): TextClip {
  const safeSpanStart = Math.max(0, spanStart)
  const safeSpanEnd = Math.max(safeSpanStart + MIN_CLIP_DURATION, spanEnd)
  const spanDuration = safeSpanEnd - safeSpanStart
  const sortedVideos = [...videoClips].sort(
    (a, b) => a.timelineStart - b.timelineStart,
  )
  const videoById = new Map(sortedVideos.map((v) => [v.id, v]))

  // Build existing segments and their old absolute time intervals
  const rawSegments: CaptionSegment[] =
    clip.captionSegments && clip.captionSegments.length > 0
      ? clip.captionSegments
      : [
          {
            id: createSegmentId(),
            text: clip.text,
            charColors: { ...clip.charColors },
          },
        ]
  const oldBounds = getSegmentedCaptionBoundaries(
    rawSegments.length,
    clip.captionBoundaries,
  )
  const oldDur = Math.max(MIN_CAPTION_SEGMENT_GAP_SEC, clip.duration)
  const oldIntervals = rawSegments.map((seg, idx) => {
    const sB = idx === 0 ? 0 : oldBounds[idx - 1]
    const eB = idx === rawSegments.length - 1 ? 1 : oldBounds[idx]
    return {
      seg,
      oldStart: clip.timelineStart + sB * oldDur,
      oldEnd: clip.timelineStart + eB * oldDur,
      used: false,
    }
  })

  // Collect manual cuts and overridden video cut pairs when preserving manual edits
  const manualCuts: CutPoint[] = []
  const overriddenVideoPairs = new Set<string>()
  if (!forceResetToVideos) {
    for (let i = 0; i < oldIntervals.length - 1; i++) {
      const left = oldIntervals[i]
      const right = oldIntervals[i + 1]
      if (!left.seg.manualRightBoundary) continue
      const anchorVideo = left.seg.linkedVideoClipId
        ? videoById.get(left.seg.linkedVideoClipId)
        : undefined
      let targetTime = left.oldEnd
      if (
        anchorVideo &&
        typeof left.seg.manualRightOffsetFromVideoStart === 'number'
      ) {
        targetTime =
          anchorVideo.timelineStart + left.seg.manualRightOffsetFromVideoStart
      }
      if (
        left.seg.linkedVideoClipId &&
        right.seg.linkedVideoClipId &&
        left.seg.linkedVideoClipId !== right.seg.linkedVideoClipId
      ) {
        overriddenVideoPairs.add(
          `${left.seg.linkedVideoClipId}->${right.seg.linkedVideoClipId}`,
        )
      }
      if (
        targetTime > safeSpanStart + MIN_CAPTION_SEGMENT_GAP_SEC &&
        targetTime < safeSpanEnd - MIN_CAPTION_SEGMENT_GAP_SEC
      ) {
        manualCuts.push({
          time: targetTime,
          isManual: true,
          manualAnchorVideoId: anchorVideo?.id ?? left.seg.linkedVideoClipId,
          manualOffsetFromVideoStart: anchorVideo
            ? targetTime - anchorVideo.timelineStart
            : left.seg.manualRightOffsetFromVideoStart,
        })
      }
    }
  }

  // Collect unique video boundary cut points strictly inside (safeSpanStart + 0.05, safeSpanEnd - 0.05)
  const rawVideoCutTimes: number[] = []
  for (const v of sortedVideos) {
    rawVideoCutTimes.push(v.timelineStart, v.timelineStart + v.duration)
  }
  rawVideoCutTimes.sort((a, b) => a - b)

  const videoCuts: CutPoint[] = []
  for (const t of rawVideoCutTimes) {
    if (
      t <= safeSpanStart + MIN_CAPTION_SEGMENT_GAP_SEC ||
      t >= safeSpanEnd - MIN_CAPTION_SEGMENT_GAP_SEC
    ) {
      continue
    }
    if (
      videoCuts.length > 0 &&
      Math.abs(videoCuts[videoCuts.length - 1].time - t) <
        MIN_CAPTION_SEGMENT_GAP_SEC
    ) {
      continue
    }
    if (!forceResetToVideos && overriddenVideoPairs.size > 0) {
      const leftVid = findActiveVideoClip(sortedVideos, t - 0.01)?.id
      const rightVid = findActiveVideoClip(sortedVideos, t + 0.01)?.id
      if (
        leftVid &&
        rightVid &&
        leftVid !== rightVid &&
        overriddenVideoPairs.has(`${leftVid}->${rightVid}`)
      ) {
        continue
      }
    }
    videoCuts.push({ time: t, isManual: false })
  }

  // Combine manual & video cuts, preferring manual cuts on near-duplicates
  const combined = [...manualCuts, ...videoCuts].sort((a, b) => {
    if (Math.abs(a.time - b.time) < MIN_CAPTION_SEGMENT_GAP_SEC) {
      return a.isManual === b.isManual ? 0 : a.isManual ? -1 : 1
    }
    return a.time - b.time
  })

  const finalCuts: CutPoint[] = []
  for (const cut of combined) {
    if (
      cut.time <= safeSpanStart + MIN_CAPTION_SEGMENT_GAP_SEC ||
      cut.time >= safeSpanEnd - MIN_CAPTION_SEGMENT_GAP_SEC
    ) {
      continue
    }
    const last = finalCuts[finalCuts.length - 1]
    if (last && Math.abs(last.time - cut.time) < MIN_CAPTION_SEGMENT_GAP_SEC) {
      if (!last.isManual && cut.isManual) {
        finalCuts[finalCuts.length - 1] = cut
      }
      continue
    }
    finalCuts.push(cut)
  }

  // Build final intervals and match existing segment text/colors
  const edgeTimes = [safeSpanStart, ...finalCuts.map((c) => c.time), safeSpanEnd]
  const nextSegments: CaptionSegment[] = []

  for (let i = 0; i < edgeTimes.length - 1; i++) {
    const segStart = edgeTimes[i]
    const segEnd = edgeTimes[i + 1]
    const mid = (segStart + segEnd) / 2
    const coveringVideo = findActiveVideoClip(sortedVideos, mid)
    const coveringVideoId = coveringVideo?.id

    // 1. Unused old segment with matching linkedVideoClipId (max overlap)
    let matchedIdx = -1
    let bestOverlap = -1
    if (coveringVideoId !== undefined) {
      for (let j = 0; j < oldIntervals.length; j++) {
        const cand = oldIntervals[j]
        if (cand.used || cand.seg.linkedVideoClipId !== coveringVideoId) continue
        const ov = getOverlapDuration(
          segStart,
          segEnd,
          cand.oldStart,
          cand.oldEnd,
        )
        if (ov > bestOverlap) {
          bestOverlap = ov
          matchedIdx = j
        }
      }
    }

    // 2. Unused old segment with linkedVideoClipId === undefined that overlaps
    if (matchedIdx === -1) {
      bestOverlap = 0
      for (let j = 0; j < oldIntervals.length; j++) {
        const cand = oldIntervals[j]
        if (cand.used || cand.seg.linkedVideoClipId !== undefined) continue
        const ov = getOverlapDuration(
          segStart,
          segEnd,
          cand.oldStart,
          cand.oldEnd,
        )
        if (ov > bestOverlap) {
          bestOverlap = ov
          matchedIdx = j
        }
      }
    }

    let nextSeg: CaptionSegment
    if (matchedIdx !== -1) {
      oldIntervals[matchedIdx].used = true
      const base = oldIntervals[matchedIdx].seg
      nextSeg = {
        id: base.id,
        text: base.text,
        charColors: base.charColors,
        ...(coveringVideoId !== undefined
          ? { linkedVideoClipId: coveringVideoId }
          : {}),
      }
    } else {
      // 3. Copy text from already-used overlapping old segment (e.g. video clip split)
      let sourceCopy: CaptionSegment | null = null
      if (coveringVideoId !== undefined) {
        let bestCopyOverlap = 0.01
        for (const cand of oldIntervals) {
          const ov = getOverlapDuration(
            segStart,
            segEnd,
            cand.oldStart,
            cand.oldEnd,
          )
          if (ov > bestCopyOverlap) {
            bestCopyOverlap = ov
            sourceCopy = cand.seg
          }
        }
      }
      if (sourceCopy) {
        nextSeg = {
          id: createSegmentId(),
          text: sourceCopy.text,
          charColors: { ...sourceCopy.charColors },
          linkedVideoClipId: coveringVideoId,
        }
      } else {
        // 4. Fresh empty segment
        nextSeg = {
          id: createSegmentId(),
          text: '',
          charColors: {},
          ...(coveringVideoId !== undefined
            ? { linkedVideoClipId: coveringVideoId }
            : {}),
        }
      }
    }

    const rightCut = i < finalCuts.length ? finalCuts[i] : undefined
    if (rightCut?.isManual) {
      nextSeg.manualRightBoundary = true
      const anchorVid = rightCut.manualAnchorVideoId
        ? videoById.get(rightCut.manualAnchorVideoId)
        : undefined
      if (anchorVid) {
        nextSeg.manualRightOffsetFromVideoStart =
          rightCut.time - anchorVid.timelineStart
      } else if (typeof rightCut.manualOffsetFromVideoStart === 'number') {
        nextSeg.manualRightOffsetFromVideoStart =
          rightCut.manualOffsetFromVideoStart
      }
    }

    nextSegments.push(nextSeg)
  }

  const nextBoundaries = finalCuts.map(
    (c) => (c.time - safeSpanStart) / spanDuration,
  )
  const fallbackText =
    nextSegments.find((s) => s.text.length > 0)?.text ??
    nextSegments[0]?.text ??
    clip.text

  if (
    Math.abs(clip.timelineStart - safeSpanStart) <= CAPTION_SYNC_EPS &&
    Math.abs(clip.duration - spanDuration) <= CAPTION_SYNC_EPS &&
    areBoundariesEqual(clip.captionBoundaries, nextBoundaries) &&
    areCaptionSegmentsEqual(clip.captionSegments, nextSegments) &&
    clip.text === fallbackText
  ) {
    return clip
  }

  return {
    ...clip,
    text: fallbackText,
    timelineStart: safeSpanStart,
    duration: spanDuration,
    captionSegments: nextSegments,
    captionBoundaries: nextBoundaries,
  }
}

export function syncDefaultCaptionTracks(
  videoClips: VideoClip[],
  textClips: TextClip[],
  createSegmentId: () => string,
): TextClip[] {
  const videoDuration = getVideoTimelineDuration(videoClips)
  if (videoDuration <= 0) return textClips
  if (!textClips.some((t) => t.defaultRole !== undefined)) return textClips

  const fullDuration = Math.max(MIN_CLIP_DURATION, videoDuration)

  // Pass 1: sync title clip(s) to full video duration starting at 0
  let changed = false
  const afterTitleSync = textClips.map((clip) => {
    if (clip.defaultRole !== 'title') return clip
    if (
      Math.abs(clip.timelineStart) <= CAPTION_SYNC_EPS &&
      Math.abs(clip.duration - fullDuration) <= CAPTION_SYNC_EPS
    ) {
      return clip
    }
    changed = true
    return {
      ...clip,
      timelineStart: 0,
      duration: fullDuration,
    }
  })

  const titleTransitionEnd = getTitleTransitionEndTime(afterTitleSync)
  const rawStart = titleTransitionEnd ?? 0
  const spanEnd = fullDuration
  const spanStart = Math.max(
    0,
    Math.min(rawStart, Math.max(0, spanEnd - MIN_CLIP_DURATION)),
  )

  // Pass 2: sync bottom-caption & top-caption clips to [spanStart, spanEnd] and video clips
  const finalTexts = afterTitleSync.map((clip) => {
    if (
      clip.defaultRole !== 'bottom-caption' &&
      clip.defaultRole !== 'top-caption'
    ) {
      return clip
    }
    const nextClip = syncSegmentedCaptionClipToVideos(
      clip,
      videoClips,
      spanStart,
      spanEnd,
      createSegmentId,
      false,
    )
    if (nextClip !== clip) changed = true
    return nextClip
  })

  return changed ? finalTexts : textClips
}

export function realignSegmentedCaptionToVideos(
  clip: TextClip,
  videoClips: VideoClip[],
  titleTransitionEnd: number | null,
  createSegmentId: () => string,
): TextClip {
  const videoDuration = getVideoTimelineDuration(videoClips)
  const spanEnd = Math.max(
    MIN_CLIP_DURATION,
    videoDuration > 0 ? videoDuration : clip.timelineStart + clip.duration,
  )
  const rawStart = titleTransitionEnd ?? clip.timelineStart
  const spanStart = Math.max(
    0,
    Math.min(rawStart, Math.max(0, spanEnd - MIN_CLIP_DURATION)),
  )
  return syncSegmentedCaptionClipToVideos(
    clip,
    videoClips,
    spanStart,
    spanEnd,
    createSegmentId,
    true,
  )
}

export function splitSegmentedCaptionAtTime(
  clip: TextClip,
  playheadTime: number,
  videoClips: VideoClip[],
  createSegmentId: () => string,
): { clip: TextClip; newSegmentIndex: number } | null {
  const segments = clip.captionSegments
  if (!segments || segments.length === 0) return null
  const clipEnd = clip.timelineStart + clip.duration
  if (
    playheadTime <= clip.timelineStart + MIN_CAPTION_SEGMENT_GAP_SEC ||
    playheadTime >= clipEnd - MIN_CAPTION_SEGMENT_GAP_SEC
  ) {
    return null
  }
  const dur = Math.max(MIN_CLIP_DURATION, clip.duration)
  const splitNorm = (playheadTime - clip.timelineStart) / dur
  const boundaries = getSegmentedCaptionBoundaries(
    segments.length,
    clip.captionBoundaries,
  )
  const minNormGap = MIN_CAPTION_SEGMENT_GAP_SEC / dur
  if (
    boundaries.some((b) => Math.abs(b - splitNorm) < minNormGap)
  ) {
    return null
  }

  let segIdx = segments.length - 1
  for (let i = 0; i < boundaries.length; i++) {
    if (splitNorm < boundaries[i]) {
      segIdx = i
      break
    }
  }

  const target = segments[segIdx]
  const coveringVideo = findActiveVideoClip(videoClips, playheadTime)
  const leftSeg: CaptionSegment = {
    ...target,
    manualRightBoundary: true,
    manualRightOffsetFromVideoStart: coveringVideo
      ? playheadTime - coveringVideo.timelineStart
      : undefined,
  }
  const rightSeg: CaptionSegment = {
    id: createSegmentId(),
    text: target.text,
    charColors: { ...target.charColors },
    ...(target.linkedVideoClipId !== undefined
      ? { linkedVideoClipId: target.linkedVideoClipId }
      : coveringVideo
        ? { linkedVideoClipId: coveringVideo.id }
        : {}),
    ...(target.manualRightBoundary !== undefined
      ? { manualRightBoundary: target.manualRightBoundary }
      : {}),
    ...(target.manualRightOffsetFromVideoStart !== undefined
      ? {
          manualRightOffsetFromVideoStart:
            target.manualRightOffsetFromVideoStart,
        }
      : {}),
  }

  const nextSegments = [...segments]
  nextSegments.splice(segIdx, 1, leftSeg, rightSeg)

  const nextBoundaries = [...boundaries]
  nextBoundaries.splice(segIdx, 0, splitNorm)

  return {
    clip: {
      ...clip,
      captionSegments: nextSegments,
      captionBoundaries: nextBoundaries,
    },
    newSegmentIndex: segIdx + 1,
  }
}

export function moveSegmentedCaptionBoundary(
  clip: TextClip,
  boundaryIndex: number,
  nextNorm: number,
  videoClips: VideoClip[],
): TextClip {
  const segments = clip.captionSegments
  if (!segments || segments.length <= 1) return clip
  const bounds = getSegmentedCaptionBoundaries(
    segments.length,
    clip.captionBoundaries,
  )
  const dur = Math.max(MIN_CLIP_DURATION, clip.duration)
  const minGap = Math.min(0.02, MIN_CAPTION_SEGMENT_GAP_SEC / dur)
  const nextBounds = moveCounterBoundary(bounds, boundaryIndex, nextNorm, minGap)
  if (areBoundariesEqual(bounds, nextBounds)) return clip

  const absTime = clip.timelineStart + nextBounds[boundaryIndex] * dur
  const leftSeg = segments[boundaryIndex]
  const rightSeg = segments[boundaryIndex + 1]
  const leftVideo = leftSeg.linkedVideoClipId
    ? videoClips.find((v) => v.id === leftSeg.linkedVideoClipId)
    : undefined

  const snapsToVideoBoundary =
    Boolean(leftVideo) &&
    leftSeg.linkedVideoClipId !== rightSeg?.linkedVideoClipId &&
    Math.abs(absTime - ((leftVideo?.timelineStart ?? 0) + (leftVideo?.duration ?? 0))) <=
      0.02

  const nextSegments = segments.map((seg, idx) => {
    if (idx !== boundaryIndex) return seg
    if (snapsToVideoBoundary) {
      return {
        ...seg,
        manualRightBoundary: false,
        manualRightOffsetFromVideoStart: undefined,
      }
    }
    const anchorVideo = leftVideo ?? findActiveVideoClip(videoClips, absTime)
    return {
      ...seg,
      manualRightBoundary: true,
      manualRightOffsetFromVideoStart: anchorVideo
        ? absTime - anchorVideo.timelineStart
        : undefined,
    }
  })

  return {
    ...clip,
    captionSegments: nextSegments,
    captionBoundaries: nextBounds,
  }
}

export function mergeSegmentedCaptionSegment(
  clip: TextClip,
  segmentIndex: number,
): { clip: TextClip; nextSegmentIndex: number } | null {
  const segments = clip.captionSegments
  if (!segments || segments.length <= 1) return null
  if (segmentIndex < 0 || segmentIndex >= segments.length) return null

  const boundaries = getSegmentedCaptionBoundaries(
    segments.length,
    clip.captionBoundaries,
  )
  const nextSegments = [...segments]
  const nextBoundaries = [...boundaries]

  if (segmentIndex === 0) {
    const first = segments[0]
    const second = segments[1]
    const useSecondText = first.text.trim() === '' && second.text.trim() !== ''
    const merged: CaptionSegment = {
      ...first,
      text: useSecondText ? second.text : first.text,
      charColors: useSecondText ? { ...second.charColors } : first.charColors,
      manualRightBoundary: second.manualRightBoundary,
      manualRightOffsetFromVideoStart: second.manualRightOffsetFromVideoStart,
    }
    nextSegments.splice(0, 2, merged)
    nextBoundaries.splice(0, 1)
    return {
      clip: {
        ...clip,
        text:
          nextSegments.find((s) => s.text.length > 0)?.text ??
          nextSegments[0]?.text ??
          '',
        captionSegments: nextSegments,
        captionBoundaries: nextBoundaries,
      },
      nextSegmentIndex: 0,
    }
  }

  const left = segments[segmentIndex - 1]
  const right = segments[segmentIndex]
  const useRightText = left.text.trim() === '' && right.text.trim() !== ''
  const merged: CaptionSegment = {
    ...left,
    text: useRightText ? right.text : left.text,
    charColors: useRightText ? { ...right.charColors } : left.charColors,
    manualRightBoundary: right.manualRightBoundary,
    manualRightOffsetFromVideoStart: right.manualRightOffsetFromVideoStart,
  }
  nextSegments.splice(segmentIndex - 1, 2, merged)
  nextBoundaries.splice(segmentIndex - 1, 1)
  return {
    clip: {
      ...clip,
      text:
        nextSegments.find((s) => s.text.length > 0)?.text ??
        nextSegments[0]?.text ??
        '',
      captionSegments: nextSegments,
      captionBoundaries: nextBoundaries,
    },
    nextSegmentIndex: segmentIndex - 1,
  }
}

export interface VideoTransitionSeam {
  prevClip: VideoClip
  nextClip: VideoClip
  cutTime: number
  transition: VideoTransitionType
  duration: number
}

export interface ActiveVideoTransition {
  type: Exclude<VideoTransitionType, 'none'>
  progress: number
  duration: number
  cutTime: number
  outgoingClip: VideoClip | null
  incomingClip: VideoClip
  outgoingSourceTime: number | null
}

const VIDEO_SEAM_EPS = 0.05

export function clampVideoTransitionDuration(
  prevClip: VideoClip | null,
  nextClip: VideoClip,
  rawDuration?: number,
): number {
  const base = Number.isFinite(rawDuration)
    ? (rawDuration as number)
    : DEFAULT_VIDEO_TRANSITION_DURATION
  let dur = Math.max(0.15, Math.min(1.5, base))
  dur = Math.min(dur, Math.max(0.1, nextClip.duration * 0.85))
  if (prevClip && nextClip.transitionIn === 'fade') {
    dur = Math.min(
      dur,
      Math.max(0.1, Math.min(prevClip.duration, nextClip.duration) * 0.9),
    )
  }
  return dur
}

export function findVideoTransitionSeams(
  clips: VideoClip[],
): VideoTransitionSeam[] {
  if (clips.length < 2) return []
  const sorted = [...clips].sort((a, b) => a.timelineStart - b.timelineStart)
  const seams: VideoTransitionSeam[] = []
  for (let i = 1; i < sorted.length; i++) {
    const prevClip = sorted[i - 1]
    const nextClip = sorted[i]
    const prevEnd = prevClip.timelineStart + prevClip.duration
    if (Math.abs(nextClip.timelineStart - prevEnd) <= VIDEO_SEAM_EPS) {
      seams.push({
        prevClip,
        nextClip,
        cutTime: nextClip.timelineStart,
        transition: nextClip.transitionIn ?? 'none',
        duration: clampVideoTransitionDuration(
          prevClip,
          nextClip,
          nextClip.transitionInDuration,
        ),
      })
    }
  }
  return seams
}

export function resolveVideoTransitionAtTime(
  clips: VideoClip[],
  time: number,
): ActiveVideoTransition | null {
  if (clips.length === 0) return null
  const sorted = [...clips].sort((a, b) => a.timelineStart - b.timelineStart)
  for (let i = 0; i < sorted.length; i++) {
    const clip = sorted[i]
    const tType = clip.transitionIn ?? 'none'
    if (tType === 'none') continue

    const prevCandidate = i > 0 ? sorted[i - 1] : null
    const prevClip =
      prevCandidate &&
      Math.abs(
        clip.timelineStart -
          (prevCandidate.timelineStart + prevCandidate.duration),
      ) <= VIDEO_SEAM_EPS
        ? prevCandidate
        : null

    const cutTime = clip.timelineStart
    if (tType === 'fade') {
      const dur = clampVideoTransitionDuration(
        prevClip,
        clip,
        clip.transitionInDuration,
      )
      const half = dur / 2
      if (prevClip) {
        if (time >= cutTime - half && time < cutTime + half) {
          const progress = Math.max(
            0,
            Math.min(1, (time - (cutTime - half)) / dur),
          )
          return {
            type: 'fade',
            progress,
            duration: dur,
            cutTime,
            outgoingClip: prevClip,
            incomingClip: clip,
            outgoingSourceTime: null,
          }
        }
      } else {
        if (time >= cutTime && time < cutTime + half) {
          const progress = Math.max(
            0.5,
            Math.min(1, 0.5 + ((time - cutTime) / half) * 0.5),
          )
          return {
            type: 'fade',
            progress,
            duration: dur,
            cutTime,
            outgoingClip: null,
            incomingClip: clip,
            outgoingSourceTime: null,
          }
        }
      }
    } else if (prevClip) {
      const dur = clampVideoTransitionDuration(
        prevClip,
        clip,
        clip.transitionInDuration,
      )
      if (time >= cutTime && time < cutTime + dur) {
        const progress = Math.max(0, Math.min(1, (time - cutTime) / dur))
        const outgoingSourceTime = Math.max(
          0,
          Math.min(
            Math.max(0, prevClip.sourceDuration - 0.02),
            prevClip.sourceStart + prevClip.duration - 0.02,
          ),
        )
        return {
          type: tType,
          progress,
          duration: dur,
          cutTime,
          outgoingClip: prevClip,
          incomingClip: clip,
          outgoingSourceTime,
        }
      }
    }
  }
  return null
}
