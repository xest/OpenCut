import type { MusicClip, TextClip, VideoClip } from './types'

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
