import { describe, expect, it } from 'vitest'
import { computeProjectSignature } from './projectStorage'
import {
  computeFadeTransitionBlackAlpha,
  computeTextTransitionState,
  computeVideoDrawTransform,
  formatNumberCounterText,
  formatStopwatchTime,
  normalizeClipRotation,
  normalizeOutOfFocus,
  resolveTimerElapsedSec,
} from './render'
import {
  TIMELINE_ZOOM_LEVELS,
  clampVideoTransitionDuration,
  computeMusicGainAtTime,
  extractRangeLinked,
  findVideoTransitionSeams,
  formatCounterDisplayText,
  getCounterBoundaries,
  getCounterStepValues,
  getNearestZoomIndex,
  getSegmentedCaptionBoundaries,
  getTextLayerLabel,
  getTitleTransitionEndTime,
  mergeSegmentedCaptionSegment,
  moveCounterBoundary,
  moveSegmentedCaptionBoundary,
  realignSegmentedCaptionToVideos,
  removeGaps,
  resolveCaptionSegmentAtTime,
  resolveCounterStateAtTime,
  resolveVideoTransitionAtTime,
  setCounterBoundaryAndRedistributeRest,
  splitClipAtTime,
  splitSegmentedCaptionAtTime,
  stepTimelineZoom,
  syncDefaultCaptionTracks,
  trimClipLeft,
  trimClipRight,
} from './timelineOps'
import {
  DEFAULT_OUT_OF_FOCUS,
  type MusicClip,
  type TextClip,
  type VideoClip,
} from './types'

function makeClip(overrides: Partial<VideoClip> = {}): VideoClip {
  return {
    id: 'c1',
    assetId: 'a1',
    name: 'clip.mp4',
    timelineStart: 0,
    duration: 10,
    sourceStart: 0,
    sourceDuration: 10,
    fitMode: 'contain',
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    volume: 1,
    muted: false,
    ...overrides,
  }
}

describe('timelineOps', () => {
  it('trims clip left to playhead, ripples current and subsequent clips left, and returns nextPlayhead', () => {
    const clips = [
      makeClip({ id: 'c1', timelineStart: 2, duration: 10, sourceStart: 1 }),
      makeClip({ id: 'c2', timelineStart: 12, duration: 4 }),
    ]
    const { clips: next, nextPlayhead } = trimClipLeft(clips, 'c1', 5)
    expect(nextPlayhead).toBe(2)
    expect(next[0].timelineStart).toBe(2)
    expect(next[0].sourceStart).toBe(4)
    expect(next[0].duration).toBe(7)
    expect(next[1].timelineStart).toBe(9)
  })

  it('trims clip right to playhead and ripples subsequent clips left', () => {
    const clips = [
      makeClip({ id: 'c1', timelineStart: 2, duration: 10 }),
      makeClip({ id: 'c2', timelineStart: 12, duration: 4 }),
      makeClip({ id: 'c3', timelineStart: 16, duration: 5 }),
    ]
    const next = trimClipRight(clips, 'c1', 7)
    expect(next[0].timelineStart).toBe(2)
    expect(next[0].duration).toBe(5)
    expect(next[1].timelineStart).toBe(7)
    expect(next[2].timelineStart).toBe(11)
  })

  it('splits clip into two independent clips at playhead', () => {
    const clips = [makeClip({ id: 'c1', timelineStart: 1, duration: 8, sourceStart: 2 })]
    const { clips: next, rightId } = splitClipAtTime(clips, 'c1', 4, () => 'c2')
    expect(rightId).toBe('c2')
    expect(next).toHaveLength(2)
    expect(next[0]).toMatchObject({ id: 'c1', timelineStart: 1, duration: 3, sourceStart: 2 })
    expect(next[1]).toMatchObject({ id: 'c2', timelineStart: 4, duration: 5, sourceStart: 5 })
  })

  it('removes all gaps between video clips sequentially from 0s', () => {
    const clips = [
      makeClip({ id: 'c1', timelineStart: 2, duration: 4 }),
      makeClip({ id: 'c2', timelineStart: 10, duration: 3 }),
      makeClip({ id: 'c3', timelineStart: 18, duration: 5 }),
    ]
    const next = removeGaps(clips)
    expect(next.map((c) => [c.id, c.timelineStart, c.duration])).toEqual([
      ['c1', 0, 4],
      ['c2', 4, 3],
      ['c3', 7, 5],
    ])
  })

  it('computes global music fade-in and fade-out relative to total video duration', () => {
    const music: MusicClip = {
      id: 'm1',
      assetId: 'ma1',
      name: 'bgm.mp3',
      sourceDuration: 60,
      volume: 0.8,
      fadeInSec: 1,
      fadeOutSec: 2,
      loop: true,
      enabled: true,
    }
    expect(computeMusicGainAtTime(music, 0, 20)).toBeCloseTo(0)
    expect(computeMusicGainAtTime(music, 0.5, 20)).toBeCloseTo(0.4)
    expect(computeMusicGainAtTime(music, 1, 20)).toBeCloseTo(0.8)
    expect(computeMusicGainAtTime(music, 10, 20)).toBeCloseTo(0.8)
    expect(computeMusicGainAtTime(music, 19, 20)).toBeCloseTo(0.4)
    expect(computeMusicGainAtTime(music, 20, 20)).toBeCloseTo(0)
  })

  it('formats stopwatch time as MM:SS.CC from elapsed seconds', () => {
    expect(formatStopwatchTime(-1)).toBe('00:00.00')
    expect(formatStopwatchTime(0)).toBe('00:00.00')
    expect(formatStopwatchTime(1.23)).toBe('00:01.23')
    expect(formatStopwatchTime(65.4)).toBe('01:05.40')
    expect(formatStopwatchTime(600.05)).toBe('10:00.05')
  })

  it('blends fade-out into the tail of shrink/grow transitions without pausing first', () => {
    const stayMid = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 1.5,
    })
    expect(stayMid.alpha).toBe(1)

    const stayEnd = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 2.5,
    })
    expect(stayEnd.alpha).toBe(1)
    expect(stayEnd.scale).toBeCloseTo(1)

    const fadeEarly = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 0.5,
    })
    // p = 0.25 -> smoothstep = 3*(0.25^2) - 2*(0.25^3) = 0.15625 -> alpha = 0.84375
    expect(fadeEarly.alpha).toBeCloseTo(0.84375)
    expect(fadeEarly.scale).toBeGreaterThan(1)

    const fadeMid = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 1.0,
    })
    // p = 0.5 -> alpha = 0.5
    expect(fadeMid.alpha).toBeCloseTo(0.5)

    const fadeTail = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 1.5,
    })
    expect(fadeTail.eased).toBeLessThan(1)
    expect(fadeTail.scale).toBeGreaterThan(1)
    // p = 0.75 -> smoothstep = 0.84375 -> alpha = 0.15625
    expect(fadeTail.alpha).toBeCloseTo(0.15625)

    const fadeEnd = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 2.0,
    })
    expect(fadeEnd.alpha).toBe(0)
  })

  it('extracts middle range across video and linked text clips and ripples right clips left', () => {
    const makeText = (id: string, timelineStart: number, duration: number): TextClip => ({
      id,
      text: id,
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: 64,
      fontWeight: 700,
      strokeColor: '#000000',
      strokeWidth: 6,
      backgroundColor: '',
      timelineStart,
      duration,
      x: 0.5,
      y: 0.5,
      align: 'center',
    })

    const clips = [
      makeClip({ id: 'c1', timelineStart: 0, duration: 10, sourceStart: 5 }),
      makeClip({ id: 'c2', timelineStart: 10, duration: 4, sourceStart: 0 }),
    ]
    const texts = [
      makeText('t-before', 0, 2),
      makeText('t-span', 1, 8),
      makeText('t-inside', 4, 2),
      makeText('t-after', 11, 2),
    ]

    const res = extractRangeLinked(clips, texts, 3, 7, () => 'c1-right')
    expect(res.nextPlayhead).toBe(3)
    expect(res.clips).toHaveLength(3)
    expect(res.clips[0]).toMatchObject({
      id: 'c1',
      timelineStart: 0,
      duration: 3,
      sourceStart: 5,
    })
    expect(res.clips[1]).toMatchObject({
      id: 'c1-right',
      timelineStart: 3,
      duration: 3,
      sourceStart: 12,
    })
    expect(res.clips[2]).toMatchObject({
      id: 'c2',
      timelineStart: 6,
      duration: 4,
    })

    expect(res.texts.map((t) => [t.id, t.timelineStart, t.duration])).toEqual([
      ['t-before', 0, 2],
      ['t-span', 1, 4],
      ['t-after', 7, 2],
    ])
  })

  it('computes slide, pop, slam, wipe, tracking, blur-reveal, and tilt transitions with stay/fade-out', () => {
    const slideMid = computeTextTransitionState({
      transition: 'slide',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 1,
    })
    expect(slideMid.scale).toBe(1)
    expect(slideMid.eased).toBeGreaterThan(0.5)

    const popMid = computeTextTransitionState({
      transition: 'pop',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 1.1,
    })
    expect(popMid.scale).toBeGreaterThan(1)

    const slamShake = computeTextTransitionState({
      transition: 'slam',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 1.0,
    })
    expect(slamShake.scale).toBe(1)
    expect(
      Math.abs(slamShake.offsetXFactor) + Math.abs(slamShake.offsetYFactor),
    ).toBeGreaterThan(0)

    const wipeMid = computeTextTransitionState({
      transition: 'wipe',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 1.3,
    })
    expect(wipeMid.wipeProgress).toBe(1)
    expect(wipeMid.alpha).toBeGreaterThan(0)
    expect(wipeMid.alpha).toBeLessThan(1)

    const trackingStay = computeTextTransitionState({
      transition: 'tracking',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 0.2,
    })
    const trackingFade = computeTextTransitionState({
      transition: 'tracking',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 1.8,
    })
    expect(trackingStay.letterSpacingFactor).toBeGreaterThan(0.3)
    expect(trackingFade.letterSpacingFactor).toBeGreaterThan(0.3)
    expect(trackingFade.alpha).toBeLessThan(0.1)

    const blurStart = computeTextTransitionState({
      transition: 'blur-reveal',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 0,
    })
    const blurFadeEnd = computeTextTransitionState({
      transition: 'blur-reveal',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 1.8,
    })
    expect(blurStart.revealProgress).toBe(0)
    expect(blurStart.blurFactor).toBe(0)
    expect(blurFadeEnd.revealProgress).toBe(1)
    expect(blurFadeEnd.blurFactor).toBeGreaterThan(0.1)

    const tiltStart = computeTextTransitionState({
      transition: 'tilt',
      transitionDuration: 2,
      transitionEndBehavior: 'stay',
      elapsed: 0,
    })
    const tiltEnd = computeTextTransitionState({
      transition: 'tilt',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 2,
    })
    expect(tiltStart.rotationRad).toBeLessThan(0)
    expect(tiltEnd.rotationRad).toBeCloseTo(0)
    expect(tiltEnd.alpha).toBe(0)
  })

  it('formats number counter text and evaluates all 10 new text transitions in stay and fade-out modes', () => {
    expect(formatNumberCounterText('95lb', 0)).toBe('0lb')
    expect(formatNumberCounterText('95lb', 1)).toBe('95lb')
    expect(formatNumberCounterText('1,250kcal', 0)).toBe('0kcal')
    expect(formatNumberCounterText('1,250kcal', 0.5)).toMatch(/^\d,\d{3}kcal$|^\d{3}kcal$/)
    expect(formatNumberCounterText('12.50kg / 05회', 0)).toBe('0.00kg / 00회')
    expect(formatNumberCounterText('12.50kg / 05회', 1)).toBe('12.50kg / 05회')

    const newEffects = [
      'typewriter',
      'split-letters',
      'gradient-sweep',
      'blur-reveal',
      'word-rotator',
      'flip-3d',
      'wave',
      'marker-highlight',
      'underline-draw',
      'number-counter',
    ] as const

    for (const fx of newEffects) {
      const stayMid = computeTextTransitionState({
        transition: fx,
        transitionDuration: 2,
        transitionEndBehavior: 'stay',
        elapsed: 1,
      })
      expect(stayMid.scale).toBe(1)
      expect(stayMid.progress).toBeCloseTo(0.5)
      expect(stayMid.revealProgress).toBeCloseTo(0.5)
      expect(stayMid.alpha).toBe(1)

      const fadeRevealDone = computeTextTransitionState({
        transition: fx,
        transitionDuration: 2,
        transitionEndBehavior: 'fade-out',
        elapsed: 1.3,
      })
      expect(fadeRevealDone.revealProgress).toBe(1)
      expect(fadeRevealDone.alpha).toBeGreaterThan(0)
      expect(fadeRevealDone.alpha).toBeLessThan(1)

      const fadeEnd = computeTextTransitionState({
        transition: fx,
        transitionDuration: 2,
        transitionEndBehavior: 'fade-out',
        elapsed: 2,
      })
      expect(fadeEnd.alpha).toBe(0)
    }
  })

  it('steps through the logarithmic timeline zoom ladder cleanly', () => {
    expect(stepTimelineZoom(10, 1)).toBe(12)
    expect(stepTimelineZoom(10, -1)).toBe(8)
    expect(stepTimelineZoom(1, -1)).toBe(1)
    expect(stepTimelineZoom(240, 1)).toBe(240)
    expect(stepTimelineZoom(11, 1)).toBe(12)
    expect(stepTimelineZoom(11, -1)).toBe(10)

    const idx = getNearestZoomIndex(50)
    expect(TIMELINE_ZOOM_LEVELS[idx]).toBe(48)
    expect(getNearestZoomIndex(0.2)).toBe(0)
    expect(getNearestZoomIndex(500)).toBe(TIMELINE_ZOOM_LEVELS.length - 1)
  })

  it('computes counter step values, boundaries, playhead marking, and display formatting', () => {
    expect(getCounterStepValues(1, 5)).toEqual([1, 2, 3, 4, 5])
    expect(getCounterStepValues(5, 2)).toEqual([5, 4, 3, 2])
    expect(getCounterStepValues(3, 3)).toEqual([3])

    const even = getCounterBoundaries(1, 5)
    expect(even).toEqual([0.2, 0.4, 0.6, 0.8])

    const sanitized = getCounterBoundaries(1, 4, [0.9, 0.1])
    expect(sanitized[0]).toBeGreaterThan(0)
    expect(sanitized[1]).toBeGreaterThan(sanitized[0])
    expect(sanitized[1]).toBeLessThan(1)

    const moved = moveCounterBoundary(even, 1, 0.05, 0.02)
    expect(moved[1]).toBeCloseTo(0.22)
    const clampedUpper = moveCounterBoundary(even, 1, 0.9, 0.02)
    expect(clampedUpper[1]).toBeCloseTo(0.58)

    const marked = setCounterBoundaryAndRedistributeRest(even, 0, 0.4, 0.01)
    expect(marked[0]).toBeCloseTo(0.4)
    expect(marked[1]).toBeCloseTo(0.55)
    expect(marked[2]).toBeCloseTo(0.7)
    expect(marked[3]).toBeCloseTo(0.85)

    const stateStart = resolveCounterStateAtTime(
      {
        timelineStart: 10,
        duration: 10,
        counterStart: 1,
        counterEnd: 5,
        counterBoundaries: marked,
      },
      10,
    )
    expect(stateStart.value).toBe(1)
    expect(stateStart.prevValue).toBeNull()
    expect(stateStart.stepDurationSec).toBeCloseTo(4)

    const stateSecond = resolveCounterStateAtTime(
      {
        timelineStart: 10,
        duration: 10,
        counterStart: 1,
        counterEnd: 5,
        counterBoundaries: marked,
      },
      14.5,
    )
    expect(stateSecond.value).toBe(2)
    expect(stateSecond.prevValue).toBe(1)
    expect(stateSecond.stepElapsedSec).toBeCloseTo(0.5)

    expect(formatCounterDisplayText('{n}회', 3)).toBe('3회')
    expect(formatCounterDisplayText('{n}/5', 2)).toBe('2/5')
    expect(formatCounterDisplayText('REP 0', 7)).toBe('REP 7')
    expect(formatCounterDisplayText('', 4)).toBe('4')
  })

  it('supports custom fadeOutStart and fadeOutDuration across transition start, mid, and post', () => {
    // 1. Default omitted values match 0 -> transitionDuration
    const defMid = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      elapsed: 1,
    })
    expect(defMid.alpha).toBeCloseTo(0.5)

    // 2. Mid-transition fade-out (start at 1s, duration 1.5s -> ends at 2.5s)
    const midBefore = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      fadeOutStart: 1,
      fadeOutDuration: 1.5,
      elapsed: 0.5,
    })
    const midHalf = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      fadeOutStart: 1,
      fadeOutDuration: 1.5,
      elapsed: 1.75,
    })
    const midEnd = computeTextTransitionState({
      transition: 'shrink',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      fadeOutStart: 1,
      fadeOutDuration: 1.5,
      elapsed: 2.5,
    })
    expect(midBefore.alpha).toBe(1)
    expect(midHalf.alpha).toBeCloseTo(0.5)
    expect(midEnd.alpha).toBe(0)

    // 3. Post-transition fade-out (trans dur 2s, fade start 4s, fade dur 1s -> ends at 5s)
    const postDuringTrans = computeTextTransitionState({
      transition: 'typewriter',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      fadeOutStart: 4,
      fadeOutDuration: 1,
      elapsed: 2.0,
    })
    const postHold = computeTextTransitionState({
      transition: 'typewriter',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      fadeOutStart: 4,
      fadeOutDuration: 1,
      elapsed: 3.5,
    })
    const postFadeHalf = computeTextTransitionState({
      transition: 'typewriter',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      fadeOutStart: 4,
      fadeOutDuration: 1,
      elapsed: 4.5,
    })
    const postFadeEnd = computeTextTransitionState({
      transition: 'typewriter',
      transitionDuration: 2,
      transitionEndBehavior: 'fade-out',
      fadeOutStart: 4,
      fadeOutDuration: 1,
      elapsed: 5.0,
    })
    expect(postDuringTrans.revealProgress).toBe(1)
    expect(postDuringTrans.alpha).toBe(1)
    expect(postHold.alpha).toBe(1)
    expect(postFadeHalf.alpha).toBeCloseTo(0.5)
    expect(postFadeEnd.alpha).toBe(0)
  })
})

describe('normalizeOutOfFocus', () => {
  it('applies defaults and clamps out-of-range values', () => {
    expect(normalizeOutOfFocus(undefined)).toEqual(DEFAULT_OUT_OF_FOCUS)

    const clamped = normalizeOutOfFocus({
      enabled: true,
      shape: 'unknown' as 'radial',
      centerX: -0.4,
      centerY: 1.8,
      radiusX: 0.01,
      radiusY: 1.5,
      feather: 0.99,
      rotationDeg: -140,
      blurPx: 120,
      vignette: 0.9,
    })

    expect(clamped).toEqual({
      enabled: true,
      shape: 'radial',
      centerX: 0,
      centerY: 1,
      radiusX: 0.05,
      radiusY: 0.85,
      feather: 0.6,
      rotationDeg: -90,
      blurPx: 64,
      vignette: 0.6,
    })

    expect(normalizeOutOfFocus({ enabled: true, shape: 'linear' }).shape).toBe(
      'linear',
    )
  })
})

describe('splitClipAtTime outOfFocus and inverted masks', () => {
  it('preserves outOfFocus and inverted blur masks on both split clips', () => {
    const outOfFocus = {
      ...DEFAULT_OUT_OF_FOCUS,
      enabled: true,
      shape: 'linear' as const,
      centerY: 0.42,
      blurPx: 22,
    }
    const masks = [
      {
        id: 'm1',
        mode: 'blur' as const,
        invert: true,
        featherPx: 18,
        blurPx: 28,
        points: [
          { x: 0.3, y: 0.3 },
          { x: 0.7, y: 0.3 },
          { x: 0.7, y: 0.7 },
        ],
      },
    ]
    const clip = makeClip({
      id: 'c1',
      timelineStart: 0,
      duration: 10,
      outOfFocus,
      masks,
    })
    let seq = 0
    const { clips, rightId } = splitClipAtTime(
      [clip],
      'c1',
      4,
      () => `c${++seq + 1}`,
    )

    expect(rightId).toBe('c2')
    expect(clips).toHaveLength(2)
    expect(clips[0].outOfFocus).toEqual(outOfFocus)
    expect(clips[1].outOfFocus).toEqual(outOfFocus)
    expect(clips[0].masks).toEqual(masks)
    expect(clips[1].masks).toEqual(masks)
  })
})

describe('video rotation and horizontal flip', () => {
  it('normalizes clip rotation angles to 0/90/180/270', () => {
    expect(normalizeClipRotation(undefined)).toBe(0)
    expect(normalizeClipRotation(0)).toBe(0)
    expect(normalizeClipRotation(90)).toBe(90)
    expect(normalizeClipRotation(180)).toBe(180)
    expect(normalizeClipRotation(270)).toBe(270)
    expect(normalizeClipRotation(360)).toBe(0)
    expect(normalizeClipRotation(-90)).toBe(270)
    expect(normalizeClipRotation(450)).toBe(90)
  })

  it('swaps effective aspect dimensions on 90/270 rotation and tracks flipHorizontal', () => {
    const landscapeRotatedContain = computeVideoDrawTransform(
      1080,
      1920,
      1920,
      1080,
      {
        fitMode: 'contain',
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        rotation: 90,
        flipHorizontal: true,
      },
    )
    expect(landscapeRotatedContain.rotation).toBe(90)
    expect(landscapeRotatedContain.flipHorizontal).toBe(true)
    expect(landscapeRotatedContain.effDrawW).toBe(1080)
    expect(landscapeRotatedContain.effDrawH).toBe(1920)
    expect(landscapeRotatedContain.rawDrawW).toBe(1920)
    expect(landscapeRotatedContain.rawDrawH).toBe(1080)

    const landscapeRotatedCover = computeVideoDrawTransform(
      1920,
      1080,
      1920,
      1080,
      {
        fitMode: 'cover',
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        rotation: 270,
        flipHorizontal: false,
      },
    )
    expect(landscapeRotatedCover.rotation).toBe(270)
    expect(landscapeRotatedCover.flipHorizontal).toBe(false)
    expect(landscapeRotatedCover.effDrawW).toBe(1920)
    expect(landscapeRotatedCover.effDrawH).toBeCloseTo((1920 * 1920) / 1080)
  })

  it('preserves rotation and flipHorizontal across splitClipAtTime', () => {
    const clip = makeClip({
      id: 'c1',
      timelineStart: 0,
      duration: 8,
      rotation: 90,
      flipHorizontal: true,
    })
    let seq = 0
    const { clips, rightId } = splitClipAtTime(
      [clip],
      'c1',
      3,
      () => `c${++seq + 1}`,
    )
    expect(rightId).toBe('c2')
    expect(clips[0].rotation).toBe(90)
    expect(clips[0].flipHorizontal).toBe(true)
    expect(clips[1].rotation).toBe(90)
    expect(clips[1].flipHorizontal).toBe(true)
  })
})

describe('resolveTimerElapsedSec', () => {
  it('counts until clip end when timerEndSec is unset and holds final value after timerEndSec', () => {
    const uncapped = { timelineStart: 2 }
    expect(resolveTimerElapsedSec(uncapped, 1)).toBe(0)
    expect(resolveTimerElapsedSec(uncapped, 5.5)).toBe(3.5)
    expect(resolveTimerElapsedSec(uncapped, 20)).toBe(18)

    const capped = { timelineStart: 2, timerEndSec: 10.25 }
    expect(resolveTimerElapsedSec(capped, 7)).toBe(5)
    expect(formatStopwatchTime(resolveTimerElapsedSec(capped, 12.25))).toBe(
      '00:10.25',
    )
    expect(resolveTimerElapsedSec(capped, 18)).toBe(10.25)
    expect(formatStopwatchTime(resolveTimerElapsedSec(capped, 18))).toBe(
      '00:10.25',
    )

    const zeroCap = { timelineStart: 2, timerEndSec: 0 }
    expect(resolveTimerElapsedSec(zeroCap, 8)).toBe(0)
    expect(formatStopwatchTime(resolveTimerElapsedSec(zeroCap, 8))).toBe(
      '00:00.00',
    )
  })
})

describe('computeProjectSignature', () => {
  it('ignores transient AI audio URLs and detects content/ratio changes', () => {
    const baseClip = makeClip({
      id: 'c1',
      duration: 6,
      aiCleanAudioUrl: 'blob:first',
      useAiCleanAudio: true,
    })
    const sameContent = makeClip({
      id: 'c1',
      duration: 6,
      aiCleanAudioUrl: 'blob:second',
      useAiCleanAudio: false,
    })

    const sig1 = computeProjectSignature({
      aspectRatio: '16:9',
      videoClips: [baseClip],
      textClips: [],
      musicClip: null,
    })
    const sig2 = computeProjectSignature({
      aspectRatio: '16:9',
      videoClips: [sameContent],
      textClips: [],
      musicClip: null,
    })
    expect(sig1).toBe(sig2)

    const sigEditedClip = computeProjectSignature({
      aspectRatio: '16:9',
      videoClips: [{ ...baseClip, duration: 8 }],
      textClips: [],
      musicClip: null,
    })
    expect(sigEditedClip).not.toBe(sig1)

    const sigRatioChanged = computeProjectSignature({
      aspectRatio: '9:16',
      videoClips: [baseClip],
      textClips: [],
      musicClip: null,
    })
    expect(sigRatioChanged).not.toBe(sig1)
  })

  it('returns correct default text layer labels', () => {
    expect(getTextLayerLabel(0)).toBe('타이틀')
    expect(getTextLayerLabel(1)).toBe('하단 캡션')
    expect(getTextLayerLabel(2)).toBe('상단 캡션')
    expect(getTextLayerLabel(3)).toBe('캡션 4')
  })

  it('computes title transition end time accurately', () => {
    expect(getTitleTransitionEndTime([])).toBeNull()
    const baseText = (overrides: Partial<TextClip>): TextClip => ({
      id: 't1',
      text: 'Title',
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: 50,
      fontWeight: 700,
      strokeColor: '#000000',
      strokeWidth: 5,
      backgroundColor: '',
      timelineStart: 0,
      duration: 10,
      layer: 0,
      x: 0.5,
      y: 0.5,
      align: 'left',
      ...overrides,
    })
    expect(
      getTitleTransitionEndTime([
        baseText({ defaultRole: 'title', transition: 'shrink', transitionDuration: 2.5 }),
      ]),
    ).toBeCloseTo(2.5)
    expect(
      getTitleTransitionEndTime([
        baseText({ defaultRole: 'title', transition: 'none', transitionDuration: 3 }),
      ]),
    ).toBeCloseTo(0)
  })

  it('syncs default caption tracks to full video length, title transition end, and video clip cuts with idempotency', () => {
    let seq = 0
    const nextSegId = () => `seg-${++seq}`
    const makeDefaultTexts = (): TextClip[] => [
      {
        id: 'title',
        text: '전체화면 텍스트',
        defaultColor: '#FFFFFF',
        charColors: {},
        fontSize: 50,
        fontWeight: 700,
        strokeColor: '#000000',
        strokeWidth: 5,
        backgroundColor: '',
        timelineStart: 0,
        duration: 10,
        layer: 0,
        x: 0.5,
        y: 0.5,
        align: 'left',
        defaultRole: 'title',
        isDynamic: true,
        transition: 'shrink',
        transitionDuration: 2,
      },
      {
        id: 'bottom',
        text: '하단 캡션',
        defaultColor: '#FFFFFF',
        charColors: {},
        fontSize: 64,
        fontWeight: 700,
        strokeColor: '#000000',
        strokeWidth: 6.4,
        backgroundColor: '',
        timelineStart: 2,
        duration: 8,
        layer: 1,
        x: 0.5,
        y: 0.86,
        align: 'center',
        defaultRole: 'bottom-caption',
        syncSegmentsToVideoClips: true,
        captionSegments: [{ id: 'b0', text: '첫 문장', charColors: { 0: '#FACC15' } }],
        captionBoundaries: [],
      },
      {
        id: 'top',
        text: '상단 캡션',
        defaultColor: '#FFFFFF',
        charColors: {},
        fontSize: 64,
        fontWeight: 700,
        strokeColor: '#000000',
        strokeWidth: 6.4,
        backgroundColor: '',
        timelineStart: 2,
        duration: 8,
        layer: 2,
        x: 0.92,
        y: 0.13,
        align: 'right',
        defaultRole: 'top-caption',
        syncSegmentsToVideoClips: true,
        captionSegments: [{ id: 'u0', text: '상단 텍스트', charColors: {} }],
        captionBoundaries: [],
      },
    ]

    const videos = [
      makeClip({ id: 'v1', timelineStart: 0, duration: 6 }),
      makeClip({ id: 'v2', timelineStart: 6, duration: 8 }),
      makeClip({ id: 'v3', timelineStart: 14, duration: 6 }),
    ]

    const synced1 = syncDefaultCaptionTracks(videos, makeDefaultTexts(), nextSegId)
    expect(synced1[0].timelineStart).toBeCloseTo(0)
    expect(synced1[0].duration).toBeCloseTo(20)
    expect(synced1[1].timelineStart).toBeCloseTo(2)
    expect(synced1[1].duration).toBeCloseTo(18)
    expect(synced1[1].captionSegments?.map((s) => s.linkedVideoClipId)).toEqual([
      'v1',
      'v2',
      'v3',
    ])
    expect(synced1[1].captionSegments?.[0].text).toBe('첫 문장')
    expect(synced1[1].captionSegments?.[0].charColors).toEqual({ 0: '#FACC15' })
    expect(synced1[1].captionBoundaries?.map((b) => 2 + b * 18)).toEqual([6, 14])

    // Strict idempotency
    const synced2 = syncDefaultCaptionTracks(videos, synced1, nextSegId)
    expect(synced2).toBe(synced1)

    // Edit text per video clip, then change title transition duration -> preserves texts & cuts
    const editedBottom: TextClip = {
      ...synced1[1],
      captionSegments: synced1[1].captionSegments!.map((s, idx) => ({
        ...s,
        text: `캡션 ${idx + 1}`,
      })),
    }
    const changedTitle: TextClip = {
      ...synced1[0],
      transitionDuration: 3,
    }
    const resynced = syncDefaultCaptionTracks(
      videos,
      [changedTitle, editedBottom, synced1[2]],
      nextSegId,
    )
    expect(resynced[1].timelineStart).toBeCloseTo(3)
    expect(resynced[1].duration).toBeCloseTo(17)
    expect(resynced[1].captionSegments?.map((s) => s.text)).toEqual([
      '캡션 1',
      '캡션 2',
      '캡션 3',
    ])
    expect(resynced[1].captionBoundaries?.map((b) => 3 + b * 17)).toEqual([6, 14])

    // Splitting a video clip copies overlapping segment text into the new half
    const splitV2 = splitClipAtTime(videos, 'v2', 10, () => 'v2b').clips
    const afterVideoSplit = syncDefaultCaptionTracks(splitV2, resynced, nextSegId)
    expect(afterVideoSplit[1].captionSegments?.map((s) => s.linkedVideoClipId)).toEqual([
      'v1',
      'v2',
      'v2b',
      'v3',
    ])
    expect(afterVideoSplit[1].captionSegments?.map((s) => s.text)).toEqual([
      '캡션 1',
      '캡션 2',
      '캡션 2',
      '캡션 3',
    ])
    expect(afterVideoSplit[1].captionBoundaries?.map((b) => 3 + b * 17)).toEqual([
      6, 10, 14,
    ])
  })

  it('leaves legacy projects without defaultRole untouched by syncDefaultCaptionTracks', () => {
    const legacy: TextClip[] = [
      {
        id: 'legacy-1',
        text: '일반 캡션',
        defaultColor: '#FFFFFF',
        charColors: {},
        fontSize: 64,
        fontWeight: 700,
        strokeColor: '#000000',
        strokeWidth: 6.4,
        backgroundColor: '',
        timelineStart: 1,
        duration: 5,
        layer: 0,
        x: 0.5,
        y: 0.86,
        align: 'center',
      },
    ]
    const videos = [makeClip({ id: 'v1', timelineStart: 0, duration: 20 })]
    expect(syncDefaultCaptionTracks(videos, legacy, () => 'x')).toBe(legacy)
  })

  it('supports manual split, boundary drag with snap-back, merge, realign, and preservation during sync', () => {
    let seq = 0
    const nextSegId = () => `ms-${++seq}`
    const videos = [
      makeClip({ id: 'v1', timelineStart: 0, duration: 6 }),
      makeClip({ id: 'v2', timelineStart: 6, duration: 6 }),
    ]
    const title: TextClip = {
      id: 'title',
      text: 'Title',
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: 50,
      fontWeight: 700,
      strokeColor: '#000000',
      strokeWidth: 5,
      backgroundColor: '',
      timelineStart: 0,
      duration: 12,
      layer: 0,
      x: 0.5,
      y: 0.5,
      align: 'left',
      defaultRole: 'title',
      transition: 'shrink',
      transitionDuration: 2,
    }
    const bottom: TextClip = {
      id: 'bottom',
      text: '하단',
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: 64,
      fontWeight: 700,
      strokeColor: '#000000',
      strokeWidth: 6.4,
      backgroundColor: '',
      timelineStart: 2,
      duration: 10,
      layer: 1,
      x: 0.5,
      y: 0.86,
      align: 'center',
      defaultRole: 'bottom-caption',
      syncSegmentsToVideoClips: true,
      captionSegments: [{ id: 's0', text: '시작', charColors: {} }],
      captionBoundaries: [],
    }

    const synced = syncDefaultCaptionTracks(videos, [title, bottom], nextSegId)
    expect(synced[1].captionBoundaries?.map((b) => 2 + b * 10)).toEqual([6])

    // Manual split at 9s inside v2 (6..12) -> offset 3s from v2 start
    const splitRes = splitSegmentedCaptionAtTime(synced[1], 9, videos, nextSegId)
    expect(splitRes).not.toBeNull()
    expect(splitRes!.newSegmentIndex).toBe(2)
    expect(splitRes!.clip.captionSegments).toHaveLength(3)
    expect(splitRes!.clip.captionSegments?.[1].manualRightBoundary).toBe(true)
    expect(
      splitRes!.clip.captionSegments?.[1].manualRightOffsetFromVideoStart,
    ).toBeCloseTo(3)

    // Syncing again preserves the manual split!
    const preserved = syncDefaultCaptionTracks(
      videos,
      [synced[0], splitRes!.clip],
      nextSegId,
    )
    expect(preserved[1].captionSegments).toHaveLength(3)
    expect(
      preserved[1].captionBoundaries?.map((b) => Number((2 + b * 10).toFixed(2))),
    ).toEqual([6, 9])

    // Resolving active segment at playhead
    const segAt95 = resolveCaptionSegmentAtTime(preserved[1], 9.5)
    expect(segAt95?.segmentIndex).toBe(2)
    expect(getSegmentedCaptionBoundaries(3, preserved[1].captionBoundaries)).toHaveLength(2)

    // Trimming v1 shorter ripples v2 start to 4 -> manual split follows v2 offset (+3 = 7s)
    const rippledVideos = [
      makeClip({ id: 'v1', timelineStart: 0, duration: 4 }),
      makeClip({ id: 'v2', timelineStart: 4, duration: 6 }),
    ]
    const rippled = syncDefaultCaptionTracks(rippledVideos, preserved, nextSegId)
    expect(
      rippled[1].captionBoundaries?.map((b) => Number((2 + b * 8).toFixed(2))),
    ).toEqual([4, 7])

    // Dragging boundary 0 away from video boundary marks it manual; snapping back clears manual flag
    const draggedAway = moveSegmentedCaptionBoundary(
      rippled[1],
      0,
      (5 - 2) / 8,
      rippledVideos,
    )
    expect(draggedAway.captionSegments?.[0].manualRightBoundary).toBe(true)
    const snappedBack = moveSegmentedCaptionBoundary(
      draggedAway,
      0,
      (4 - 2) / 8,
      rippledVideos,
    )
    expect(snappedBack.captionSegments?.[0].manualRightBoundary).toBe(false)

    // Merging removes the active segment boundary
    const merged = mergeSegmentedCaptionSegment(snappedBack, 2)
    expect(merged?.clip.captionSegments).toHaveLength(2)
    expect(merged?.nextSegmentIndex).toBe(1)

    // Realigning resets manual cuts back to video boundaries
    const realigned = realignSegmentedCaptionToVideos(
      draggedAway,
      rippledVideos,
      2,
      nextSegId,
    )
    expect(realigned.captionSegments).toHaveLength(2)
    expect(realigned.captionBoundaries?.map((b) => Number((2 + b * 8).toFixed(2)))).toEqual([
      4,
    ])
  })

  it('finds video transition seams only for touching clips and skips gaps', () => {
    const clips = [
      makeClip({ id: 'v1', timelineStart: 0, duration: 5 }),
      makeClip({
        id: 'v2',
        timelineStart: 5,
        duration: 4,
        transitionIn: 'dissolve',
        transitionInDuration: 0.5,
      }),
      makeClip({
        id: 'v3',
        timelineStart: 10, // 1s gap after v2
        duration: 4,
        transitionIn: 'slide-left',
      }),
      makeClip({
        id: 'v4',
        timelineStart: 14.02, // within 0.05s tolerance
        duration: 3,
      }),
    ]
    const seams = findVideoTransitionSeams(clips)
    expect(seams).toHaveLength(2)
    expect(seams[0]).toMatchObject({
      prevClip: { id: 'v1' },
      nextClip: { id: 'v2' },
      cutTime: 5,
      transition: 'dissolve',
      duration: 0.5,
    })
    expect(seams[1]).toMatchObject({
      prevClip: { id: 'v3' },
      nextClip: { id: 'v4' },
      cutTime: 14.02,
      transition: 'none',
    })
  })

  it('clamps video transition duration safely to clip lengths', () => {
    const prev = makeClip({ id: 'v1', timelineStart: 0, duration: 0.4 })
    const next = makeClip({
      id: 'v2',
      timelineStart: 0.4,
      duration: 0.5,
      transitionIn: 'dissolve',
    })
    expect(clampVideoTransitionDuration(prev, next, 0.05)).toBeCloseTo(0.15)
    expect(clampVideoTransitionDuration(prev, next, 2.0)).toBeCloseTo(0.425)

    const nextFade = { ...next, transitionIn: 'fade' as const }
    expect(clampVideoTransitionDuration(prev, nextFade, 1.0)).toBeCloseTo(0.36)
  })

  it('resolves A->B and centered fade video transitions accurately', () => {
    const clips = [
      makeClip({
        id: 'v1',
        timelineStart: 0,
        duration: 5,
        sourceStart: 1,
        sourceDuration: 10,
        transitionIn: 'fade',
        transitionInDuration: 0.6,
      }),
      makeClip({
        id: 'v2',
        timelineStart: 5,
        duration: 5,
        transitionIn: 'dissolve',
        transitionInDuration: 0.4,
      }),
      makeClip({
        id: 'v3',
        timelineStart: 10,
        duration: 5,
        transitionIn: 'fade',
        transitionInDuration: 0.6,
      }),
      makeClip({
        id: 'v4',
        timelineStart: 15,
        duration: 5,
        transitionIn: 'slide-left',
        transitionInDuration: 0.5,
      }),
      makeClip({
        id: 'v5',
        timelineStart: 20,
        duration: 5,
        transitionIn: 'wipe-right',
        transitionInDuration: 0.5,
      }),
      makeClip({
        id: 'v6',
        timelineStart: 25,
        duration: 5,
        transitionIn: 'zoom',
        transitionInDuration: 0.4,
      }),
    ]

    // Clip 0 fade-in from black (0..0.3s -> progress 0.5..1.0)
    const startFade = resolveVideoTransitionAtTime(clips, 0)
    expect(startFade).toMatchObject({ type: 'fade', outgoingClip: null })
    expect(startFade?.progress).toBeCloseTo(0.5)
    expect(resolveVideoTransitionAtTime(clips, 0.3)).toBeNull()

    // Dissolve at cut 5.0 (5.0..5.4)
    const dissolve = resolveVideoTransitionAtTime(clips, 5.2)
    expect(dissolve).toMatchObject({
      type: 'dissolve',
      outgoingClip: { id: 'v1' },
      incomingClip: { id: 'v2' },
    })
    expect(dissolve?.progress).toBeCloseTo(0.5)
    expect(dissolve?.outgoingSourceTime).toBeCloseTo(5.98)
    expect(resolveVideoTransitionAtTime(clips, 5.45)).toBeNull()

    // Centered fade at cut 10.0 (9.7..10.3)
    const fadeOutHalf = resolveVideoTransitionAtTime(clips, 9.85)
    expect(fadeOutHalf).toMatchObject({
      type: 'fade',
      outgoingClip: { id: 'v2' },
      incomingClip: { id: 'v3' },
    })
    expect(fadeOutHalf?.progress).toBeCloseTo(0.25)
    const fadeInHalf = resolveVideoTransitionAtTime(clips, 10.15)
    expect(fadeInHalf?.progress).toBeCloseTo(0.75)

    // Slide / wipe / zoom
    expect(resolveVideoTransitionAtTime(clips, 15.25)?.type).toBe('slide-left')
    expect(resolveVideoTransitionAtTime(clips, 20.1)?.type).toBe('wipe-right')
    expect(resolveVideoTransitionAtTime(clips, 25.2)?.type).toBe('zoom')

    // Gap prevents A->B transition
    const gapClips = [
      makeClip({ id: 'a', timelineStart: 0, duration: 5 }),
      makeClip({
        id: 'b',
        timelineStart: 6,
        duration: 5,
        transitionIn: 'dissolve',
      }),
    ]
    expect(resolveVideoTransitionAtTime(gapClips, 6.1)).toBeNull()
  })

  it('clears transitionIn on rightClip when splitting a video clip', () => {
    const clips = [
      makeClip({
        id: 'v1',
        timelineStart: 0,
        duration: 8,
        transitionIn: 'dissolve',
        transitionInDuration: 0.6,
      }),
    ]
    const res = splitClipAtTime(clips, 'v1', 4, () => 'v2')
    expect(res.rightId).toBe('v2')
    expect(res.clips[0].transitionIn).toBe('dissolve')
    expect(res.clips[0].transitionInDuration).toBe(0.6)
    expect(res.clips[1].transitionIn).toBeUndefined()
    expect(res.clips[1].transitionInDuration).toBeUndefined()
  })

  it('computes fade-to-black alpha peaking at midpoint', () => {
    expect(computeFadeTransitionBlackAlpha(0)).toBeCloseTo(0)
    expect(computeFadeTransitionBlackAlpha(0.5)).toBeCloseTo(1)
    expect(computeFadeTransitionBlackAlpha(1)).toBeCloseTo(0)
    expect(computeFadeTransitionBlackAlpha(0.25)).toBeCloseTo(0.5)
    expect(computeFadeTransitionBlackAlpha(0.75)).toBeCloseTo(0.5)
  })
})
