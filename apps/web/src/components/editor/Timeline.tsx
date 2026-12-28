import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ArrowLeftToLine,
  ArrowRightToLine,
  Hash,
  Lock,
  Music,
  PanelBottomClose,
  PanelBottomOpen,
  Scissors,
  Space,
  Sparkles,
  Timer,
  Trash2,
  Type,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Slider } from '#/components/ui/slider'
import {
  MAX_TIMELINE_ZOOM,
  MIN_TIMELINE_ZOOM,
  TIMELINE_ZOOM_LEVELS,
  clampTimelineZoom,
  findActiveVideoClip,
  findVideoTransitionSeams,
  formatTimecode,
  getCounterBoundaries,
  getCounterStepValues,
  getNearestZoomIndex,
  getSegmentedCaptionBoundaries,
  getTextLayerLabel,
  moveCounterBoundary,
  stepTimelineZoom,
} from '#/editor/timelineOps'
import {
  DEFAULT_TRANSITION_DURATION,
  type MediaAsset,
  type MusicClip,
  type SelectionTarget,
  type TextClip,
  type VideoClip,
} from '#/editor/types'

interface TimelineProps {
  playhead: number
  totalDuration: number
  pxPerSec: number
  onPxPerSecChange: (val: number) => void
  onSeek: (time: number) => void
  videoClips: VideoClip[]
  textClips: TextClip[]
  musicClip: MusicClip | null
  assets: Record<string, MediaAsset>
  selection: SelectionTarget
  multiSelection?: { videoIds: string[]; textIds: string[] }
  onSelect: (target: SelectionTarget) => void
  onToggleMultiSelect?: (target: { kind: 'video' | 'text'; id: string }) => void
  onMarqueeSelect?: (sel: { videoIds: string[]; textIds: string[] }) => void
  onMoveMultiClips?: (deltaSec: number) => void
  onTrimLeft: () => void
  onTrimRight: () => void
  onSplit: () => void
  extractStart?: number | null
  onToggleExtract?: () => void
  onCancelExtract?: () => void
  onRemoveGaps: () => void
  onAddText: () => void
  onAddDynamicText?: () => void
  onAddTimerText?: () => void
  onAddCounterText?: () => void
  onUpdateCounterBoundaries?: (id: string, nextBoundaries: number[]) => void
  activeCaptionSegment?: { clipId: string; segmentIndex: number } | null
  onSelectCaptionSegment?: (
    clipId: string,
    segmentIndex: number,
    seekToSec?: number,
  ) => void
  onUpdateCaptionBoundary?: (
    clipId: string,
    boundaryIndex: number,
    nextNorm: number,
  ) => void
  onSelectVideoTransitionSeam?: (nextClipId: string, cutTime: number) => void
  onDeleteSelected: () => void
  onBeginDrag?: (label?: string) => void
  onMoveVideoClip: (id: string, nextStart: number) => void
  onMoveTextClip: (id: string, nextStart: number, nextLayer?: number) => void
  onResizeVideoClip?: (
    id: string,
    nextStart: number,
    nextDuration: number,
    nextSourceStart: number,
  ) => void
  onResizeTextClip: (id: string, nextStart: number, nextDuration: number) => void
  onDuplicateVideoClip: (id: string) => string | null
  onDuplicateTextClip: (id: string) => string | null
  onToggleTrackSelect?: (kind: 'video' | 'text' | 'music', layer?: number) => void
  videoTrackHidden?: boolean
  hiddenCaptionLayers?: number[]
  musicTrackMuted?: boolean
  videoTrackLocked?: boolean
  lockedCaptionLayers?: number[]
  musicTrackLocked?: boolean
  onToggleVideoTrackHidden?: () => void
  onToggleCaptionLayerHidden?: (layer: number) => void
  onToggleMusicTrackMuted?: () => void
  onToggleVideoTrackLocked?: () => void
  onToggleCaptionLayerLocked?: (layer: number) => void
  onToggleMusicTrackLocked?: () => void
  audioDb?: [number, number]
  collapsed?: boolean
  onToggleCollapse?: () => void
}

export function Timeline({
  playhead,
  totalDuration,
  pxPerSec,
  onPxPerSecChange,
  onSeek,
  videoClips,
  textClips,
  musicClip,
  assets,
  selection,
  multiSelection,
  onSelect,
  onToggleMultiSelect,
  onMarqueeSelect,
  onMoveMultiClips,
  onTrimLeft,
  onTrimRight,
  onSplit,
  extractStart = null,
  onToggleExtract,
  onCancelExtract,
  onRemoveGaps,
  onAddText,
  onAddDynamicText,
  onAddTimerText,
  onAddCounterText,
  onUpdateCounterBoundaries,
  activeCaptionSegment = null,
  onSelectCaptionSegment,
  onUpdateCaptionBoundary,
  onSelectVideoTransitionSeam,
  onDeleteSelected,
  onBeginDrag,
  onMoveVideoClip,
  onMoveTextClip,
  onResizeVideoClip,
  onResizeTextClip,
  onDuplicateVideoClip,
  onDuplicateTextClip,
  onToggleTrackSelect,
  videoTrackHidden = false,
  hiddenCaptionLayers = [],
  musicTrackMuted = false,
  videoTrackLocked = false,
  lockedCaptionLayers = [],
  musicTrackLocked = false,
  onToggleVideoTrackHidden,
  onToggleCaptionLayerHidden,
  onToggleMusicTrackMuted,
  onToggleVideoTrackLocked,
  onToggleCaptionLayerLocked,
  onToggleMusicTrackLocked,
  audioDb = [-60, -60],
  collapsed = false,
  onToggleCollapse,
}: TimelineProps) {
  const tracksRef = useRef<HTMLDivElement | null>(null)
  const tracksAreaRef = useRef<HTMLDivElement | null>(null)
  const marqueeRef = useRef<{
    startClientX: number
    startClientY: number
    startLocalX: number
    startLocalY: number
    hasMoved: boolean
  } | null>(null)
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const [snapLineTime, setSnapLineTime] = useState<number | null>(null)
  const counterDragRef = useRef<{
    clipId: string
    boundaryIdx: number
    startX: number
    origBoundaries: number[]
    clipStart: number
    clipDuration: number
    clipWidthPx: number
  } | null>(null)
  const captionBoundaryDragRef = useRef<{
    clipId: string
    boundaryIdx: number
    startX: number
    origBoundaries: number[]
    clipStart: number
    clipDuration: number
    clipWidthPx: number
  } | null>(null)
  const dragRef = useRef<{
    kind: 'video' | 'text'
    mode: 'move' | 'resize-left' | 'resize-right'
    id: string
    startX: number
    startY: number
    origStart: number
    origSourceStart: number
    origSourceDuration: number
    origLayer: number
    duration: number
    altCopy: boolean
    lastDeltaSec: number
    hasMoved: boolean
  } | null>(null)
  const textLayerCount = Math.max(
    1,
    ...textClips.map((t) => (t.layer ?? 0) + 1),
  )
  const displayedTextLayers = Array.from(
    { length: textLayerCount },
    (_, idx) => textLayerCount - 1 - idx,
  )
  const timelineLength = Math.max(totalDuration + 4, 15)
  const trackWidthPx = Math.max(800, timelineLength * pxPerSec)

  const [peakHoldDb, setPeakHoldDb] = useState<[number, number]>([-60, -60])
  const peakHoldTimeRef = useRef<[number, number]>([0, 0])

  useEffect(() => {
    const now = performance.now()
    setPeakHoldDb((prev) => {
      let next0 = prev[0]
      let next1 = prev[1]
      if (audioDb[0] >= prev[0]) {
        next0 = audioDb[0]
        peakHoldTimeRef.current[0] = now
      } else if (now - peakHoldTimeRef.current[0] > 1200) {
        next0 = Math.max(audioDb[0], prev[0] - 1.5)
      }
      if (audioDb[1] >= prev[1]) {
        next1 = audioDb[1]
        peakHoldTimeRef.current[1] = now
      } else if (now - peakHoldTimeRef.current[1] > 1200) {
        next1 = Math.max(audioDb[1], prev[1] - 1.5)
      }
      if (next0 === prev[0] && next1 === prev[1]) return prev
      return [next0, next1]
    })
  }, [audioDb])

  useEffect(() => {
    const el = tracksRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (delta !== 0) {
        e.preventDefault()
        el.scrollLeft += delta
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Auto-scroll timeline horizontally when playhead crosses visible left/right bounds
  useEffect(() => {
    const el = tracksRef.current
    if (!el) return
    const playheadX = playhead * pxPerSec
    const viewLeft = el.scrollLeft
    const viewRight = viewLeft + el.clientWidth
    const margin = Math.min(48, el.clientWidth * 0.15)

    if (playheadX > viewRight - margin) {
      el.scrollLeft = playheadX - el.clientWidth + margin
    } else if (playheadX < viewLeft + margin) {
      el.scrollLeft = Math.max(0, playheadX - margin)
    }
  }, [playhead, pxPerSec])

  const handleFitZoom = () => {
    const el = tracksRef.current
    if (!el || totalDuration <= 0) return
    const available = Math.max(300, el.clientWidth - 40)
    const raw = clampTimelineZoom(available / Math.max(totalDuration, 1))
    const target = raw < 10 ? Math.round(raw * 10) / 10 : Math.round(raw)
    onPxPerSecChange(target)
  }

  const handleScrub = (clientX: number) => {
    const el = tracksRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const x = clientX - rect.left + el.scrollLeft
    const time = Math.max(0, Math.min(timelineLength, x / pxPerSec))
    onSeek(time)
  }

  const handlePointerDownRuler = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    handleScrub(e.clientX)
  }

  const handlePointerMoveRuler = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return
    handleScrub(e.clientX)
  }

  const getSnapTargets = (
    kind: 'video' | 'text',
    id: string,
    includeSelfTransitionEnd = false,
  ) => {
    const targets = [0, playhead]
    for (const c of videoClips) {
      if (kind === 'video' && c.id === id) continue
      targets.push(c.timelineStart, c.timelineStart + c.duration)
    }
    for (const t of textClips) {
      const isSelf = kind === 'text' && t.id === id
      if (isSelf) {
        if (includeSelfTransitionEnd && (t.transition ?? 'none') !== 'none') {
          const transDur = Math.max(
            0.05,
            t.transitionDuration ?? DEFAULT_TRANSITION_DURATION,
          )
          targets.push(t.timelineStart + transDur)
          if (t.transitionEndBehavior === 'fade-out') {
            targets.push(
              t.timelineStart +
                Math.max(0, t.fadeOutStart ?? 0) +
                Math.max(0.05, t.fadeOutDuration ?? transDur),
            )
          }
        }
        continue
      }
      targets.push(t.timelineStart, t.timelineStart + t.duration)
      if ((t.transition ?? 'none') !== 'none') {
        const transDur = Math.max(
          0.05,
          t.transitionDuration ?? DEFAULT_TRANSITION_DURATION,
        )
        targets.push(t.timelineStart + transDur)
        if (t.transitionEndBehavior === 'fade-out') {
          targets.push(
            t.timelineStart +
              Math.max(0, t.fadeOutStart ?? 0) +
              Math.max(0.05, t.fadeOutDuration ?? transDur),
          )
        }
      }
    }
    return targets
  }

  const snapTime = (
    rawTime: number,
    kind: 'video' | 'text',
    id: string,
    includeSelfTransitionEnd = false,
  ) => {
    const clamped = Math.max(0, rawTime)
    const snapThreshold = 12 / pxPerSec
    const targets = getSnapTargets(kind, id, includeSelfTransitionEnd)
    let best = clamped
    let bestDist = snapThreshold
    let snapped = false
    for (const target of targets) {
      const dist = Math.abs(clamped - target)
      if (dist < bestDist) {
        best = target
        bestDist = dist
        snapped = true
      }
    }
    setSnapLineTime(snapped ? best : null)
    return best
  }

  const snapMoveStart = (
    rawStart: number,
    duration: number,
    kind: 'video' | 'text',
    id: string,
  ) => {
    const clampedStart = Math.max(0, rawStart)
    const rawEnd = clampedStart + duration
    const snapThreshold = 12 / pxPerSec
    const targets = getSnapTargets(kind, id, false)
    let bestStart = clampedStart
    let bestDist = snapThreshold
    let snapLine: number | null = null
    for (const target of targets) {
      const leftDist = Math.abs(clampedStart - target)
      if (leftDist < bestDist) {
        bestStart = target
        bestDist = leftDist
        snapLine = target
      }
      const rightStart = target - duration
      if (rightStart >= -1e-6) {
        const rightDist = Math.abs(rawEnd - target)
        if (rightDist < bestDist) {
          bestStart = Math.max(0, rightStart)
          bestDist = rightDist
          snapLine = target
        }
      }
    }
    setSnapLineTime(snapLine)
    return bestStart
  }

  const isClipInMulti = (kind: 'video' | 'text', id: string) =>
    kind === 'video'
      ? Boolean(multiSelection?.videoIds.includes(id))
      : Boolean(multiSelection?.textIds.includes(id))

  const isTrackLocked = (kind: 'video' | 'text', layer = 0) =>
    kind === 'video' ? videoTrackLocked : lockedCaptionLayers.includes(layer)

  const startClipDrag = (
    e: React.PointerEvent<HTMLElement>,
    kind: 'video' | 'text',
    id: string,
    origStart: number,
    duration: number,
    origLayer = 0,
    mode: 'move' | 'resize-left' | 'resize-right' = 'move',
    origSourceStart = 0,
    origSourceDuration = duration,
  ) => {
    e.stopPropagation()
    if (isTrackLocked(kind, origLayer)) {
      return
    }
    if (e.shiftKey && mode === 'move' && onToggleMultiSelect) {
      onToggleMultiSelect({ kind, id })
      return
    }
    if (!isClipInMulti(kind, id)) {
      onSelect({ kind, id })
    }
    dragRef.current = {
      kind,
      mode,
      id,
      startX: e.clientX,
      startY: e.clientY,
      origStart,
      origSourceStart,
      origSourceDuration,
      origLayer,
      duration,
      altCopy: mode === 'move' && e.altKey,
      lastDeltaSec: 0,
      hasMoved: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const moveClipDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag || e.buttons !== 1) return
    if (!drag.hasMoved) {
      if (
        Math.abs(e.clientX - drag.startX) < 3 &&
        Math.abs(e.clientY - drag.startY) < 3
      ) {
        return
      }
      drag.hasMoved = true
      const isMultiMove =
        drag.mode === 'move' &&
        !drag.altCopy &&
        isClipInMulti(drag.kind, drag.id) &&
        Boolean(onMoveMultiClips) &&
        (multiSelection?.videoIds.length ?? 0) +
          (multiSelection?.textIds.length ?? 0) >
          1
      const dragLabel = drag.altCopy
        ? '클립 복제 이동'
        : isMultiMove
          ? '다중 클립 이동'
          : drag.mode === 'move'
            ? drag.kind === 'video'
              ? '영상 클립 이동'
              : '캡션 이동'
            : drag.kind === 'video'
              ? '영상 길이 조절'
              : '캡션 길이 조절'
      onBeginDrag?.(dragLabel)
      if (drag.altCopy) {
        const dupId =
          drag.kind === 'video'
            ? onDuplicateVideoClip(drag.id)
            : onDuplicateTextClip(drag.id)
        if (dupId) {
          drag.id = dupId
          onSelect({ kind: drag.kind, id: dupId })
        }
      }
    }

    const deltaSec = (e.clientX - drag.startX) / pxPerSec

    if (
      drag.mode === 'move' &&
      !drag.altCopy &&
      isClipInMulti(drag.kind, drag.id) &&
      onMoveMultiClips &&
      (multiSelection?.videoIds.length ?? 0) +
        (multiSelection?.textIds.length ?? 0) >
        1
    ) {
      const stepDelta = deltaSec - drag.lastDeltaSec
      drag.lastDeltaSec = deltaSec
      onMoveMultiClips(stepDelta)
      return
    }

    if (drag.kind === 'video' && drag.mode === 'resize-left' && onResizeVideoClip) {
      const origEnd = drag.origStart + drag.duration
      const minStart = drag.origStart - drag.origSourceStart
      const maxStart = origEnd - 0.1
      const rawStart = Math.max(minStart, Math.min(maxStart, drag.origStart + deltaSec))
      const snappedStart = Math.max(
        minStart,
        Math.min(maxStart, snapTime(rawStart, 'video', drag.id)),
      )
      const nextSourceStart = drag.origSourceStart + (snappedStart - drag.origStart)
      onResizeVideoClip(
        drag.id,
        snappedStart,
        origEnd - snappedStart,
        nextSourceStart,
      )
      return
    }

    if (drag.kind === 'video' && drag.mode === 'resize-right' && onResizeVideoClip) {
      const minEnd = drag.origStart + 0.1
      const maxEnd =
        drag.origStart + (drag.origSourceDuration - drag.origSourceStart)
      const rawEnd = Math.max(
        minEnd,
        Math.min(maxEnd, drag.origStart + drag.duration + deltaSec),
      )
      const snappedEnd = Math.max(
        minEnd,
        Math.min(maxEnd, snapTime(rawEnd, 'video', drag.id)),
      )
      onResizeVideoClip(
        drag.id,
        drag.origStart,
        snappedEnd - drag.origStart,
        drag.origSourceStart,
      )
      return
    }

    if (drag.kind === 'text' && drag.mode === 'resize-left') {
      const origEnd = drag.origStart + drag.duration
      const rawStart = Math.min(origEnd - 0.1, drag.origStart + deltaSec)
      const snappedStart = Math.min(
        origEnd - 0.1,
        snapTime(rawStart, 'text', drag.id),
      )
      onResizeTextClip(drag.id, snappedStart, origEnd - snappedStart)
      return
    }

    if (drag.kind === 'text' && drag.mode === 'resize-right') {
      const rawEnd = Math.max(
        drag.origStart + 0.1,
        drag.origStart + drag.duration + deltaSec,
      )
      const snappedEnd = Math.max(
        drag.origStart + 0.1,
        snapTime(rawEnd, 'text', drag.id, true),
      )
      onResizeTextClip(drag.id, drag.origStart, snappedEnd - drag.origStart)
      return
    }

    const nextStart = snapMoveStart(
      drag.origStart + deltaSec,
      drag.duration,
      drag.kind,
      drag.id,
    )
    if (drag.kind === 'video') {
      onMoveVideoClip(drag.id, nextStart)
    } else {
      const layerDelta = Math.round((drag.startY - e.clientY) / 36)
      const nextLayer = Math.max(
        0,
        Math.min(textLayerCount, drag.origLayer + layerDelta),
      )
      onMoveTextClip(drag.id, nextStart, nextLayer)
    }
  }

  const endClipDrag = () => {
    dragRef.current = null
    setSnapLineTime(null)
  }

  const rulerStep =
    pxPerSec >= 120
      ? 0.5
      : pxPerSec >= 60
        ? 1
        : pxPerSec >= 25
          ? 2
          : pxPerSec >= 10
            ? 5
            : pxPerSec >= 4
              ? 10
              : pxPerSec >= 2
                ? 30
                : 60
  const rulerTicks: number[] = []
  for (let t = 0; t <= timelineLength; t += rulerStep) {
    rulerTicks.push(Number(t.toFixed(1)))
  }

  const hasVideoSelection = selection?.kind === 'video'
  const selectedTextForSplit =
    selection?.kind === 'text'
      ? textClips.find((t) => t.id === selection.id)
      : undefined
  const canSplitSelectedText = Boolean(
    selectedTextForSplit &&
      !lockedCaptionLayers.includes(selectedTextForSplit.layer ?? 0) &&
      selectedTextForSplit.defaultRole !== 'title',
  )
  const canSplit = hasVideoSelection || canSplitSelectedText

  return (
    <div className="flex flex-col w-full min-w-0 overflow-hidden border-t border-zinc-800 bg-zinc-950 select-none">
      {/* Timeline Action Bar */}
      {!collapsed && (
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800/80 bg-zinc-900/70">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hasVideoSelection}
            onClick={onTrimLeft}
            className="h-7 px-2.5 text-xs border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
            title="플레이헤드 기준으로 클립 왼쪽 자르기 (단축키: Q 또는 [)"
          >
            <ArrowLeftToLine className="w-3.5 h-3.5 mr-1 text-sky-400" />
            왼쪽 제거
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hasVideoSelection}
            onClick={onTrimRight}
            className="h-7 px-2.5 text-xs border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
            title="플레이헤드 기준으로 클립 오른쪽 자르기 (단축키: W 또는 ])"
          >
            <ArrowRightToLine className="w-3.5 h-3.5 mr-1 text-sky-400" />
            오른쪽 제거
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canSplit}
            onClick={onSplit}
            className="h-7 px-2.5 text-xs border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
            title="플레이헤드 위치에서 영상 클립 또는 캡션 구간 분리하기 (단축키: Ctrl+K 또는 S)"
          >
            <Scissors className="w-3.5 h-3.5 mr-1 text-amber-400" />
            분리
          </Button>
          {onToggleExtract && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant={extractStart !== null ? 'default' : 'outline'}
                disabled={videoClips.length === 0}
                onClick={onToggleExtract}
                className={`h-7 px-2.5 text-xs ${
                  extractStart !== null
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100'
                }`}
                title="플레이헤드로 시작/종료 지점을 지정해 가운데 구간을 들어내고 이어붙입니다 (단축키: E)"
              >
                <Scissors className="w-3.5 h-3.5 mr-1 text-rose-300" />
                {extractStart !== null ? '들어내기 종료 (E)' : '들어내기'}
              </Button>
              {extractStart !== null && onCancelExtract && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  onClick={onCancelExtract}
                  className="h-7 w-7 text-zinc-400 hover:text-white hover:bg-zinc-800"
                  title="구간 들어내기 취소 (Esc)"
                >
                  <X className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={videoClips.length === 0}
            onClick={onRemoveGaps}
            className="h-7 px-2.5 text-xs border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
            title="모든 비디오 클립 사이의 공백을 한 번에 제거합니다"
          >
            <Space className="w-3.5 h-3.5 mr-1 text-emerald-400" />
            공백 제거
          </Button>

          <div className="h-4 w-px bg-zinc-800 mx-1" />

          {onAddDynamicText && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onAddDynamicText}
              className="h-7 px-2.5 text-xs border-amber-600/50 bg-zinc-900 hover:bg-amber-950/40 text-amber-200"
              title="축소·확대 트랜지션이 적용된 전체화면 텍스트 추가"
            >
              <Sparkles className="w-3.5 h-3.5 mr-1 text-amber-400" />
              타이틀
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onAddText}
            className="h-7 px-2.5 text-xs border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
            title="캡션 추가 (단축키: T)"
          >
            <Type className="w-3.5 h-3.5 mr-1 text-violet-400" />
            캡션
          </Button>
          {onAddTimerText && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onAddTimerText}
              className="h-7 px-2.5 text-xs border-emerald-600/50 bg-zinc-900 hover:bg-emerald-950/40 text-emerald-200"
              title="시작 위치부터 00:00.00으로 카운트업되는 타이머 초시계 추가"
            >
              <Timer className="w-3.5 h-3.5 mr-1 text-emerald-400" />
              타이머
            </Button>
          )}
          {onAddCounterText && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onAddCounterText}
              className="h-7 px-2.5 text-xs border-cyan-600/50 bg-zinc-900 hover:bg-cyan-950/40 text-cyan-200"
              title="시작/종료 숫자 및 구간 유지 시간을 조절할 수 있는 카운터 추가"
            >
              <Hash className="w-3.5 h-3.5 mr-1 text-cyan-400" />
              카운터
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={
              !selection &&
              (multiSelection?.videoIds.length ?? 0) +
                (multiSelection?.textIds.length ?? 0) ===
                0
            }
            onClick={onDeleteSelected}
            className="h-7 px-2 text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-950/40"
            title="선택한 클립 삭제 (Delete)"
          >
            <Trash2 className="w-3.5 h-3.5 mr-1" />
            삭제
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={pxPerSec <= MIN_TIMELINE_ZOOM}
            onClick={() => onPxPerSecChange(stepTimelineZoom(pxPerSec, -1))}
            className="h-6 w-6 text-zinc-400 hover:text-zinc-100"
            title="타임라인 축소 (단축키: -)"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </Button>
          <div
            className="flex items-center px-1"
            title="타임라인 확대/축소 슬라이더"
          >
            <Slider
              min={0}
              max={TIMELINE_ZOOM_LEVELS.length - 1}
              step={1}
              value={[getNearestZoomIndex(pxPerSec)]}
              onValueChange={(val) => {
                const rawIdx = Array.isArray(val) ? val[0] : val
                const idx = Math.max(
                  0,
                  Math.min(
                    TIMELINE_ZOOM_LEVELS.length - 1,
                    Math.round(rawIdx),
                  ),
                )
                onPxPerSecChange(TIMELINE_ZOOM_LEVELS[idx])
              }}
              className="w-28 **:data-[slot=slider-track]:h-1.5 **:data-[slot=slider-track]:bg-zinc-700 **:data-[slot=slider-range]:bg-sky-500 **:data-[slot=slider-thumb]:border-sky-400"
            />
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={pxPerSec >= MAX_TIMELINE_ZOOM}
            onClick={() => onPxPerSecChange(stepTimelineZoom(pxPerSec, 1))}
            className="h-6 w-6 text-zinc-400 hover:text-zinc-100"
            title="타임라인 확대 (단축키: =)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={totalDuration <= 0}
            onClick={handleFitZoom}
            className="h-6 px-2 text-[11px] border-zinc-700 text-zinc-300 hover:bg-zinc-800"
            title="전체 영상 길이에 맞춰 타임라인 축소/확대"
          >
            전체 맞춤
          </Button>
          <span className="text-[11px] font-mono text-zinc-400 w-14 text-right">
            {pxPerSec < 10 && !Number.isInteger(pxPerSec)
              ? pxPerSec.toFixed(1)
              : Math.round(pxPerSec)}
            px/s
          </span>
        </div>
      </div>
      )}

      {/* Scrollable Tracks */}
      <div className="flex w-full min-w-0 overflow-hidden">
        {/* Track Labels */}
        <div className="w-36 shrink-0 border-r border-zinc-800 bg-zinc-900/40 flex flex-col">
          <div className="h-7 border-b border-zinc-800 px-2 flex items-center justify-between gap-1 text-[10px] font-mono text-zinc-500">
            <span>{formatTimecode(playhead)}</span>
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                className="flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-sans text-zinc-300 hover:text-white hover:bg-zinc-800"
                title={
                  collapsed
                    ? '타임라인 펼치기'
                    : '타임라인 접기 (미리보기 최대화)'
                }
              >
                {collapsed ? (
                  <>
                    <PanelBottomOpen className="w-3 h-3" />
                    <span>펼치기</span>
                  </>
                ) : (
                  <>
                    <PanelBottomClose className="w-3 h-3" />
                    <span>접기</span>
                  </>
                )}
              </button>
            )}
          </div>
          {!collapsed && displayedTextLayers.map((layerIdx) => {
            const isHidden = hiddenCaptionLayers.includes(layerIdx)
            const isLocked = lockedCaptionLayers.includes(layerIdx)
            const isTitleLayer = layerIdx === 0
            return (
              <div
                key={`text-label-${layerIdx}`}
                onClick={() => {
                  if (!isLocked) onToggleTrackSelect?.('text', layerIdx)
                }}
                className={`h-9 border-b border-zinc-800/70 px-2 flex items-center gap-1.5 text-xs ${
                  isLocked
                    ? 'cursor-not-allowed bg-zinc-900/70 text-zinc-400'
                    : 'cursor-pointer hover:bg-zinc-800/40'
                } ${
                  isHidden
                    ? 'text-zinc-500'
                    : isTitleLayer
                      ? 'text-amber-300'
                      : 'text-violet-300'
                }`}
                title={
                  isLocked
                    ? '잠긴 트랙 (자물쇠를 눌러 잠금 해제)'
                    : '클릭하여 이 트랙의 모든 캡션 선택/해제'
                }
              >
                <input
                  type="checkbox"
                  checked={!isHidden}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => onToggleCaptionLayerHidden?.(layerIdx)}
                  className={`h-3.5 w-3.5 cursor-pointer shrink-0 ${
                    isTitleLayer ? 'accent-amber-500' : 'accent-violet-500'
                  }`}
                  title="캡션 레이어 보이기/숨기기"
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleCaptionLayerLocked?.(layerIdx)
                  }}
                  className={`p-0.5 rounded hover:bg-zinc-700/60 shrink-0 ${
                    isLocked ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                  title={isLocked ? '트랙 잠금 해제' : '트랙 잠금'}
                >
                  {isLocked ? (
                    <Lock className="w-3 h-3" />
                  ) : (
                    <Unlock className="w-3 h-3" />
                  )}
                </button>
                {isTitleLayer ? (
                  <Sparkles className="w-3 h-3 shrink-0" />
                ) : (
                  <Type className="w-3 h-3 shrink-0" />
                )}
                <span className="truncate">{getTextLayerLabel(layerIdx)}</span>
              </div>
            )
          })}
          <div
            onClick={() => {
              if (!videoTrackLocked) onToggleTrackSelect?.('video')
            }}
            className={`h-14 ${
              collapsed ? '' : 'border-b border-zinc-800/70'
            } px-2 flex items-center gap-1.5 text-xs ${
              videoTrackLocked
                ? 'cursor-not-allowed bg-zinc-900/70 text-zinc-400'
                : 'cursor-pointer hover:bg-zinc-800/40'
            } ${videoTrackHidden ? 'text-zinc-500' : 'text-sky-300'}`}
            title={
              videoTrackLocked
                ? '잠긴 트랙 (자물쇠를 눌러 잠금 해제)'
                : '클릭하여 모든 비디오 클립 선택/해제'
            }
          >
            <input
              type="checkbox"
              checked={!videoTrackHidden}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggleVideoTrackHidden?.()}
              className="h-3.5 w-3.5 accent-sky-500 cursor-pointer shrink-0"
              title="비디오 트랙 보이기/숨기기"
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onToggleVideoTrackLocked?.()
              }}
              className={`p-0.5 rounded hover:bg-zinc-700/60 shrink-0 ${
                videoTrackLocked
                  ? 'text-amber-400'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
              title={videoTrackLocked ? '비디오 트랙 잠금 해제' : '비디오 트랙 잠금'}
            >
              {videoTrackLocked ? (
                <Lock className="w-3 h-3" />
              ) : (
                <Unlock className="w-3 h-3" />
              )}
            </button>
            <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
            <span className="truncate">비디오</span>
          </div>
          {!collapsed && (
          <div
            onClick={() => {
              if (!musicTrackLocked) onToggleTrackSelect?.('music')
            }}
            className={`h-11 px-2 flex items-center gap-1.5 text-xs ${
              musicTrackLocked
                ? 'cursor-not-allowed bg-zinc-900/70 text-zinc-400'
                : 'cursor-pointer hover:bg-zinc-800/40'
            } ${musicTrackMuted ? 'text-zinc-500' : 'text-emerald-300'}`}
            title={
              musicTrackLocked
                ? '잠긴 트랙 (자물쇠를 눌러 잠금 해제)'
                : '클릭하여 음악 트랙 선택/해제'
            }
          >
            <input
              type="checkbox"
              checked={!musicTrackMuted}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggleMusicTrackMuted?.()}
              className="h-3.5 w-3.5 accent-emerald-500 cursor-pointer shrink-0"
              title="음악 트랙 소리 켜기/끄기"
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onToggleMusicTrackLocked?.()
              }}
              className={`p-0.5 rounded hover:bg-zinc-700/60 shrink-0 ${
                musicTrackLocked
                  ? 'text-amber-400'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
              title={musicTrackLocked ? '음악 트랙 잠금 해제' : '음악 트랙 잠금'}
            >
              {musicTrackLocked ? (
                <Lock className="w-3 h-3" />
              ) : (
                <Unlock className="w-3 h-3" />
              )}
            </button>
            <Music className="w-3 h-3 shrink-0" />
            <span className="truncate">음악</span>
          </div>
          )}
        </div>

        {/* Timeline Canvas Area */}
        <div
          ref={tracksRef}
          className="relative flex-1 min-w-0 overflow-x-auto bg-zinc-950"
        >
          <div
            className="relative"
            style={{ width: `${trackWidthPx}px` }}
          >
            {/* Ruler */}
            <div
              onPointerDown={handlePointerDownRuler}
              onPointerMove={handlePointerMoveRuler}
              className="relative h-7 border-b border-zinc-800 bg-zinc-900/50 cursor-ew-resize"
            >
              {rulerTicks.map((t) => (
                <div
                  key={t}
                  className="absolute top-0 bottom-0 border-l border-zinc-700/70 pl-1 text-[10px] font-mono text-zinc-400 flex items-center"
                  style={{ left: `${t * pxPerSec}px` }}
                >
                  {t}s
                </div>
              ))}
            </div>

            {/* Marquee-selectable Tracks Wrapper (Captions + Video) */}
            <div
              ref={tracksAreaRef}
              className="relative"
              onPointerDown={(e) => {
                if (e.button !== 0) return
                const area = tracksAreaRef.current
                if (!area) return
                const rect = area.getBoundingClientRect()
                marqueeRef.current = {
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startLocalX: e.clientX - rect.left,
                  startLocalY: e.clientY - rect.top,
                  hasMoved: false,
                }
                area.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                const m = marqueeRef.current
                const area = tracksAreaRef.current
                if (!m || !area || e.buttons !== 1) return
                const dx = e.clientX - m.startClientX
                const dy = e.clientY - m.startClientY
                if (!m.hasMoved) {
                  if (Math.hypot(dx, dy) < 5) return
                  m.hasMoved = true
                }
                const rect = area.getBoundingClientRect()
                const curLocalX = Math.max(
                  0,
                  Math.min(rect.width, e.clientX - rect.left),
                )
                const curLocalY = Math.max(
                  0,
                  Math.min(rect.height, e.clientY - rect.top),
                )
                const left = Math.min(m.startLocalX, curLocalX)
                const top = Math.min(m.startLocalY, curLocalY)
                const width = Math.abs(curLocalX - m.startLocalX)
                const height = Math.abs(curLocalY - m.startLocalY)
                setMarqueeBox({ left, top, width, height })

                const selRect = {
                  left: rect.left + left,
                  right: rect.left + left + width,
                  top: rect.top + top,
                  bottom: rect.top + top + height,
                }
                const videoIds: string[] = []
                const textIds: string[] = []
                const nodes = area.querySelectorAll<HTMLElement>(
                  '[data-clip-kind][data-clip-id]',
                )
                nodes.forEach((node) => {
                  const r = node.getBoundingClientRect()
                  const intersects =
                    r.left <= selRect.right &&
                    r.right >= selRect.left &&
                    r.top <= selRect.bottom &&
                    r.bottom >= selRect.top
                  if (!intersects) return
                  if (node.dataset.clipLocked === 'true') return
                  const kind = node.dataset.clipKind
                  const id = node.dataset.clipId
                  if (!id) return
                  if (kind === 'video') videoIds.push(id)
                  if (kind === 'text') textIds.push(id)
                })
                onMarqueeSelect?.({ videoIds, textIds })
              }}
              onPointerUp={(e) => {
                const m = marqueeRef.current
                marqueeRef.current = null
                setMarqueeBox(null)
                if (m && !m.hasMoved) {
                  onMarqueeSelect?.({ videoIds: [], textIds: [] })
                  handleScrub(e.clientX)
                }
              }}
              onPointerCancel={() => {
                marqueeRef.current = null
                setMarqueeBox(null)
              }}
            >
            {/* Caption Multi-Layer Tracks */}
            {!collapsed && displayedTextLayers.map((layerIdx) => (
              <div
                key={`text-track-${layerIdx}`}
                className="relative h-9 border-b border-zinc-800/70 bg-zinc-950/80"
              >
                {textClips
                  .filter((t) => (t.layer ?? 0) === layerIdx)
                  .map((t) => {
                    const isSelected =
                      (selection?.kind === 'text' && selection.id === t.id) ||
                      isClipInMulti('text', t.id)
                    const isAutoSyncedDefault = Boolean(t.defaultRole)
                    const isSegmentedCaption =
                      Array.isArray(t.captionSegments) &&
                      t.captionSegments.length > 0
                    const isLocked = lockedCaptionLayers.includes(layerIdx)
                    const left = t.timelineStart * pxPerSec
                    const width = Math.max(24, t.duration * pxPerSec)
                    return (
                      <div
                        key={t.id}
                        role="button"
                        tabIndex={0}
                        data-clip-kind="text"
                        data-clip-id={t.id}
                        data-clip-locked={isLocked ? 'true' : 'false'}
                        onPointerDown={(e) => {
                          if (isAutoSyncedDefault) {
                            e.stopPropagation()
                            if (isLocked) return
                            onSelect({ kind: 'text', id: t.id })
                            return
                          }
                          startClipDrag(
                            e,
                            'text',
                            t.id,
                            t.timelineStart,
                            t.duration,
                            t.layer ?? 0,
                            'move',
                          )
                        }}
                        onPointerMove={
                          isAutoSyncedDefault ? undefined : moveClipDrag
                        }
                        onPointerUp={
                          isAutoSyncedDefault ? undefined : endClipDrag
                        }
                        onPointerCancel={
                          isAutoSyncedDefault ? undefined : endClipDrag
                        }
                        style={{ left: `${left}px`, width: `${width}px` }}
                        className={`group absolute top-1 bottom-1 rounded ${
                          t.isCounter || isSegmentedCaption
                            ? 'px-0 overflow-hidden'
                            : 'px-2.5 overflow-hidden'
                        } flex items-center text-left text-xs truncate border transition-colors ${
                          isLocked
                            ? 'opacity-65 cursor-not-allowed'
                            : isAutoSyncedDefault
                              ? 'cursor-pointer'
                              : 'cursor-grab active:cursor-grabbing'
                        } ${
                          isSelected
                            ? t.isDynamic
                              ? 'bg-amber-600/40 border-amber-400 text-white ring-1 ring-amber-400/50'
                              : t.isTimer
                                ? 'bg-emerald-600/40 border-emerald-400 text-white ring-1 ring-emerald-400/50'
                                : t.isCounter
                                  ? 'bg-cyan-600/40 border-cyan-400 text-white ring-1 ring-cyan-400/50'
                                  : 'bg-violet-600/40 border-violet-400 text-white ring-1 ring-violet-400/50'
                            : t.isDynamic
                              ? 'bg-amber-950/60 border-amber-700/60 text-amber-200 hover:border-amber-500'
                              : t.isTimer
                                ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200 hover:border-emerald-500'
                                : t.isCounter
                                  ? 'bg-cyan-950/60 border-cyan-700/60 text-cyan-200 hover:border-cyan-500'
                                  : 'bg-violet-950/60 border-violet-700/60 text-violet-200 hover:border-violet-500'
                        }`}
                      >
                        {!isAutoSyncedDefault && (
                        <div
                          onPointerDown={(e) =>
                            startClipDrag(
                              e,
                              'text',
                              t.id,
                              t.timelineStart,
                              t.duration,
                              t.layer ?? 0,
                              'resize-left',
                            )
                          }
                          onPointerMove={moveClipDrag}
                          onPointerUp={endClipDrag}
                          onPointerCancel={endClipDrag}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            if (isLocked) return
                            const targetVideo =
                              findActiveVideoClip(videoClips, playhead) ??
                              videoClips.find(
                                (v) =>
                                  t.timelineStart < v.timelineStart + v.duration &&
                                  t.timelineStart + t.duration > v.timelineStart,
                              )
                            if (!targetVideo) return
                            onBeginDrag?.('캡션 왼쪽 경계 맞춤')
                            const end = t.timelineStart + t.duration
                            const nextStart = targetVideo.timelineStart
                            const nextDuration = Math.max(0.1, end - nextStart)
                            onResizeTextClip(t.id, nextStart, nextDuration)
                          }}
                          className="absolute left-0 top-0 bottom-0 z-30 w-2 cursor-ew-resize hover:bg-violet-400/50 rounded-l"
                          title="왼쪽 경계 드래그로 시작/길이 조절 (더블클릭: 현재 영상 클립 왼쪽 맞춤)"
                        />
                        )}
                        {t.defaultRole === 'title' &&
                          (t.transition ?? 'none') !== 'none' && (
                            <div
                              className="pointer-events-none absolute left-0 top-0 bottom-0 z-0 bg-amber-400/20 border-r border-amber-300/80"
                              style={{
                                width: `${
                                  Math.min(
                                    t.duration,
                                    Math.max(
                                      0.05,
                                      t.transitionDuration ??
                                        DEFAULT_TRANSITION_DURATION,
                                    ),
                                  ) * pxPerSec
                                }px`,
                              }}
                            />
                          )}
                        {isSegmentedCaption ? (
                          (() => {
                            const segs = t.captionSegments ?? []
                            const sBounds = getSegmentedCaptionBoundaries(
                              segs.length,
                              t.captionBoundaries,
                            )
                            return (
                              <>
                                <div className="absolute inset-0">
                                  {segs.map((seg, idx) => {
                                    const sB = idx === 0 ? 0 : sBounds[idx - 1]
                                    const eB =
                                      idx === segs.length - 1 ? 1 : sBounds[idx]
                                    const segStartSec =
                                      t.timelineStart + sB * t.duration
                                    const segEndSec =
                                      t.timelineStart + eB * t.duration
                                    const isActiveSeg =
                                      isSelected &&
                                      activeCaptionSegment?.clipId === t.id &&
                                      activeCaptionSegment.segmentIndex === idx
                                    const cellW = (eB - sB) * width
                                    return (
                                      <div
                                        key={seg.id}
                                        onPointerDown={(e) => {
                                          e.stopPropagation()
                                          if (isLocked) return
                                          const playheadOutside =
                                            playhead < segStartSec - 0.001 ||
                                            playhead >= segEndSec - 0.001
                                          onSelectCaptionSegment?.(
                                            t.id,
                                            idx,
                                            playheadOutside
                                              ? segStartSec
                                              : undefined,
                                          )
                                        }}
                                        style={{
                                          left: `${sB * 100}%`,
                                          width: `${(eB - sB) * 100}%`,
                                        }}
                                        className={`absolute top-0 bottom-0 flex items-center px-1.5 text-[11px] truncate transition-colors ${
                                          isActiveSeg
                                            ? 'bg-violet-400/35 text-white ring-1 ring-inset ring-violet-200/80'
                                            : idx % 2 === 1
                                              ? 'bg-violet-400/10'
                                              : ''
                                        } ${
                                          isLocked
                                            ? 'cursor-not-allowed'
                                            : 'cursor-pointer hover:bg-violet-400/20'
                                        }`}
                                        title={`구간 ${idx + 1}: ${seg.text || '(빈 구간)'} (${segStartSec.toFixed(2)}s ~ ${segEndSec.toFixed(2)}s)`}
                                      >
                                        {cellW >= 24 && (
                                          <span className="truncate pointer-events-none">
                                            {seg.text || '(빈 구간)'}
                                          </span>
                                        )}
                                      </div>
                                    )
                                  })}
                                </div>
                                {!isLocked &&
                                  sBounds.map((b, bIdx) => (
                                    <div
                                      key={`sdiv-${t.id}-${bIdx}`}
                                      onPointerDown={(e) => {
                                        e.stopPropagation()
                                        onSelect({ kind: 'text', id: t.id })
                                        onBeginDrag?.('캡션 구간 조절')
                                        e.currentTarget.setPointerCapture(
                                          e.pointerId,
                                        )
                                        captionBoundaryDragRef.current = {
                                          clipId: t.id,
                                          boundaryIdx: bIdx,
                                          startX: e.clientX,
                                          origBoundaries: sBounds,
                                          clipStart: t.timelineStart,
                                          clipDuration: t.duration,
                                          clipWidthPx: Math.max(20, width),
                                        }
                                      }}
                                      onPointerMove={(e) => {
                                        const cd = captionBoundaryDragRef.current
                                        if (
                                          !cd ||
                                          cd.clipId !== t.id ||
                                          cd.boundaryIdx !== bIdx
                                        ) {
                                          return
                                        }
                                        e.stopPropagation()
                                        const rawNorm =
                                          cd.origBoundaries[bIdx] +
                                          (e.clientX - cd.startX) / cd.clipWidthPx
                                        let snappedNorm = rawNorm
                                        let snapTargetTime: number | null = null
                                        const rawTime =
                                          cd.clipStart + rawNorm * cd.clipDuration
                                        const snapDistSec =
                                          8 / Math.max(1, pxPerSec)
                                        let bestDist = snapDistSec
                                        const candidates = [
                                          playhead,
                                          ...videoClips.flatMap((v) => [
                                            v.timelineStart,
                                            v.timelineStart + v.duration,
                                          ]),
                                        ]
                                        for (const target of candidates) {
                                          const dist = Math.abs(rawTime - target)
                                          if (dist < bestDist) {
                                            bestDist = dist
                                            snapTargetTime = target
                                            snappedNorm =
                                              (target - cd.clipStart) /
                                              Math.max(0.05, cd.clipDuration)
                                          }
                                        }
                                        setSnapLineTime(snapTargetTime)
                                        onUpdateCaptionBoundary?.(
                                          t.id,
                                          bIdx,
                                          snappedNorm,
                                        )
                                      }}
                                      onPointerUp={(e) => {
                                        e.stopPropagation()
                                        captionBoundaryDragRef.current = null
                                        setSnapLineTime(null)
                                      }}
                                      onPointerCancel={() => {
                                        captionBoundaryDragRef.current = null
                                        setSnapLineTime(null)
                                      }}
                                      style={{ left: `${b * 100}%` }}
                                      className="group/sdiv absolute top-0 bottom-0 z-20 w-2.5 -ml-[5px] cursor-col-resize flex justify-center"
                                      title={`경계 드래그: 구간 ${bIdx + 1} ↔ 구간 ${bIdx + 2} 시간 조절`}
                                    >
                                      <div className="w-[1.5px] h-full bg-violet-300/80 group-hover/sdiv:bg-white transition-colors" />
                                    </div>
                                  ))}
                              </>
                            )
                          })()
                        ) : t.isCounter ? (
                          (() => {
                            const cStart = t.counterStart ?? 1
                            const cEnd = t.counterEnd ?? 5
                            const cValues = getCounterStepValues(cStart, cEnd)
                            const cBounds = getCounterBoundaries(
                              cStart,
                              cEnd,
                              t.counterBoundaries,
                            )
                            const isLocked = lockedCaptionLayers.includes(layerIdx)
                            const anyVisibleCell = cValues.some((_, idx) => {
                              const sB = idx === 0 ? 0 : cBounds[idx - 1]
                              const eB = idx === cValues.length - 1 ? 1 : cBounds[idx]
                              return (eB - sB) * width >= 18
                            })
                            return (
                              <>
                                <div className="pointer-events-none absolute inset-0 flex">
                                  {cValues.map((val, idx) => {
                                    const sB = idx === 0 ? 0 : cBounds[idx - 1]
                                    const eB =
                                      idx === cValues.length - 1 ? 1 : cBounds[idx]
                                    const cellW = (eB - sB) * width
                                    return (
                                      <div
                                        key={`cell-${idx}`}
                                        style={{
                                          left: `${sB * 100}%`,
                                          width: `${(eB - sB) * 100}%`,
                                        }}
                                        className={`absolute top-0 bottom-0 flex items-center justify-center font-mono text-[10px] font-semibold ${
                                          idx % 2 === 1 ? 'bg-cyan-400/10' : ''
                                        }`}
                                      >
                                        {cellW >= 18 && (
                                          <span className="truncate px-0.5">{val}</span>
                                        )}
                                      </div>
                                    )
                                  })}
                                </div>
                                {!anyVisibleCell && (
                                  <span className="truncate pointer-events-none px-2.5 flex items-center gap-1 font-mono text-[11px]">
                                    <Hash className="w-3 h-3 text-cyan-300 shrink-0" />
                                    {cStart}→{cEnd}
                                  </span>
                                )}
                                {!isLocked &&
                                  cBounds.map((b, bIdx) => (
                                    <div
                                      key={`cdiv-${bIdx}`}
                                      onPointerDown={(e) => {
                                        e.stopPropagation()
                                        onSelect({ kind: 'text', id: t.id })
                                        onBeginDrag?.('카운터 구간 조절')
                                        e.currentTarget.setPointerCapture(
                                          e.pointerId,
                                        )
                                        counterDragRef.current = {
                                          clipId: t.id,
                                          boundaryIdx: bIdx,
                                          startX: e.clientX,
                                          origBoundaries: cBounds,
                                          clipStart: t.timelineStart,
                                          clipDuration: t.duration,
                                          clipWidthPx: Math.max(20, width),
                                        }
                                      }}
                                      onPointerMove={(e) => {
                                        const cd = counterDragRef.current
                                        if (!cd || cd.clipId !== t.id || cd.boundaryIdx !== bIdx) {
                                          return
                                        }
                                        e.stopPropagation()
                                        const rawNorm =
                                          cd.origBoundaries[bIdx] +
                                          (e.clientX - cd.startX) / cd.clipWidthPx
                                        let snappedNorm = rawNorm
                                        let snapTargetTime: number | null = null
                                        const rawTime =
                                          cd.clipStart + rawNorm * cd.clipDuration
                                        const snapDistSec = 8 / Math.max(1, pxPerSec)
                                        let bestDist = snapDistSec
                                        const candidates = [
                                          playhead,
                                          ...videoClips.flatMap((v) => [
                                            v.timelineStart,
                                            v.timelineStart + v.duration,
                                          ]),
                                        ]
                                        for (const target of candidates) {
                                          const dist = Math.abs(rawTime - target)
                                          if (dist < bestDist) {
                                            bestDist = dist
                                            snapTargetTime = target
                                            snappedNorm =
                                              (target - cd.clipStart) /
                                              Math.max(0.05, cd.clipDuration)
                                          }
                                        }
                                        setSnapLineTime(snapTargetTime)
                                        const minGap = Math.min(
                                          0.02,
                                          0.05 / Math.max(0.2, cd.clipDuration),
                                        )
                                        const nextBounds = moveCounterBoundary(
                                          cd.origBoundaries,
                                          bIdx,
                                          snappedNorm,
                                          minGap,
                                        )
                                        onUpdateCounterBoundaries?.(t.id, nextBounds)
                                      }}
                                      onPointerUp={(e) => {
                                        e.stopPropagation()
                                        counterDragRef.current = null
                                        setSnapLineTime(null)
                                      }}
                                      onPointerCancel={() => {
                                        counterDragRef.current = null
                                        setSnapLineTime(null)
                                      }}
                                      style={{ left: `${b * 100}%` }}
                                      className="group/div absolute top-0 bottom-0 z-20 w-2.5 -ml-[5px] cursor-col-resize flex justify-center"
                                      title={`경계 드래그: '${cValues[bIdx]}' ↔ '${cValues[bIdx + 1]}' 유지 시간 조절`}
                                    >
                                      <div className="w-[1.5px] h-full bg-cyan-300/75 group-hover/div:bg-white transition-colors" />
                                    </div>
                                  ))}
                              </>
                            )
                          })()
                        ) : (
                          <>
                            {t.isTimer &&
                              typeof t.timerEndSec === 'number' &&
                              t.timerEndSec >= 0 &&
                              t.timerEndSec < t.duration && (
                                <div
                                  className="pointer-events-none absolute top-0 bottom-0 right-0 bg-emerald-950/50 border-l border-emerald-300/80"
                                  style={{
                                    left: `${(t.timerEndSec / t.duration) * 100}%`,
                                  }}
                                />
                              )}
                            <span className="relative z-10 truncate pointer-events-none flex items-center gap-1">
                              {t.isDynamic && (
                                <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                              )}
                              {t.isTimer && (
                                <Timer className="w-3 h-3 text-emerald-300 shrink-0" />
                              )}
                              {t.text || '(빈 캡션)'}
                            </span>
                          </>
                        )}
                        {!isAutoSyncedDefault && (
                        <div
                          onPointerDown={(e) =>
                            startClipDrag(
                              e,
                              'text',
                              t.id,
                              t.timelineStart,
                              t.duration,
                              t.layer ?? 0,
                              'resize-right',
                            )
                          }
                          onPointerMove={moveClipDrag}
                          onPointerUp={endClipDrag}
                          onPointerCancel={endClipDrag}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            if (isLocked) return
                            const targetVideo =
                              findActiveVideoClip(videoClips, playhead) ??
                              videoClips.find(
                                (v) =>
                                  t.timelineStart < v.timelineStart + v.duration &&
                                  t.timelineStart + t.duration > v.timelineStart,
                              )
                            if (!targetVideo) return
                            onBeginDrag?.('캡션 오른쪽 경계 맞춤')
                            const targetEnd =
                              targetVideo.timelineStart + targetVideo.duration
                            const nextDuration = Math.max(
                              0.1,
                              targetEnd - t.timelineStart,
                            )
                            onResizeTextClip(t.id, t.timelineStart, nextDuration)
                          }}
                          className="absolute right-0 top-0 bottom-0 z-30 w-2 cursor-ew-resize hover:bg-violet-400/50 rounded-r"
                          title="오른쪽 경계 드래그로 길이 조절 (더블클릭: 현재 영상 클립 오른쪽 맞춤)"
                        />
                        )}
                      </div>
                    )
                  })}
              </div>
            ))}

            {/* Video Track */}
            <div
              className={`relative h-14 ${
                collapsed ? '' : 'border-b border-zinc-800/70'
              } bg-zinc-950`}
            >
              {videoClips.map((clip) => {
                const isSelected =
                  (selection?.kind === 'video' && selection.id === clip.id) ||
                  isClipInMulti('video', clip.id)
                const left = clip.timelineStart * pxPerSec
                const width = Math.max(20, clip.duration * pxPerSec)
                const asset = assets[clip.assetId]
                return (
                  <div
                    key={clip.id}
                    role="button"
                    tabIndex={0}
                    data-clip-kind="video"
                    data-clip-id={clip.id}
                    data-clip-locked={videoTrackLocked ? 'true' : 'false'}
                    onPointerDown={(e) =>
                      startClipDrag(
                        e,
                        'video',
                        clip.id,
                        clip.timelineStart,
                        clip.duration,
                        0,
                        'move',
                        clip.sourceStart,
                        clip.sourceDuration,
                      )
                    }
                    onPointerMove={moveClipDrag}
                    onPointerUp={endClipDrag}
                    onPointerCancel={endClipDrag}
                    style={{ left: `${left}px`, width: `${width}px` }}
                    className={`group absolute top-1.5 bottom-1.5 rounded px-2.5 flex flex-col justify-center text-left border transition-colors overflow-hidden ${
                      videoTrackLocked
                        ? 'opacity-65 cursor-not-allowed'
                        : 'cursor-grab active:cursor-grabbing'
                    } ${
                      isSelected
                        ? 'bg-sky-600/35 border-sky-400 text-white ring-1 ring-sky-400/50'
                        : 'bg-sky-950/60 border-sky-800/70 text-sky-100 hover:border-sky-600'
                    }`}
                  >
                    <div
                      onPointerDown={(e) =>
                        startClipDrag(
                          e,
                          'video',
                          clip.id,
                          clip.timelineStart,
                          clip.duration,
                          0,
                          'resize-left',
                          clip.sourceStart,
                          clip.sourceDuration,
                        )
                      }
                      onPointerMove={moveClipDrag}
                      onPointerUp={endClipDrag}
                      onPointerCancel={endClipDrag}
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-sky-400/50 rounded-l"
                      title="왼쪽 경계 드래그로 시작/길이 조절"
                    />
                    <div className="flex items-center gap-1.5 w-full pointer-events-none">
                      {asset?.resolutionTag && (
                        <span className="shrink-0 rounded bg-sky-500/25 px-1 py-0.2 text-[9px] font-semibold text-sky-300">
                          {asset.resolutionTag}
                        </span>
                      )}
                      <span className="text-xs font-medium truncate">
                        {clip.name}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-sky-300/70 pointer-events-none">
                      {clip.duration.toFixed(2)}s
                    </span>
                    <div
                      onPointerDown={(e) =>
                        startClipDrag(
                          e,
                          'video',
                          clip.id,
                          clip.timelineStart,
                          clip.duration,
                          0,
                          'resize-right',
                          clip.sourceStart,
                          clip.sourceDuration,
                        )
                      }
                      onPointerMove={moveClipDrag}
                      onPointerUp={endClipDrag}
                      onPointerCancel={endClipDrag}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-sky-400/50 rounded-r"
                      title="오른쪽 경계 드래그로 길이 조절"
                    />
                  </div>
                )
              })}
              {findVideoTransitionSeams(videoClips).map((seam) => {
                const isActive = seam.transition !== 'none'
                const labelMap: Record<string, string> = {
                  none: '없음',
                  dissolve: '디졸브',
                  fade: '페이드',
                  'slide-left': '밀어내기 ←',
                  'slide-right': '밀어내기 →',
                  'wipe-left': '와이프 ←',
                  'wipe-right': '와이프 →',
                  zoom: '줌',
                }
                const label = labelMap[seam.transition] ?? seam.transition
                return (
                  <button
                    key={`vseam-${seam.prevClip.id}-${seam.nextClip.id}`}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (videoTrackLocked) return
                      onSelectVideoTransitionSeam?.(
                        seam.nextClip.id,
                        seam.cutTime,
                      )
                    }}
                    style={{ left: `${seam.cutTime * pxPerSec}px` }}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-5 h-5 rounded-md border flex items-center justify-center transition-all ${
                      videoTrackLocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                    } ${
                      isActive
                        ? 'bg-sky-500 border-sky-200 text-white shadow-sm hover:bg-sky-400'
                        : 'bg-zinc-900/90 border-zinc-600/80 text-zinc-400 hover:text-sky-300 hover:border-sky-400 hover:bg-zinc-800'
                    }`}
                    title={
                      isActive
                        ? `${label} (${seam.duration.toFixed(2)}s) · 클릭하여 전환 효과 편집`
                        : '클립 전환 효과 추가'
                    }
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                  </button>
                )
              })}
            </div>

            {extractStart !== null && (
              <>
                <div
                  className="pointer-events-none absolute top-0 bottom-0 z-25 bg-rose-500/20 border-x border-rose-400"
                  style={{
                    left: `${Math.min(extractStart, playhead) * pxPerSec}px`,
                    width: `${Math.max(1, Math.abs(playhead - extractStart) * pxPerSec)}px`,
                  }}
                />
                <div
                  className="pointer-events-none absolute top-0 bottom-0 z-30 w-0.5 bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.9)]"
                  style={{ left: `${extractStart * pxPerSec}px` }}
                />
              </>
            )}

            {snapLineTime !== null && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]"
                style={{ left: `${snapLineTime * pxPerSec}px` }}
              />
            )}

            {marqueeBox && (
              <div
                className="pointer-events-none absolute z-30 border border-sky-400 bg-sky-400/15 rounded-[2px]"
                style={{
                  left: `${marqueeBox.left}px`,
                  top: `${marqueeBox.top}px`,
                  width: `${marqueeBox.width}px`,
                  height: `${marqueeBox.height}px`,
                }}
              />
            )}
            </div>

            {/* Music Track (spans total video duration with fade-in/out visualization) */}
            {!collapsed && (
            <div
              className="relative h-11 bg-zinc-950/90"
              onClick={(e) => {
                if (e.target === e.currentTarget) handleScrub(e.clientX)
              }}
            >
              {musicClip && totalDuration > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onSelect({ kind: 'music', id: musicClip.id })
                  }}
                  style={{
                    left: '0px',
                    width: `${Math.max(40, totalDuration * pxPerSec)}px`,
                  }}
                  className={`absolute top-1.5 bottom-1.5 rounded px-2 flex items-center justify-between text-xs border overflow-hidden ${
                    selection?.kind === 'music'
                      ? 'bg-emerald-600/35 border-emerald-400 text-white'
                      : 'bg-emerald-950/60 border-emerald-800/70 text-emerald-200 hover:border-emerald-600'
                  } ${!musicClip.enabled ? 'opacity-45' : ''}`}
                >
                  {/* Visual Fade-In ramp */}
                  {musicClip.fadeInSec > 0 && (
                    <div
                      className="pointer-events-none absolute left-0 top-0 bottom-0 bg-gradient-to-r from-black/65 to-transparent"
                      style={{
                        width: `${Math.min(totalDuration, musicClip.fadeInSec) * pxPerSec}px`,
                      }}
                    />
                  )}
                  {/* Visual Fade-Out ramp */}
                  {musicClip.fadeOutSec > 0 && (
                    <div
                      className="pointer-events-none absolute right-0 top-0 bottom-0 bg-gradient-to-l from-black/65 to-transparent"
                      style={{
                        width: `${Math.min(totalDuration, musicClip.fadeOutSec) * pxPerSec}px`,
                      }}
                    />
                  )}
                  <span className="relative z-10 truncate font-medium">
                    ♪ {musicClip.name}
                  </span>
                  <span className="relative z-10 shrink-0 text-[10px] font-mono text-emerald-300/80 ml-2">
                    Fade {musicClip.fadeInSec}s / {musicClip.fadeOutSec}s
                  </span>
                </button>
              )}
            </div>
            )}

            {/* Playhead Line */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-rose-500"
              style={{ left: `${playhead * pxPerSec}px` }}
            >
              <div className="w-3 h-3 -ml-[5px] bg-rose-500 rotate-45 -mt-1 rounded-[1px]" />
            </div>
          </div>
        </div>

        {/* Premiere-style Pinned Stereo dB Meter */}
        {!collapsed && (
        <div
          className="w-14 shrink-0 border-l border-zinc-800 bg-zinc-950 px-1.5 py-1.5 flex flex-col items-center justify-between select-none"
          title="실시간 스테레오 오디오 출력 레벨 (Peak dBFS)"
        >
          <span className="text-[9px] font-mono text-zinc-500 leading-none">
            dBFS
          </span>
          <div className="flex-1 w-full flex items-stretch justify-center gap-1 my-1 min-h-0">
            <div className="relative w-5 h-full text-[8px] font-mono text-zinc-500 leading-none">
              {[0, -6, -12, -24, -48].map((tick) => {
                const bottomPct = ((tick + 60) / 60) * 100
                return (
                  <span
                    key={tick}
                    className="absolute right-0.5 -translate-y-1/2 whitespace-nowrap"
                    style={{
                      bottom: `${Math.min(96, Math.max(4, bottomPct))}%`,
                    }}
                  >
                    {tick}
                  </span>
                )
              })}
            </div>
            {([0, 1] as const).map((ch) => {
              const db = Math.max(-60, Math.min(0, audioDb[ch]))
              const pct = ((db + 60) / 60) * 100
              const peakDb = Math.max(-60, Math.min(0, peakHoldDb[ch]))
              const peakPct = ((peakDb + 60) / 60) * 100
              return (
                <div
                  key={ch}
                  className="relative w-2 h-full rounded-[2px] bg-zinc-900 border border-zinc-800 overflow-hidden"
                >
                  <div
                    className="absolute bottom-0 left-0 right-0"
                    style={{
                      height: `${pct}%`,
                      background:
                        'linear-gradient(to top, #22c55e 0%, #22c55e 68%, #eab308 82%, #ef4444 96%)',
                    }}
                  />
                  {peakDb > -59.5 && (
                    <div
                      className={`absolute left-0 right-0 h-[1.5px] ${
                        peakDb >= -3
                          ? 'bg-rose-400'
                          : peakDb >= -12
                            ? 'bg-amber-300'
                            : 'bg-emerald-300'
                      }`}
                      style={{ bottom: `calc(${Math.min(99, peakPct)}% - 1px)` }}
                    />
                  )}
                </div>
              )
            })}
          </div>
          <span className="text-[9px] font-mono text-zinc-300 leading-none">
            {Math.max(audioDb[0], audioDb[1]) <= -59
              ? '-∞'
              : `${Math.round(Math.max(audioDb[0], audioDb[1]))}`}
          </span>
        </div>
        )}
      </div>
    </div>
  )
}
