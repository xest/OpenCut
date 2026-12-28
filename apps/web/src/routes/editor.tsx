import { createFileRoute } from '@tanstack/react-router'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Download,
  Film,
  FlipHorizontal2,
  FolderOpen,
  FolderPlus,
  HelpCircle,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Music,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RotateCw,
  Save,
  Scissors,
  Shield,
  SkipBack,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FontSelect } from '#/components/editor/FontSelect'
import { HistoryPanel } from '#/components/editor/HistoryPanel'
import { PerCharColorEditor } from '#/components/editor/PerCharColorEditor'
import { ThumbnailDialog } from '#/components/editor/ThumbnailDialog'
import { Timeline } from '#/components/editor/Timeline'
import { VisualGuideOverlay } from '#/components/editor/VisualGuideOverlay'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Progress } from '#/components/ui/progress'
import { Slider } from '#/components/ui/slider'
import { Switch } from '#/components/ui/switch'
import {
  cacheLocalOnnxModel,
  remixAiSeparatedAudio,
  separateSpeechWithAi,
} from '#/editor/aiMusicRemoval'
import { exportFhdMp4Dual } from '#/editor/exporter'
import {
  DEFAULT_FONT_ID,
  ensureFontLoaded,
  ensureTextClipsFontsLoaded,
} from '#/editor/fonts'
import {
  buildChronologicalHistory,
  filterHistoryByValidAssets,
  jumpToHistoryIndex,
  MAX_HISTORY_ENTRIES,
  trimHistoryForLimit,
  type HistoryEntry,
  type HistoryMeta,
  type HistoryState,
} from '#/editor/historyOps'
import {
  clearAutosaveProject,
  computeProjectSignature,
  computeRelativePath,
  formatDefaultProjectName,
  loadLastWorkspaceStartIn,
  parseProjectJson,
  resolveAssetsFromDirectory,
  resolveSavedAssetFiles,
  resolveWorkspaceDirHandle,
  saveAssetHandlesForFile,
  saveBlobWithPicker,
  saveFileInDirectory,
  saveLastProjectFileHandle,
  saveProjectWithHandle,
  saveWorkspaceDirHandle,
  serializeProject,
  type ProjectFileV1,
} from '#/editor/projectStorage'
import {
  drawTextClip,
  drawVideoFrame,
  drawVideoLayerWithTransition,
  drawVideoMasks,
  drawVideoOutOfFocus,
  formatStopwatchTime,
} from '#/editor/render'
import {
  clampTimelineZoom,
  extractRangeLinked,
  findActiveTextClips,
  findActiveVideoClip,
  findFreeTextLayer,
  findVideoTransitionSeams,
  formatTimecode,
  getCounterBoundaries,
  getCounterStepValues,
  getProjectDuration,
  getSegmentedCaptionBoundaries,
  getTextLayerLabel,
  getTitleTransitionEndTime,
  getVideoTimelineDuration,
  mergeSegmentedCaptionSegment,
  moveCounterBoundary,
  moveSegmentedCaptionBoundary,
  realignSegmentedCaptionToVideos,
  removeGapsLinked,
  resolveCaptionSegmentAtTime,
  resolveVideoTransitionAtTime,
  setCounterBoundaryAndRedistributeRest,
  splitClipAtTime,
  splitSegmentedCaptionAtTime,
  splitTextClipAtTime,
  stepTimelineZoom,
  syncDefaultCaptionTracks,
  trimClipLeftLinked,
  trimClipRightLinked,
} from '#/editor/timelineOps'
import {
  CANVAS_PRESETS,
  DEFAULT_ASPECT_RATIO,
  DEFAULT_FPS,
  DEFAULT_OUT_OF_FOCUS,
  DEFAULT_TRANSITION_DURATION,
  DEFAULT_VIDEO_TRANSITION_DURATION,
  detectResolutionTag,
  type AspectRatio,
  type CounterStepEffectType,
  type MediaAsset,
  type MusicClip,
  type NineGridPosition,
  type SelectionTarget,
  type TextClip,
  type VideoClip,
  type VideoMaskRegion,
  type VideoOutOfFocus,
  type VideoRotation,
  type VideoTransitionType,
} from '#/editor/types'
import { useMusicPlayer } from '#/editor/useMusicPlayer'

export const Route = createFileRoute('/editor')({ component: Editor })

const VIDEO_TRANSITION_OPTIONS: {
  id: VideoTransitionType
  label: string
}[] = [
  { id: 'none', label: '없음' },
  { id: 'dissolve', label: '디졸브' },
  { id: 'fade', label: '페이드' },
  { id: 'slide-left', label: '밀어내기 ←' },
  { id: 'slide-right', label: '밀어내기 →' },
  { id: 'wipe-left', label: '와이프 ←' },
  { id: 'wipe-right', label: '와이프 →' },
  { id: 'zoom', label: '줌' },
]

function getOutgoingTransitionCacheKey(
  clip: VideoClip,
  sourceTime: number,
  ratio: AspectRatio,
): string {
  return `${ratio}:${clip.id}:${clip.assetId}:${sourceTime.toFixed(2)}:${clip.fitMode}:${clip.scale.toFixed(2)}:${clip.offsetX.toFixed(2)}:${clip.offsetY.toFixed(2)}:${clip.rotation ?? 0}:${clip.flipHorizontal ? 1 : 0}:${clip.outOfFocus?.enabled ? JSON.stringify(clip.outOfFocus) : '0'}:${clip.masks?.length ?? 0}`
}

const NINE_GRID_POSITIONS: { id: NineGridPosition; label: string }[] = [
  { id: 'top-left', label: '좌상' },
  { id: 'top-center', label: '상' },
  { id: 'top-right', label: '우상' },
  { id: 'middle-left', label: '좌' },
  { id: 'center', label: '중' },
  { id: 'middle-right', label: '우' },
  { id: 'bottom-left', label: '좌하' },
  { id: 'bottom-center', label: '하' },
  { id: 'bottom-right', label: '우하' },
]

// Temporarily hidden from UI until STFT/ONNX inference moves into a Web Worker
const ENABLE_AI_MUSIC_REMOVAL_UI = false

let idCounter = 1
function nextId(prefix: string) {
  idCounter += 1
  return `${prefix}-${Date.now()}-${idCounter}`
}

function truncateMiddle(name: string, head = 12, tail = 8): string {
  if (name.length <= head + tail + 3) return name
  return `${name.slice(0, head)}...${name.slice(name.length - tail)}`
}

function readVideoMetadata(
  url: string,
): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.src = url
    v.onloadedmetadata = () => {
      resolve({
        duration: Number.isFinite(v.duration) ? v.duration : 0,
        width: v.videoWidth || 1920,
        height: v.videoHeight || 1080,
      })
    }
    v.onerror = () => reject(new Error('비디오 메타데이터를 읽을 수 없습니다.'))
  })
}

function readAudioMetadata(url: string): Promise<{ duration: number }> {
  return new Promise((resolve, reject) => {
    const a = document.createElement('audio')
    a.preload = 'metadata'
    a.src = url
    a.onloadedmetadata = () => {
      resolve({ duration: Number.isFinite(a.duration) ? a.duration : 0 })
    }
    a.onerror = () => reject(new Error('오디오 메타데이터를 읽을 수 없습니다.'))
  })
}

const UI_PREFS_STORAGE_KEY = 'myopencut.ui.prefs.v1'

function Editor() {
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(DEFAULT_ASPECT_RATIO)
  const [showSafeZone, setShowSafeZone] = useState(false)
  const [showCenterGuide, setShowCenterGuide] = useState(false)

  const [assets, setAssets] = useState<Record<string, MediaAsset>>({})
  const [videoClips, setVideoClips] = useState<VideoClip[]>([])
  const [textClips, setTextClips] = useState<TextClip[]>([])
  const [musicClip, setMusicClip] = useState<MusicClip | null>(null)

  const [selection, setSelection] = useState<SelectionTarget>(null)
  const [multiSelection, setMultiSelection] = useState<{
    videoIds: string[]
    textIds: string[]
  }>({ videoIds: [], textIds: [] })
  const [videoTrackHidden, setVideoTrackHidden] = useState(false)
  const [hiddenCaptionLayers, setHiddenCaptionLayers] = useState<number[]>([])
  const [musicTrackMuted, setMusicTrackMuted] = useState(false)
  const [videoTrackLocked, setVideoTrackLocked] = useState(false)
  const [lockedCaptionLayers, setLockedCaptionLayers] = useState<number[]>([])
  const [musicTrackLocked, setMusicTrackLocked] = useState(false)
  const [audioDb, setAudioDb] = useState<[number, number]>([-60, -60])
  const [projectFileName, setProjectFileName] = useState<string | null>(null)
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [newProjectName, setNewProjectName] = useState(() =>
    formatDefaultProjectName(),
  )
  const [workspaceDirHandle, setWorkspaceDirHandle] =
    useState<FileSystemDirectoryHandle | null>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const [maskDrawMode, setMaskDrawMode] = useState<
    'clean-plate' | 'blur' | null
  >(null)
  const [maskDrawTool, setMaskDrawTool] = useState<
    'polygon' | 'lasso' | 'rect' | 'circle'
  >('polygon')
  const [maskCircleDiameterPx, setMaskCircleDiameterPx] = useState(140)
  const [lastBlurFeatherPx, setLastBlurFeatherPx] = useState(14)
  const [lastCleanPlateFeatherPx, setLastCleanPlateFeatherPx] = useState(14)
  const [lastBlurPx, setLastBlurPx] = useState(24)
  const [pendingMaskPoints, setPendingMaskPoints] = useState<
    { x: number; y: number }[]
  >([])
  const pendingMaskPointsRef = useRef<{ x: number; y: number }[]>([])
  const [maskCursorPos, setMaskCursorPos] = useState<{
    x: number
    y: number
  } | null>(null)
  const [maskSnapToStart, setMaskSnapToStart] = useState(false)
  const maskDrawingActiveRef = useRef(false)
  const maskRectStartRef = useRef<{ x: number; y: number } | null>(null)
  const [pendingRefSourceTime, setPendingRefSourceTime] = useState<
    number | null
  >(null)
  const [focusEditMode, setFocusEditMode] = useState(false)
  const focusDraggingRef = useRef(false)
  const cleanPlatesRef = useRef<Map<string, HTMLCanvasElement>>(new Map())
  const outgoingFramesRef = useRef<Map<string, HTMLCanvasElement>>(new Map())
  const videoTransitionSectionRef = useRef<HTMLDivElement | null>(null)
  const projectFileHandleRef = useRef<FileSystemFileHandle | null>(null)
  const lastStartInRef = useRef<FileSystemHandle | null>(null)

  useEffect(() => {
    void loadLastWorkspaceStartIn().then((h) => {
      if (h && !lastStartInRef.current) {
        lastStartInRef.current = h
      }
    })
  }, [])

  const getPickerStartIn = useCallback(
    (): FileSystemHandle | null =>
      workspaceDirHandle ??
      projectFileHandleRef.current ??
      lastStartInRef.current,
    [workspaceDirHandle],
  )
  const [playhead, setPlayhead] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackRate, setPlaybackRate] = useState<1 | 2>(1)
  const playbackRateRef = useRef<1 | 2>(1)
  playbackRateRef.current = playbackRate
  const [pxPerSec, setPxPerSec] = useState(50)
  const [prefsReady, setPrefsReady] = useState(false)
  const [counterMarkStep, setCounterMarkStep] = useState(0)
  const [activeCaptionSegIndex, setActiveCaptionSegIndex] = useState(0)

  const selectedTextId = selection?.kind === 'text' ? selection.id : null
  useEffect(() => {
    setCounterMarkStep(0)
    setActiveCaptionSegIndex(0)
  }, [selectedTextId])

  const undoStackRef = useRef<HistoryEntry[]>([])
  const redoStackRef = useRef<HistoryEntry[]>([])
  const currentHistoryMetaRef = useRef<HistoryMeta>({
    id: nextId('hist'),
    label: '새 프로젝트',
    timestamp: Date.now(),
  })
  const lastCoalesceRef = useRef<{ key: string; at: number } | null>(null)
  const [historyTick, setHistoryTick] = useState(0)

  const snapshotNow = useCallback(
    (): HistoryState => ({
      aspectRatio,
      videoClips,
      textClips,
      musicClip,
      playhead,
      selection,
    }),
    [aspectRatio, videoClips, textClips, musicClip, playhead, selection],
  )

  const pushHistory = useCallback(
    (label = '편집', coalesceKey?: string) => {
      const now = Date.now()
      if (
        coalesceKey &&
        lastCoalesceRef.current &&
        lastCoalesceRef.current.key === coalesceKey &&
        now - lastCoalesceRef.current.at < 800
      ) {
        lastCoalesceRef.current.at = now
        currentHistoryMetaRef.current = {
          ...currentHistoryMetaRef.current,
          label,
          timestamp: now,
        }
        return
      }
      const entry: HistoryEntry = {
        ...currentHistoryMetaRef.current,
        ...snapshotNow(),
      }
      undoStackRef.current = [
        ...undoStackRef.current.slice(-(MAX_HISTORY_ENTRIES - 1)),
        entry,
      ]
      redoStackRef.current = []
      currentHistoryMetaRef.current = {
        id: nextId('hist'),
        label,
        timestamp: now,
      }
      lastCoalesceRef.current = coalesceKey ? { key: coalesceKey, at: now } : null
      setHistoryTick((t) => t + 1)
    },
    [snapshotNow],
  )

  const handleJumpHistory = useCallback(
    (targetIndex: number) => {
      const res = jumpToHistoryIndex(
        {
          undo: undoStackRef.current,
          redo: redoStackRef.current,
          currentMeta: currentHistoryMetaRef.current,
        },
        snapshotNow(),
        targetIndex,
      )
      if (!res) return
      undoStackRef.current = res.nextStack.undo
      redoStackRef.current = res.nextStack.redo
      currentHistoryMetaRef.current = res.nextStack.currentMeta
      lastCoalesceRef.current = null
      setIsPlaying(false)
      setAspectRatio(res.targetState.aspectRatio)
      setVideoClips(res.targetState.videoClips)
      setTextClips(res.targetState.textClips)
      setMusicClip(res.targetState.musicClip)
      setPlayhead(res.targetState.playhead)
      setSelection(res.targetState.selection)
      setMultiSelection({ videoIds: [], textIds: [] })
      setExtractStart(null)
      setHistoryTick((t) => t + 1)
    },
    [snapshotNow],
  )

  const handleUndo = useCallback(() => {
    handleJumpHistory(undoStackRef.current.length - 1)
  }, [handleJumpHistory])

  const handleRedo = useCallback(() => {
    handleJumpHistory(undoStackRef.current.length + 1)
  }, [handleJumpHistory])

  const chronologicalHistory = useMemo(
    () =>
      buildChronologicalHistory(
        {
          undo: undoStackRef.current,
          redo: redoStackRef.current,
          currentMeta: currentHistoryMetaRef.current,
        },
        {
          aspectRatio,
          videoClips,
          textClips,
          musicClip,
          playhead,
          selection,
        },
      ),
    [
      historyTick,
      aspectRatio,
      videoClips,
      textClips,
      musicClip,
      playhead,
      selection,
    ],
  )

  const [extractStart, setExtractStart] = useState<number | null>(null)
  const [thumbnailOpen, setThumbnailOpen] = useState(false)
  const [exportState, setExportState] = useState<{
    open: boolean
    phase: 'setup' | 'exporting' | 'done'
    active: boolean
    progress: number
    status: string
    targetRatio: AspectRatio | null
    error: string | null
    alsoWithoutBgm: boolean
  }>({
    open: false,
    phase: 'setup',
    active: false,
    progress: 0,
    status: '',
    targetRatio: null,
    error: null,
    alsoWithoutBgm: false,
  })
  const exportAbortRef = useRef<AbortController | null>(null)
  const [savedSignature, setSavedSignature] = useState<string | null>(null)
  const [unsavedConfirm, setUnsavedConfirm] = useState<{
    title: string
    description: string
    proceedLabel: string
    onProceed: () => unknown
  } | null>(null)
  const [unsavedSaving, setUnsavedSaving] = useState(false)

  const previewStageRef = useRef<HTMLDivElement | null>(null)
  const previewDragRef = useRef<{
    clipId: string
    startX: number
    startY: number
    origOffsetX: number
    origOffsetY: number
    hasMoved: boolean
  } | null>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const videoElRef = useRef<HTMLVideoElement | null>(null)
  const aiAudioElRef = useRef<HTMLAudioElement | null>(null)
  const videoInputRef = useRef<HTMLInputElement | null>(null)
  const audioInputRef = useRef<HTMLInputElement | null>(null)
  const projectInputRef = useRef<HTMLInputElement | null>(null)
  const relinkInputRef = useRef<HTMLInputElement | null>(null)
  const onnxInputRef = useRef<HTMLInputElement | null>(null)
  const clipboardRef = useRef<
    | { kind: 'video'; clip: VideoClip }
    | { kind: 'text'; clip: TextClip }
    | {
        kind: 'multi'
        videos: VideoClip[]
        texts: TextClip[]
        baseStart: number
      }
    | null
  >(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [rightCollapsed, setRightCollapsed] = useState(false)
  const [timelineCollapsed, setTimelineCollapsed] = useState(false)
  const [leftPanelTab, setLeftPanelTab] = useState<'media' | 'project'>('media')
  const [rightPanelTab, setRightPanelTab] = useState<
    'properties' | 'history' | 'shortcuts'
  >('properties')
  const handleGuideStepChange = useCallback((target: string) => {
    if (
      target === 'header-save' ||
      target === 'aspect-ratio' ||
      target === 'export-actions'
    ) {
      setLeftCollapsed(false)
      setLeftPanelTab('project')
    } else if (target === 'media-panel') {
      setLeftCollapsed(false)
      setLeftPanelTab('media')
    } else if (target === 'inspector') {
      setRightCollapsed(false)
      setRightPanelTab('properties')
    } else if (target === 'timeline') {
      setTimelineCollapsed(false)
    }
  }, [])
  const [pendingProject, setPendingProject] = useState<ProjectFileV1 | null>(
    null,
  )
  const pendingRelinkMapRef = useRef<Map<string, File>>(new Map())
  const [pendingRelinkCount, setPendingRelinkCount] = useState(0)
  const [pendingIsAutosave, setPendingIsAutosave] = useState(false)
  const [relinkNotice, setRelinkNotice] = useState<string | null>(null)
  const [aiRemovalState, setAiRemovalState] = useState<{
    active: boolean
    clipId: string | null
    progress: number
    status: string
    error: string | null
  }>({
    active: false,
    clipId: null,
    progress: 0,
    status: '',
    error: null,
  })

  // Restore saved UI preferences from localStorage on client mount
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          showSafeZone: boolean
          showCenterGuide: boolean
          pxPerSec: number
          leftCollapsed: boolean
          rightCollapsed: boolean
          timelineCollapsed: boolean
          leftPanelTab: 'media' | 'project'
          rightPanelTab: 'properties' | 'history' | 'shortcuts'
          maskDrawTool: 'polygon' | 'lasso' | 'rect' | 'circle'
          maskCircleDiameterPx: number
          lastBlurFeatherPx: number
          lastCleanPlateFeatherPx: number
          lastBlurPx: number
        }>
        if (typeof parsed.showSafeZone === 'boolean') {
          setShowSafeZone(parsed.showSafeZone)
        }
        if (typeof parsed.showCenterGuide === 'boolean') {
          setShowCenterGuide(parsed.showCenterGuide)
        }
        if (
          typeof parsed.pxPerSec === 'number' &&
          parsed.pxPerSec >= 1 &&
          parsed.pxPerSec <= 240
        ) {
          setPxPerSec(parsed.pxPerSec)
        }
        if (typeof parsed.leftCollapsed === 'boolean') {
          setLeftCollapsed(parsed.leftCollapsed)
        }
        if (typeof parsed.rightCollapsed === 'boolean') {
          setRightCollapsed(parsed.rightCollapsed)
        }
        if (typeof parsed.timelineCollapsed === 'boolean') {
          setTimelineCollapsed(parsed.timelineCollapsed)
        }
        if (
          parsed.leftPanelTab === 'media' ||
          parsed.leftPanelTab === 'project'
        ) {
          setLeftPanelTab(parsed.leftPanelTab)
        }
        if (
          parsed.rightPanelTab === 'properties' ||
          parsed.rightPanelTab === 'history' ||
          parsed.rightPanelTab === 'shortcuts'
        ) {
          setRightPanelTab(parsed.rightPanelTab)
        }
        if (
          parsed.maskDrawTool === 'polygon' ||
          parsed.maskDrawTool === 'lasso' ||
          parsed.maskDrawTool === 'rect' ||
          parsed.maskDrawTool === 'circle'
        ) {
          setMaskDrawTool(parsed.maskDrawTool)
        }
        if (
          typeof parsed.maskCircleDiameterPx === 'number' &&
          Number.isFinite(parsed.maskCircleDiameterPx) &&
          parsed.maskCircleDiameterPx >= 20 &&
          parsed.maskCircleDiameterPx <= 800
        ) {
          setMaskCircleDiameterPx(parsed.maskCircleDiameterPx)
        }
        if (
          typeof parsed.lastBlurFeatherPx === 'number' &&
          Number.isFinite(parsed.lastBlurFeatherPx) &&
          parsed.lastBlurFeatherPx >= 0 &&
          parsed.lastBlurFeatherPx <= 48
        ) {
          setLastBlurFeatherPx(parsed.lastBlurFeatherPx)
        }
        if (
          typeof parsed.lastCleanPlateFeatherPx === 'number' &&
          Number.isFinite(parsed.lastCleanPlateFeatherPx) &&
          parsed.lastCleanPlateFeatherPx >= 0 &&
          parsed.lastCleanPlateFeatherPx <= 48
        ) {
          setLastCleanPlateFeatherPx(parsed.lastCleanPlateFeatherPx)
        }
        if (
          typeof parsed.lastBlurPx === 'number' &&
          Number.isFinite(parsed.lastBlurPx) &&
          parsed.lastBlurPx >= 4 &&
          parsed.lastBlurPx <= 64
        ) {
          setLastBlurPx(parsed.lastBlurPx)
        }
      }
    } catch {
      // Ignore malformed or unavailable localStorage
    } finally {
      setPrefsReady(true)
    }
  }, [])

  // Persist UI preferences whenever they change (only after initial restore commit)
  useEffect(() => {
    if (!prefsReady) return
    try {
      window.localStorage.setItem(
        UI_PREFS_STORAGE_KEY,
        JSON.stringify({
          showSafeZone,
          showCenterGuide,
          pxPerSec,
          leftCollapsed,
          rightCollapsed,
          timelineCollapsed,
          leftPanelTab,
          rightPanelTab,
          maskDrawTool,
          maskCircleDiameterPx,
          lastBlurFeatherPx,
          lastCleanPlateFeatherPx,
          lastBlurPx,
        }),
      )
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [
    prefsReady,
    showSafeZone,
    showCenterGuide,
    pxPerSec,
    leftCollapsed,
    rightCollapsed,
    timelineCollapsed,
    leftPanelTab,
    rightPanelTab,
    maskDrawTool,
    maskCircleDiameterPx,
    lastBlurFeatherPx,
    lastCleanPlateFeatherPx,
    lastBlurPx,
  ])

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const toggleFullscreen = useCallback(async () => {
    const stage = previewStageRef.current
    if (!stage) return
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {})
    } else {
      await stage.requestFullscreen().catch(() => {})
    }
  }, [])

  const totalDuration = useMemo(
    () => getProjectDuration(videoClips, textClips),
    [videoClips, textClips],
  )
  const videoDuration = useMemo(
    () => getVideoTimelineDuration(videoClips),
    [videoClips],
  )

  const activeVideoClip = useMemo(
    () => findActiveVideoClip(videoClips, playhead),
    [videoClips, playhead],
  )
  const activeVideoTransition = useMemo(
    () =>
      videoTrackHidden
        ? null
        : resolveVideoTransitionAtTime(videoClips, playhead),
    [videoClips, playhead, videoTrackHidden],
  )

  useEffect(() => {
    if (!activeVideoClip) return
    setSelection((prev) => {
      if (prev?.kind !== 'video') return prev
      return prev.id === activeVideoClip.id
        ? prev
        : { kind: 'video', id: activeVideoClip.id }
    })
  }, [activeVideoClip])
  const activeTextClips = useMemo(() => {
    const all = findActiveTextClips(textClips, playhead)
    if (hiddenCaptionLayers.length === 0) return all
    const hidden = new Set(hiddenCaptionLayers)
    return all.filter((t) => !hidden.has(t.layer ?? 0))
  }, [textClips, playhead, hiddenCaptionLayers])

  const titleSyncKey = useMemo(() => {
    const titleClip = textClips.find((t) => t.defaultRole === 'title')
    if (!titleClip) return ''
    return `${titleClip.id}|${titleClip.timelineStart}|${titleClip.transition ?? 'none'}|${titleClip.transitionDuration ?? DEFAULT_TRANSITION_DURATION}`
  }, [textClips])

  useEffect(() => {
    if (videoClips.length === 0) return
    setTextClips((prev) => {
      const synced = syncDefaultCaptionTracks(videoClips, prev, () =>
        nextId('cseg'),
      )
      return synced === prev ? prev : synced
    })
  }, [videoClips, titleSyncKey])

  useEffect(() => {
    if (!selectedTextId) return
    const clip = textClips.find((t) => t.id === selectedTextId)
    if (!clip?.captionSegments || clip.captionSegments.length === 0) return
    const resolved = resolveCaptionSegmentAtTime(clip, playhead)
    if (!resolved) return
    setActiveCaptionSegIndex((prev) =>
      prev === resolved.segmentIndex ? prev : resolved.segmentIndex,
    )
  }, [playhead, selectedTextId, textClips])

  // Music playback with global fade-in/out (respects track mute toggle without mutating clip properties)
  const musicAudioRef = useMusicPlayer({
    isPlaying,
    playhead,
    totalDuration: Math.max(videoDuration, totalDuration),
    musicClip: musicTrackMuted ? null : musicClip,
    assets,
    playbackRate,
  })

  // Unified Master Stereo Peak dBFS Meter (meters video + AI speech + background music)
  const meterRef = useRef<{
    ctx: AudioContext
    masterGain: GainNode
    analyserL: AnalyserNode
    analyserR: AnalyserNode
    connectedEls: WeakSet<HTMLMediaElement>
    bufL: Float32Array<ArrayBuffer>
    bufR: Float32Array<ArrayBuffer>
  } | null>(null)

  useEffect(() => {
    return () => {
      if (meterRef.current) {
        void meterRef.current.ctx.close().catch(() => {})
        meterRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!isPlaying) {
      setAudioDb([-60, -60])
      return
    }

    const ensureMeterGraph = () => {
      if (meterRef.current) return meterRef.current
      if (typeof AudioContext === 'undefined') return null
      const ctx = new AudioContext()
      const masterGain = ctx.createGain()
      const splitter = ctx.createChannelSplitter(2)
      const analyserL = ctx.createAnalyser()
      const analyserR = ctx.createAnalyser()
      analyserL.fftSize = 1024
      analyserR.fftSize = 1024

      masterGain.connect(ctx.destination)
      masterGain.connect(splitter)
      splitter.connect(analyserL, 0)
      splitter.connect(analyserR, 1)

      const meter = {
        ctx,
        masterGain,
        analyserL,
        analyserR,
        connectedEls: new WeakSet<HTMLMediaElement>(),
        bufL: new Float32Array(analyserL.fftSize) as Float32Array<ArrayBuffer>,
        bufR: new Float32Array(analyserR.fftSize) as Float32Array<ArrayBuffer>,
      }
      meterRef.current = meter
      return meter
    }

    const connectMediaEl = (el: HTMLMediaElement | null) => {
      const m = meterRef.current
      if (!m || !el || m.connectedEls.has(el)) return
      try {
        const src = m.ctx.createMediaElementSource(el)
        src.connect(m.masterGain)
        m.connectedEls.add(el)
      } catch {
        // Ignore if element is already bound to another context
      }
    }

    let rafId = 0
    let smoothedL = -60
    let smoothedR = -60
    let lastTime = performance.now()

    const poll = (now: number) => {
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      const m = ensureMeterGraph()
      if (m) {
        if (m.ctx.state === 'suspended') {
          void m.ctx.resume().catch(() => {})
        }
        connectMediaEl(videoElRef.current)
        connectMediaEl(aiAudioElRef.current)
        connectMediaEl(musicAudioRef.current)

        m.analyserL.getFloatTimeDomainData(m.bufL)
        m.analyserR.getFloatTimeDomainData(m.bufR)

        let peakL = 0
        for (let i = 0; i < m.bufL.length; i++) {
          const v = Math.abs(m.bufL[i])
          if (v > peakL) peakL = v
        }
        let peakR = 0
        for (let i = 0; i < m.bufR.length; i++) {
          const v = Math.abs(m.bufR[i])
          if (v > peakR) peakR = v
        }

        const rawL =
          peakL > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(peakL))) : -60
        const rawR =
          peakR > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(peakR))) : -60

        const decay = 30 * dt
        smoothedL = rawL >= smoothedL ? rawL : Math.max(rawL, smoothedL - decay)
        smoothedR = rawR >= smoothedR ? rawR : Math.max(rawR, smoothedR - decay)
        setAudioDb([smoothedL, smoothedR])
      } else {
        setAudioDb([-60, -60])
      }
      rafId = requestAnimationFrame(poll)
    }

    rafId = requestAnimationFrame(poll)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, musicAudioRef])

  const activeAssetUrl = activeVideoClip
    ? assets[activeVideoClip.assetId]?.url ?? ''
    : ''

  // Sync hidden video element source, mute, and seek position
  useEffect(() => {
    const v = videoElRef.current
    if (!v) return
    if (!activeAssetUrl) {
      v.pause()
      return
    }
    if (v.getAttribute('data-url') !== activeAssetUrl) {
      v.setAttribute('data-url', activeAssetUrl)
      v.src = activeAssetUrl
      v.load()
    }
    if (activeVideoClip) {
      const usingAiAudio = Boolean(
        activeVideoClip.useAiCleanAudio && activeVideoClip.aiCleanAudioUrl,
      )
      v.muted = activeVideoClip.muted || usingAiAudio
      v.volume = Math.max(0, Math.min(1, activeVideoClip.volume))
      v.playbackRate = playbackRate
      const targetSourceTime =
        activeVideoClip.sourceStart +
        Math.max(0, playhead - activeVideoClip.timelineStart)
      if (!isPlaying && Math.abs(v.currentTime - targetSourceTime) > 0.03) {
        v.currentTime = targetSourceTime
      }
    }
  }, [activeAssetUrl, activeVideoClip, playhead, isPlaying, playbackRate])

  // Sync AI-separated speech audio element during live preview
  useEffect(() => {
    if (typeof Audio === 'undefined') return
    if (!aiAudioElRef.current) {
      aiAudioElRef.current = new Audio()
    }
    const audio = aiAudioElRef.current
    const aiUrl =
      activeVideoClip?.useAiCleanAudio &&
      !activeVideoClip.muted &&
      activeVideoClip.aiCleanAudioUrl
        ? activeVideoClip.aiCleanAudioUrl
        : ''

    if (!aiUrl || !activeVideoClip) {
      if (!audio.paused) audio.pause()
      return
    }

    if (audio.getAttribute('data-url') !== aiUrl) {
      audio.setAttribute('data-url', aiUrl)
      audio.src = aiUrl
      audio.load()
    }
    audio.volume = Math.max(0, Math.min(1, activeVideoClip.volume))
    audio.playbackRate = playbackRate

    const targetTime =
      activeVideoClip.sourceStart +
      Math.max(0, playhead - activeVideoClip.timelineStart)

    if (isPlaying) {
      if (Math.abs(audio.currentTime - targetTime) > 0.2) {
        audio.currentTime = targetTime
      }
      if (audio.paused) {
        void audio.play().catch(() => {})
      }
    } else {
      if (!audio.paused) audio.pause()
      if (Math.abs(audio.currentTime - targetTime) > 0.05) {
        audio.currentTime = targetTime
      }
    }
  }, [activeVideoClip, playhead, isPlaying, playbackRate])

  const projectContentSignature = useMemo(
    () =>
      computeProjectSignature({
        aspectRatio,
        videoClips,
        textClips,
        musicClip,
      }),
    [aspectRatio, videoClips, textClips, musicClip],
  )
  const hasProjectContent =
    videoClips.length > 0 || textClips.length > 0 || musicClip !== null
  const hasUnsavedChanges =
    savedSignature === null
      ? hasProjectContent
      : projectContentSignature !== savedSignature

  const runWithUnsavedGuard = useCallback(
    (opts: {
      title: string
      description: string
      proceedLabel: string
      onProceed: () => unknown
    }) => {
      if (!hasUnsavedChanges) {
        void opts.onProceed()
        return
      }
      setUnsavedConfirm(opts)
    },
    [hasUnsavedChanges],
  )

  // Open onboarding dialog on initial mount
  useEffect(() => {
    setWelcomeOpen(true)
  }, [])

  // Reflect unsaved status in document title
  useEffect(() => {
    document.title = `${hasUnsavedChanges ? '* ' : ''}${projectFileName ? `${projectFileName} - ` : ''}KrembleCut`
  }, [hasUnsavedChanges, projectFileName])

  // Prompt confirmation before closing/reloading browser tab with unsaved changes
  useEffect(() => {
    if (!hasUnsavedChanges) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [hasUnsavedChanges])

  const applyRestoredProject = useCallback(
    (project: ProjectFileV1, fileMap: Map<string, File>, allowPartial = false) => {
      const nextAssets: Record<string, MediaAsset> = {}
      const missingNames: string[] = []

      for (const meta of project.assets) {
        const existing =
          assets[meta.id] ??
          Object.values(assets).find(
            (a) => a.name === meta.name && a.kind === meta.kind,
          )
        const matchedFile = fileMap.get(meta.id)
        if (matchedFile) {
          nextAssets[meta.id] = {
            id: meta.id,
            name: meta.name,
            kind: meta.kind,
            url: URL.createObjectURL(matchedFile),
            file: matchedFile,
            duration: meta.duration,
            width: meta.width,
            height: meta.height,
            resolutionTag:
              meta.kind === 'audio'
                ? 'AUDIO'
                : meta.height >= 2160
                  ? '4K'
                  : meta.height >= 1440
                    ? '2.7K'
                    : meta.height >= 1080
                      ? 'FHD'
                      : `${meta.height}p`,
          }
        } else if (existing) {
          nextAssets[meta.id] = { ...existing, id: meta.id }
        } else {
          missingNames.push(meta.name)
        }
      }

      if (missingNames.length > 0 && !allowPartial) {
        const linkedCount = Object.keys(nextAssets).length
        setPendingRelinkCount(linkedCount)
        setPendingProject(project)
        setRelinkNotice(
          `총 ${project.assets.length}개 중 ${linkedCount}개 연결됨 · 남은 원본 파일 ${missingNames.length}개(${missingNames.slice(0, 3).join(', ')}${missingNames.length > 3 ? ' 등' : ''})를 추가로 선택하세요.`,
        )
        return false
      }

      const validAssetIds = new Set(Object.keys(nextAssets))
      const nextVideoClips = project.videoClips.filter((c) =>
        validAssetIds.has(c.assetId),
      )
      const nextMusicClip =
        project.musicClip && validAssetIds.has(project.musicClip.assetId)
          ? project.musicClip
          : null
      if (project.history) {
        const filtered = filterHistoryByValidAssets(
          project.history,
          validAssetIds,
        )
        const trimmed = trimHistoryForLimit(
          filtered.undo,
          filtered.redo,
          MAX_HISTORY_ENTRIES,
        )
        undoStackRef.current = trimmed.undo
        redoStackRef.current = trimmed.redo
        currentHistoryMetaRef.current = {
          id: nextId('hist'),
          label: filtered.currentLabel || '프로젝트 열기',
          timestamp: filtered.currentTimestamp ?? Date.now(),
        }
      } else {
        undoStackRef.current = []
        redoStackRef.current = []
        currentHistoryMetaRef.current = {
          id: nextId('hist'),
          label: '프로젝트 열기',
          timestamp: Date.now(),
        }
      }
      lastCoalesceRef.current = null
      setHistoryTick((t) => t + 1)
      setAspectRatio(project.aspectRatio)
      setAssets(nextAssets)
      setVideoClips(nextVideoClips)
      setTextClips(project.textClips)
      setMusicClip(nextMusicClip)
      setSavedSignature(
        computeProjectSignature({
          aspectRatio: project.aspectRatio,
          videoClips: nextVideoClips,
          textClips: project.textClips,
          musicClip: nextMusicClip,
        }),
      )
      setPlayhead(project.playhead ?? 0)
      setPlaybackRate(1)
      setSelection(null)
      setMultiSelection({ videoIds: [], textIds: [] })
      pendingRelinkMapRef.current.clear()
      setPendingRelinkCount(0)
      setPendingProject(null)
      setPendingIsAutosave(false)
      setRelinkNotice(null)
      return true
    },
    [assets],
  )

  const executeStartNewProject = useCallback(async () => {
    const baseName =
      newProjectName.trim().replace(/\.json$/i, '').trim() ||
      formatDefaultProjectName()
    const fileName = `${baseName}.json`

    const win = window as Window & {
      showDirectoryPicker?: (opts?: {
        id?: string
        mode?: 'read' | 'readwrite'
        startIn?: FileSystemHandle | string
      }) => Promise<FileSystemDirectoryHandle>
    }

    const emptyProject = serializeProject({
      aspectRatio: DEFAULT_ASPECT_RATIO,
      playhead: 0,
      assets: {},
      videoClips: [],
      textClips: [],
      musicClip: null,
    })

    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const startIn = getPickerStartIn()
        let dirHandle: FileSystemDirectoryHandle
        try {
          dirHandle = await win.showDirectoryPicker({
            mode: 'readwrite',
            ...(startIn ? { startIn } : { id: 'kremble-workspace' }),
          })
        } catch (innerErr) {
          if ((innerErr as Error).name === 'AbortError' || !startIn) {
            throw innerErr
          }
          dirHandle = await win.showDirectoryPicker({
            id: 'kremble-workspace',
            mode: 'readwrite',
          })
        }
        const fileHandle = await dirHandle.getFileHandle(fileName, {
          create: true,
        })
        const writable = await fileHandle.createWritable()
        await writable.write(
          new Blob([JSON.stringify(emptyProject, null, 2)], {
            type: 'application/json',
          }),
        )
        await writable.close()
        setWorkspaceDirHandle(dirHandle)
        lastStartInRef.current = dirHandle
        void saveWorkspaceDirHandle(fileHandle.name, dirHandle)
        projectFileHandleRef.current = fileHandle
        void saveLastProjectFileHandle(fileHandle)
        setProjectFileName(fileHandle.name)
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
      }
    } else {
      const res = await saveProjectWithHandle(
        emptyProject,
        null,
        true,
        undefined,
        fileName,
      )
      if (res.cancelled) return
      projectFileHandleRef.current = res.handle
      if (res.handle) {
        lastStartInRef.current = res.handle
        void saveLastProjectFileHandle(res.handle)
        setProjectFileName(res.handle.name)
      }
    }

    undoStackRef.current = []
    redoStackRef.current = []
    currentHistoryMetaRef.current = {
      id: nextId('hist'),
      label: '새 프로젝트',
      timestamp: Date.now(),
    }
    lastCoalesceRef.current = null
    setHistoryTick((t) => t + 1)
    setAspectRatio(DEFAULT_ASPECT_RATIO)
    setAssets({})
    setVideoClips([])
    setTextClips([])
    setMusicClip(null)
    setSavedSignature(
      computeProjectSignature({
        aspectRatio: DEFAULT_ASPECT_RATIO,
        videoClips: [],
        textClips: [],
        musicClip: null,
      }),
    )
    setSelection(null)
    setMultiSelection({ videoIds: [], textIds: [] })
    setPlayhead(0)
    setPlaybackRate(1)
    setPendingProject(null)
    setPendingIsAutosave(false)
    setRelinkNotice(null)
    void clearAutosaveProject()
    setWelcomeOpen(false)
  }, [newProjectName, getPickerStartIn])

  const handleStartNewProject = useCallback(() => {
    runWithUnsavedGuard({
      title: '새 프로젝트를 시작할까요?',
      description:
        '현재 프로젝트에 저장하지 않은 변경 사항이 있습니다. 새 프로젝트를 시작하면 현재 작업 내용이 사라집니다.',
      proceedLabel: '새 프로젝트 시작',
      onProceed: executeStartNewProject,
    })
  }, [runWithUnsavedGuard, executeStartNewProject])

  const handleSaveProject = useCallback(
    async (forceSaveAs = false): Promise<boolean> => {
      const project = serializeProject({
        aspectRatio,
        playhead,
        assets,
        videoClips,
        textClips,
        musicClip,
        history: {
          undo: undoStackRef.current,
          redo: redoStackRef.current,
          currentLabel: currentHistoryMetaRef.current.label,
          currentTimestamp: currentHistoryMetaRef.current.timestamp,
        },
      })
      const res = await saveProjectWithHandle(
        project,
        projectFileHandleRef.current,
        forceSaveAs,
        workspaceDirHandle ?? lastStartInRef.current,
        projectFileName,
      )
      if (res.handle) {
        projectFileHandleRef.current = res.handle
        lastStartInRef.current = workspaceDirHandle ?? res.handle
        void saveLastProjectFileHandle(res.handle)
        setProjectFileName(res.handle.name)
        if (workspaceDirHandle) {
          void saveWorkspaceDirHandle(res.handle.name, workspaceDirHandle)
        }
      }
      if (res.saved) {
        setSavedSignature(projectContentSignature)
      }
      return res.saved
    },
    [
      aspectRatio,
      playhead,
      assets,
      videoClips,
      textClips,
      musicClip,
      workspaceDirHandle,
      projectFileName,
      projectContentSignature,
    ],
  )

  const executeOpenProjectWithPicker = useCallback(async () => {
    const win = window as Window & {
      showOpenFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle[]>
      showDirectoryPicker?: (opts?: {
        id?: string
        mode?: 'read' | 'readwrite'
        startIn?: FileSystemHandle | string
      }) => Promise<FileSystemDirectoryHandle>
    }
    if (typeof win.showOpenFilePicker === 'function') {
      try {
        const startIn = getPickerStartIn()
        const pickerTypes = [
          {
            description: 'KrembleCut 프로젝트 파일',
            accept: { 'application/json': ['.json'] },
          },
        ]
        let handles: FileSystemFileHandle[]
        try {
          handles = await win.showOpenFilePicker({
            multiple: false,
            ...(startIn ? { startIn } : { id: 'kremble-workspace' }),
            types: pickerTypes,
          })
        } catch (innerErr) {
          if ((innerErr as Error).name === 'AbortError' || !startIn) {
            throw innerErr
          }
          handles = await win.showOpenFilePicker({
            multiple: false,
            id: 'kremble-workspace',
            types: pickerTypes,
          })
        }
        const handle = handles[0]
        if (!handle) return
        const file = await handle.getFile()
        const raw = await file.text()
        const parsed = parseProjectJson(raw)
        projectFileHandleRef.current = handle
        lastStartInRef.current = handle
        void saveLastProjectFileHandle(handle)
        setProjectFileName(file.name)
        setPendingIsAutosave(false)

        let nextDir = await resolveWorkspaceDirHandle(file.name, handle)
        if (!nextDir && typeof win.showDirectoryPicker === 'function') {
          try {
            nextDir = await win.showDirectoryPicker({
              mode: 'readwrite',
              startIn: handle,
            })
            void saveWorkspaceDirHandle(file.name, nextDir)
          } catch (dirErr) {
            if ((dirErr as Error).name !== 'AbortError') {
              try {
                nextDir = await win.showDirectoryPicker({ mode: 'readwrite' })
                void saveWorkspaceDirHandle(file.name, nextDir)
              } catch {
                // Continue without directory handle if user cancels
              }
            }
          }
        }
        if (nextDir) {
          setWorkspaceDirHandle(nextDir)
          lastStartInRef.current = nextDir
        }

        const resolved = await resolveSavedAssetFiles(
          parsed.assets,
          nextDir ?? workspaceDirHandle,
        )
        pendingRelinkMapRef.current = new Map(resolved)
        applyRestoredProject(parsed, pendingRelinkMapRef.current, false)
        return
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
      }
    }
    projectInputRef.current?.click()
  }, [workspaceDirHandle, applyRestoredProject, getPickerStartIn])

  const handleOpenProjectWithPicker = useCallback(() => {
    runWithUnsavedGuard({
      title: '다른 프로젝트를 불러올까요?',
      description:
        '현재 프로젝트에 저장하지 않은 변경 사항이 있습니다. 다른 프로젝트를 불러오면 현재 작업 내용이 대체됩니다.',
      proceedLabel: '불러오기',
      onProceed: executeOpenProjectWithPicker,
    })
  }, [runWithUnsavedGuard, executeOpenProjectWithPicker])

  const handleImportProjectFile = useCallback(
    async (files: FileList | null) => {
      const file = files?.[0]
      if (!file) return
      try {
        const raw = await file.text()
        const parsed = parseProjectJson(raw)
        setProjectFileName(file.name)
        setPendingIsAutosave(false)
        const nextDir = await resolveWorkspaceDirHandle(file.name)
        if (nextDir) {
          setWorkspaceDirHandle(nextDir)
          lastStartInRef.current = nextDir
        }
        const resolved = await resolveSavedAssetFiles(
          parsed.assets,
          nextDir ?? workspaceDirHandle,
        )
        pendingRelinkMapRef.current = new Map(resolved)
        applyRestoredProject(parsed, pendingRelinkMapRef.current, false)
      } catch (err) {
        setRelinkNotice(
          `프로젝트 파일을 읽지 못했습니다: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    },
    [workspaceDirHandle, applyRestoredProject],
  )

  const handleRelinkFiles = useCallback(
    (files: FileList | File[] | null, handles?: FileSystemFileHandle[]) => {
      if (!files || !pendingProject) return
      const list = Array.from(files)
      if (list.length === 0) return

      for (const meta of pendingProject.assets) {
        let matchedIdx = list.findIndex(
          (f) =>
            f.name === meta.name &&
            (meta.size ? f.size === meta.size : true),
        )
        if (matchedIdx === -1) {
          matchedIdx = list.findIndex(
            (f) => f.name.toLowerCase() === meta.name.toLowerCase(),
          )
        }
        if (matchedIdx !== -1) {
          const matchedFile = list[matchedIdx]
          pendingRelinkMapRef.current.set(meta.id, matchedFile)
          if (handles?.[matchedIdx]) {
            void saveAssetHandlesForFile(
              meta.id,
              matchedFile,
              handles[matchedIdx],
            )
          }
        }
      }
      applyRestoredProject(pendingProject, pendingRelinkMapRef.current, false)
    },
    [pendingProject, applyRestoredProject],
  )

  const pickRelinkFilesWithHandles = useCallback(async () => {
    const win = window as Window & {
      showOpenFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle[]>
    }
    if (typeof win.showOpenFilePicker === 'function') {
      try {
        const startIn = getPickerStartIn()
        const pickerTypes = [
          {
            description: '비디오 및 오디오 파일',
            accept: {
              'video/*': ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'],
              'audio/*': ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'],
            },
          },
        ]
        let handles: FileSystemFileHandle[]
        try {
          handles = await win.showOpenFilePicker({
            multiple: true,
            ...(startIn ? { startIn } : { id: 'kremble-workspace' }),
            types: pickerTypes,
          })
        } catch (innerErr) {
          if ((innerErr as Error).name === 'AbortError' || !startIn) {
            throw innerErr
          }
          handles = await win.showOpenFilePicker({
            multiple: true,
            id: 'kremble-workspace',
            types: pickerTypes,
          })
        }
        const files = await Promise.all(handles.map((h) => h.getFile()))
        handleRelinkFiles(files, handles)
        return
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
      }
    }
    relinkInputRef.current?.click()
  }, [handleRelinkFiles, getPickerStartIn])

  const pickRelinkDirectory = useCallback(async () => {
    if (!pendingProject) return
    const win = window as Window & {
      showDirectoryPicker?: (opts?: {
        id?: string
        mode?: 'read' | 'readwrite'
        startIn?: FileSystemHandle | string
      }) => Promise<FileSystemDirectoryHandle>
    }
    if (typeof win.showDirectoryPicker !== 'function') {
      relinkInputRef.current?.click()
      return
    }
    try {
      const startIn = getPickerStartIn()
      let dirHandle: FileSystemDirectoryHandle
      try {
        dirHandle = await win.showDirectoryPicker({
          mode: 'read',
          ...(startIn ? { startIn } : { id: 'kremble-workspace' }),
        })
      } catch (innerErr) {
        if ((innerErr as Error).name === 'AbortError' || !startIn) {
          throw innerErr
        }
        dirHandle = await win.showDirectoryPicker({
          id: 'kremble-workspace',
          mode: 'read',
        })
      }
      lastStartInRef.current = dirHandle
      const matched = await resolveAssetsFromDirectory(
        dirHandle,
        pendingProject.assets,
      )
      for (const [assetId, file] of matched.entries()) {
        pendingRelinkMapRef.current.set(assetId, file)
      }
      applyRestoredProject(pendingProject, pendingRelinkMapRef.current, false)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
    }
  }, [pendingProject, applyRestoredProject, getPickerStartIn])

  const handleRunAiMusicRemoval = useCallback(
    async (clip: VideoClip) => {
      const asset = assets[clip.assetId]
      if (!asset || aiRemovalState.active) return
      setAiRemovalState({
        active: true,
        clipId: clip.id,
        progress: 2,
        status: 'AI 모델 준비 중...',
        error: null,
      })
      try {
        const transientPreserve = clip.aiTransientPreserve ?? 0.75
        const ambienceBlend = clip.aiAmbienceBlend ?? 0
        const cleanUrl = await separateSpeechWithAi(
          asset.url,
          (pct, msg) => {
            setAiRemovalState((prev) => ({
              ...prev,
              progress: pct <= 1 ? Math.round(pct * 100) : Math.round(pct),
              status: msg,
            }))
          },
          { transientPreserve, ambienceBlend },
        )
        setVideoClips((prev) =>
          prev.map((c) => {
            if (c.assetId !== clip.assetId) return c
            return {
              ...c,
              aiCleanAudioUrl: cleanUrl,
              useAiCleanAudio: true,
              aiTransientPreserve: c.aiTransientPreserve ?? transientPreserve,
              aiAmbienceBlend: c.aiAmbienceBlend ?? ambienceBlend,
            }
          }),
        )
        setAiRemovalState({
          active: false,
          clipId: null,
          progress: 100,
          status: '완료',
          error: null,
        })
      } catch (err) {
        setAiRemovalState({
          active: false,
          clipId: clip.id,
          progress: 0,
          status: '',
          error: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [assets, aiRemovalState.active],
  )

  const projectBaseName = useMemo(
    () =>
      (projectFileName || 'kremble-project')
        .replace(/\.kremble\.json$/i, '')
        .replace(/\.json$/i, ''),
    [projectFileName],
  )

  const loadingCleanPlatesRef = useRef<Set<string>>(new Set())
  const loadingOutgoingFramesRef = useRef<Set<string>>(new Set())

  const ensureCleanPlate = useCallback(
    (assetId: string, refSourceTime: number, onReady?: () => void) => {
      const asset = assets[assetId]
      if (!asset?.url) return
      const key = `${assetId}:${refSourceTime.toFixed(2)}`
      if (cleanPlatesRef.current.has(key) || loadingCleanPlatesRef.current.has(key)) {
        return
      }
      loadingCleanPlatesRef.current.add(key)

      const tempVideo = document.createElement('video')
      tempVideo.muted = true
      tempVideo.playsInline = true
      tempVideo.preload = 'auto'
      tempVideo.src = asset.url

      const cleanup = () => {
        loadingCleanPlatesRef.current.delete(key)
        tempVideo.src = ''
      }

      tempVideo.onloadeddata = () => {
        const clamped = Math.max(
          0,
          Math.min(
            Math.max(0, (tempVideo.duration || refSourceTime) - 0.02),
            refSourceTime,
          ),
        )
        tempVideo.currentTime = clamped
      }
      tempVideo.onseeked = () => {
        const w = tempVideo.videoWidth || 1920
        const h = tempVideo.videoHeight || 1080
        const plateCanvas = document.createElement('canvas')
        plateCanvas.width = w
        plateCanvas.height = h
        const pCtx = plateCanvas.getContext('2d')
        if (pCtx) {
          pCtx.drawImage(tempVideo, 0, 0, w, h)
          cleanPlatesRef.current.set(key, plateCanvas)
          onReady?.()
        }
        cleanup()
      }
      tempVideo.onerror = cleanup
    },
    [assets],
  )

  const ensureOutgoingTransitionFrame = useCallback(
    (
      clip: VideoClip,
      sourceTime: number,
      ratio: AspectRatio,
      onReady?: () => void,
    ) => {
      const asset = assets[clip.assetId]
      if (!asset?.url) return
      const key = getOutgoingTransitionCacheKey(clip, sourceTime, ratio)
      if (
        outgoingFramesRef.current.has(key) ||
        loadingOutgoingFramesRef.current.has(key)
      ) {
        return
      }
      loadingOutgoingFramesRef.current.add(key)

      const tempVideo = document.createElement('video')
      tempVideo.muted = true
      tempVideo.playsInline = true
      tempVideo.preload = 'auto'
      tempVideo.src = asset.url

      const cleanup = () => {
        loadingOutgoingFramesRef.current.delete(key)
        tempVideo.src = ''
      }

      tempVideo.onloadeddata = () => {
        const clamped = Math.max(
          0,
          Math.min(
            Math.max(0, (tempVideo.duration || sourceTime) - 0.02),
            sourceTime,
          ),
        )
        tempVideo.currentTime = clamped
      }
      tempVideo.onseeked = () => {
        const w = ratio === '16:9' ? 960 : 540
        const h = ratio === '16:9' ? 540 : 960
        const snap = document.createElement('canvas')
        snap.width = w
        snap.height = h
        const sCtx = snap.getContext('2d')
        if (sCtx) {
          sCtx.fillStyle = '#000000'
          sCtx.fillRect(0, 0, w, h)
          drawVideoFrame(sCtx, w, h, tempVideo, clip)
          drawVideoOutOfFocus(sCtx, w, h, tempVideo, clip)
          drawVideoMasks(sCtx, w, h, tempVideo, clip, cleanPlatesRef.current)
          outgoingFramesRef.current.set(key, snap)
          onReady?.()
        }
        cleanup()
      }
      tempVideo.onerror = cleanup
    },
    [assets],
  )

  useEffect(() => {
    const seams = findVideoTransitionSeams(videoClips)
    for (const seam of seams) {
      if (seam.transition === 'none' || seam.transition === 'fade') continue
      const endSourceTime = Math.max(
        0,
        Math.min(
          Math.max(0, seam.prevClip.sourceDuration - 0.02),
          seam.prevClip.sourceStart + seam.prevClip.duration - 0.02,
        ),
      )
      ensureOutgoingTransitionFrame(
        seam.prevClip,
        endSourceTime,
        aspectRatio,
        () => {
          drawPreviewRef.current()
        },
      )
    }
  }, [videoClips, aspectRatio, ensureOutgoingTransitionFrame])

  // Render transparent overlay canvas (masks, transitions, captions) while hardware <video> renders footage
  const drawPreview = useCallback(() => {
    const canvas = previewCanvasRef.current
    if (!canvas) return
    const previewW = aspectRatio === '16:9' ? 960 : 540
    const previewH = aspectRatio === '16:9' ? 540 : 960
    if (canvas.width !== previewW || canvas.height !== previewH) {
      canvas.width = previewW
      canvas.height = previewH
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, previewW, previewH)

    if (
      activeVideoClip &&
      !videoTrackHidden &&
      activeVideoTransition &&
      videoElRef.current
    ) {
      let outgoingFrame: HTMLCanvasElement | null = null
      if (
        activeVideoTransition.type !== 'fade' &&
        activeVideoTransition.outgoingClip &&
        activeVideoTransition.outgoingSourceTime !== null
      ) {
        const key = getOutgoingTransitionCacheKey(
          activeVideoTransition.outgoingClip,
          activeVideoTransition.outgoingSourceTime,
          aspectRatio,
        )
        outgoingFrame = outgoingFramesRef.current.get(key) ?? null
        if (!outgoingFrame) {
          ensureOutgoingTransitionFrame(
            activeVideoTransition.outgoingClip,
            activeVideoTransition.outgoingSourceTime,
            aspectRatio,
            () => {
              drawPreviewRef.current()
            },
          )
        }
      }
      ctx.fillStyle = '#000000'
      ctx.fillRect(0, 0, previewW, previewH)
      drawVideoLayerWithTransition(
        ctx,
        previewW,
        previewH,
        videoElRef.current,
        activeVideoClip,
        cleanPlatesRef.current,
        {
          type: activeVideoTransition.type,
          progress: activeVideoTransition.progress,
          outgoingFrame,
        },
      )
    } else {
      const hasVideoTransform = Boolean(
        activeVideoClip &&
          ((activeVideoClip.rotation ?? 0) !== 0 ||
            activeVideoClip.flipHorizontal),
      )
      if (
        activeVideoClip &&
        !videoTrackHidden &&
        hasVideoTransform &&
        videoElRef.current
      ) {
        ctx.fillStyle = '#000000'
        ctx.fillRect(0, 0, previewW, previewH)
        drawVideoFrame(
          ctx,
          previewW,
          previewH,
          videoElRef.current,
          activeVideoClip,
        )
      }

      if (
        activeVideoClip &&
        !videoTrackHidden &&
        activeVideoClip.outOfFocus?.enabled
      ) {
        drawVideoOutOfFocus(
          ctx,
          previewW,
          previewH,
          videoElRef.current,
          activeVideoClip,
        )
      }

      if (
        activeVideoClip &&
        !videoTrackHidden &&
        activeVideoClip.masks &&
        activeVideoClip.masks.length > 0
      ) {
        for (const mask of activeVideoClip.masks) {
          if (mask.mode === 'clean-plate') {
            const refT = mask.refSourceTime ?? activeVideoClip.sourceStart
            const key = `${activeVideoClip.assetId}:${refT.toFixed(2)}`
            if (!cleanPlatesRef.current.has(key)) {
              ensureCleanPlate(activeVideoClip.assetId, refT, () => {
                drawPreviewRef.current()
              })
            }
          }
        }
        drawVideoMasks(
          ctx,
          previewW,
          previewH,
          videoElRef.current,
          activeVideoClip,
          cleanPlatesRef.current,
        )
      }
    }

    for (const textClip of activeTextClips) {
      drawTextClip(ctx, previewW, previewH, textClip, playhead)
    }
  }, [
    aspectRatio,
    activeVideoClip,
    activeVideoTransition,
    videoTrackHidden,
    activeTextClips,
    playhead,
    ensureCleanPlate,
    ensureOutgoingTransitionFrame,
  ])

  const drawPreviewRef = useRef(drawPreview)
  drawPreviewRef.current = drawPreview

  const activeVideoClipRef = useRef(activeVideoClip)
  activeVideoClipRef.current = activeVideoClip

  const totalDurationRef = useRef(totalDuration)
  totalDurationRef.current = totalDuration

  useEffect(() => {
    drawPreview()
  }, [drawPreview, playhead])

  useEffect(() => {
    if (activeTextClips.length === 0) return
    let cancelled = false
    void ensureTextClipsFontsLoaded(activeTextClips).then(() => {
      if (!cancelled) drawPreviewRef.current()
    })
    return () => {
      cancelled = true
    }
  }, [activeTextClips])

  useEffect(() => {
    if (typeof document === 'undefined' || !('fonts' in document)) return
    const fontSet = document.fonts
    if (!fontSet || typeof fontSet.addEventListener !== 'function') return
    const onLoadingDone = () => {
      drawPreviewRef.current()
    }
    fontSet.addEventListener('loadingdone', onLoadingDone)
    return () => {
      fontSet.removeEventListener('loadingdone', onLoadingDone)
    }
  }, [])

  // Playback loop
  useEffect(() => {
    if (!isPlaying) {
      videoElRef.current?.pause()
      return
    }

    let rafId = 0
    let lastTs = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000)
      lastTs = now

      const v = videoElRef.current
      const clip = activeVideoClipRef.current
      const total = totalDurationRef.current
      const rate = playbackRateRef.current

      if (v) {
        if (v.playbackRate !== rate) {
          v.playbackRate = rate
        }
        if (clip && activeAssetUrl && v.paused && v.readyState >= 2) {
          void v.play().catch(() => {})
        }
      }

      setPlayhead((prev) => {
        const next = prev + dt * rate
        if (total > 0 && next >= total) {
          v?.pause()
          setIsPlaying(false)
          return total
        }
        return next
      })

      drawPreviewRef.current()
      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, activeAssetUrl])

  // Keep video element in sync when a clip transition occurs mid-playback
  useEffect(() => {
    const v = videoElRef.current
    if (!v || !isPlaying || !activeVideoClip) return
    const expected =
      activeVideoClip.sourceStart + (playhead - activeVideoClip.timelineStart)
    if (Math.abs(v.currentTime - expected) > 0.25) {
      v.currentTime = expected
    }
  }, [activeVideoClip?.id, isPlaying])

  const appendVideoAssetToTimeline = useCallback(
    (asset: MediaAsset, targetRatio: AspectRatio, withHistory = true) => {
      if (withHistory) pushHistory('비디오 클립 추가')
      const clipId = nextId('vclip')
      setVideoClips((prev) => {
        const start = getVideoTimelineDuration(prev)
        const newClip: VideoClip = {
          id: clipId,
          assetId: asset.id,
          name: asset.name,
          timelineStart: start,
          duration: asset.duration || 5,
          sourceStart: 0,
          sourceDuration: asset.duration || 5,
          fitMode: targetRatio === '9:16' ? 'cover' : 'contain',
          scale: 1,
          offsetX: 0,
          offsetY: 0,
          volume: 0.5,
          muted: false,
        }
        return [...prev, newClip]
      })
      setSelection({ kind: 'video', id: clipId })
    },
    [pushHistory],
  )

  const handleImportVideos = async (
    files: FileList | File[] | null,
    handles?: FileSystemFileHandle[],
  ) => {
    if (!files || files.length === 0) return
    const wasEmptyProject = videoClips.length === 0 && textClips.length === 0
    const list = Array.from(files)
    let createdDefaultCaptions = false
    let pushedHistoryForImport = false

    for (let idx = 0; idx < list.length; idx++) {
      const file = list[idx]
      const url = URL.createObjectURL(file)
      try {
        const meta = await readVideoMetadata(url)
        const relativePath = handles?.[idx]
          ? await computeRelativePath(workspaceDirHandle, handles[idx])
          : undefined
        const asset: MediaAsset = {
          id: nextId('asset'),
          name: file.name,
          kind: 'video',
          url,
          file,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          resolutionTag: detectResolutionTag(meta.width, meta.height),
          ...(relativePath ? { relativePath } : {}),
        }
        if (handles?.[idx]) {
          void saveAssetHandlesForFile(asset.id, file, handles[idx])
        }
        if (!pushedHistoryForImport) {
          pushHistory('비디오 추가')
          pushedHistoryForImport = true
        }
        setAssets((prev) => ({ ...prev, [asset.id]: asset }))
        appendVideoAssetToTimeline(asset, aspectRatio, false)

        // When starting a brand new project, create 3 auto-synced default text layers:
        // Layer 0 (타이틀): 전체화면 텍스트 (0 ~ 전체 영상 길이)
        // Layer 1 (하단 캡션): 하단 가운데 정렬 (타이틀 트랜지션 종료 ~ 전체 영상 길이, 영상 클립 자동 분할)
        // Layer 2 (상단 캡션): 상단 오른쪽 정렬 (타이틀 트랜지션 종료 ~ 전체 영상 길이, 영상 클립 자동 분할)
        if (wasEmptyProject && !createdDefaultCaptions) {
          createdDefaultCaptions = true
          const fullSize = 50
          const bottomY = aspectRatio === '9:16' ? 0.76 : 0.86
          const topY = aspectRatio === '9:16' ? 0.16 : 0.13
          const rightX = aspectRatio === '9:16' ? 0.86 : 0.92
          const capEnd = Math.max(0.1, meta.duration)
          const capStart = Math.min(
            DEFAULT_TRANSITION_DURATION,
            Math.max(0, capEnd - 0.1),
          )
          const capDur = Math.max(0.1, capEnd - capStart)
          const defaultCaptions: TextClip[] = [
            {
              id: nextId('text'),
              text: '전체화면 텍스트',
              defaultColor: '#FFFFFF',
              charColors: {},
              fontSize: fullSize,
              fontWeight: 700,
              fontFamily: DEFAULT_FONT_ID,
              strokeColor: '#000000',
              strokeWidth: Number((fullSize * 0.1).toFixed(1)),
              backgroundColor: '',
              timelineStart: 0,
              duration: capEnd,
              layer: 0,
              x: 0.5,
              y: 0.5,
              align: 'left',
              defaultRole: 'title',
              isDynamic: true,
              transition: 'shrink',
              transitionDuration: DEFAULT_TRANSITION_DURATION,
              transitionStartPos: 'center',
              transitionEndPos: 'top-left',
              transitionEndBehavior: 'stay',
            },
            {
              id: nextId('text'),
              text: '하단 캡션',
              defaultColor: '#FFFFFF',
              charColors: {},
              fontSize: 64,
              fontWeight: 700,
              fontFamily: DEFAULT_FONT_ID,
              strokeColor: '#000000',
              strokeWidth: 6.4,
              backgroundColor: '',
              timelineStart: capStart,
              duration: capDur,
              layer: 1,
              x: 0.5,
              y: bottomY,
              align: 'center',
              defaultRole: 'bottom-caption',
              syncSegmentsToVideoClips: true,
              captionSegments: [
                {
                  id: nextId('cseg'),
                  text: '하단 캡션',
                  charColors: {},
                },
              ],
              captionBoundaries: [],
              transition: 'none',
            },
            {
              id: nextId('text'),
              text: '상단 캡션',
              defaultColor: '#FFFFFF',
              charColors: {},
              fontSize: 64,
              fontWeight: 700,
              fontFamily: DEFAULT_FONT_ID,
              strokeColor: '#000000',
              strokeWidth: 6.4,
              backgroundColor: '',
              timelineStart: capStart,
              duration: capDur,
              layer: 2,
              x: rightX,
              y: topY,
              align: 'right',
              defaultRole: 'top-caption',
              syncSegmentsToVideoClips: true,
              captionSegments: [
                {
                  id: nextId('cseg'),
                  text: '상단 캡션',
                  charColors: {},
                },
              ],
              captionBoundaries: [],
              transition: 'none',
            },
          ]
          setTextClips(defaultCaptions)
        }
      } catch {
        URL.revokeObjectURL(url)
      }
    }
  }

  const pickVideosWithHandles = async () => {
    const win = window as Window & {
      showOpenFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle[]>
    }
    if (typeof win.showOpenFilePicker === 'function') {
      try {
        const startIn = getPickerStartIn()
        const pickerTypes = [
          {
            description: '비디오 파일',
            accept: {
              'video/*': ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'],
            },
          },
        ]
        let handles: FileSystemFileHandle[]
        try {
          handles = await win.showOpenFilePicker({
            multiple: true,
            ...(startIn ? { startIn } : { id: 'kremble-workspace' }),
            types: pickerTypes,
          })
        } catch (innerErr) {
          if ((innerErr as Error).name === 'AbortError' || !startIn) {
            throw innerErr
          }
          handles = await win.showOpenFilePicker({
            multiple: true,
            id: 'kremble-workspace',
            types: pickerTypes,
          })
        }
        const files = await Promise.all(handles.map((h) => h.getFile()))
        await handleImportVideos(files, handles)
        return
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
      }
    }
    videoInputRef.current?.click()
  }

  const handleImportMusic = async (
    files: FileList | File[] | null,
    handles?: FileSystemFileHandle[],
  ) => {
    if (!files || files.length === 0) return
    const file = files[0]
    const url = URL.createObjectURL(file)
    try {
      const meta = await readAudioMetadata(url)
      const relativePath = handles?.[0]
        ? await computeRelativePath(workspaceDirHandle, handles[0])
        : undefined
      const asset: MediaAsset = {
        id: nextId('music-asset'),
        name: file.name,
        kind: 'audio',
        url,
        file,
        duration: meta.duration,
        width: 0,
        height: 0,
        resolutionTag: 'Audio',
        ...(relativePath ? { relativePath } : {}),
      }
      if (handles?.[0]) {
        void saveAssetHandlesForFile(asset.id, file, handles[0])
      }
      pushHistory('배경 음악 추가')
      setAssets((prev) => ({ ...prev, [asset.id]: asset }))
      const mId = nextId('music')
      setMusicClip({
        id: mId,
        assetId: asset.id,
        name: file.name,
        sourceDuration: meta.duration,
        volume: 0.5,
        fadeInSec: 1,
        fadeOutSec: 1,
        loop: true,
        enabled: true,
      })
      setSelection({ kind: 'music', id: mId })
    } catch {
      URL.revokeObjectURL(url)
    }
  }

  const pickMusicWithHandle = async () => {
    const win = window as Window & {
      showOpenFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle[]>
    }
    if (typeof win.showOpenFilePicker === 'function') {
      try {
        const startIn = getPickerStartIn()
        const pickerTypes = [
          {
            description: '오디오 파일',
            accept: {
              'audio/*': ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'],
            },
          },
        ]
        let handles: FileSystemFileHandle[]
        try {
          handles = await win.showOpenFilePicker({
            multiple: false,
            ...(startIn ? { startIn } : { id: 'kremble-workspace' }),
            types: pickerTypes,
          })
        } catch (innerErr) {
          if ((innerErr as Error).name === 'AbortError' || !startIn) {
            throw innerErr
          }
          handles = await win.showOpenFilePicker({
            multiple: false,
            id: 'kremble-workspace',
            types: pickerTypes,
          })
        }
        const files = await Promise.all(handles.map((h) => h.getFile()))
        await handleImportMusic(files, handles)
        return
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
      }
    }
    audioInputRef.current?.click()
  }

  const handleSwitchAspectRatio = (nextRatio: AspectRatio) => {
    if (nextRatio === aspectRatio) return
    runWithUnsavedGuard({
      title: '화면 비율을 변경할까요?',
      description: `현재 프로젝트에 저장하지 않은 변경 사항이 있습니다. 화면 비율을 ${nextRatio}로 변경하면 모든 비디오 클립의 화면 맞춤(Fit/Cover)이 재조정됩니다.`,
      proceedLabel: `${nextRatio}로 변경`,
      onProceed: () => {
        pushHistory(`화면 비율 변경 (${nextRatio})`)
        setAspectRatio(nextRatio)
        setVideoClips((prev) =>
          prev.map((c) => ({
            ...c,
            fitMode: nextRatio === '9:16' ? 'cover' : 'contain',
          })),
        )
      },
    })
  }

  // Timeline operations
  const selectedVideoClip =
    selection?.kind === 'video'
      ? videoClips.find((c) => c.id === selection.id) ?? null
      : null

  const selectedTextClip =
    selection?.kind === 'text'
      ? textClips.find((t) => t.id === selection.id) ?? null
      : null

  const updateSelectedOutOfFocus = useCallback(
    (patch: Partial<VideoOutOfFocus>, withHistory = false) => {
      if (!selectedVideoClip) return
      if (withHistory) {
        pushHistory('아웃포커싱 설정')
      } else {
        pushHistory(
          '아웃포커싱 조정',
          `oof:${selectedVideoClip.id}:${Object.keys(patch).sort().join(',')}`,
        )
      }
      setVideoClips((prev) =>
        prev.map((c) =>
          c.id === selectedVideoClip.id
            ? {
                ...c,
                outOfFocus: {
                  ...DEFAULT_OUT_OF_FOCUS,
                  ...(c.outOfFocus ?? {}),
                  ...patch,
                },
              }
            : c,
        ),
      )
    },
    [selectedVideoClip, pushHistory],
  )

  useEffect(() => {
    if (maskDrawMode || !selectedVideoClip?.outOfFocus?.enabled) {
      setFocusEditMode(false)
      focusDraggingRef.current = false
    }
  }, [maskDrawMode, selectedVideoClip?.outOfFocus?.enabled])

  const handleTrimLeft = useCallback(() => {
    if (selection?.kind === 'text') {
      const target = textClips.find((t) => t.id === selection.id)
      if (
        !target ||
        target.defaultRole !== undefined ||
        lockedCaptionLayers.includes(target.layer ?? 0)
      ) {
        return
      }
      const tEnd = target.timelineStart + target.duration
      if (playhead <= target.timelineStart || playhead >= tEnd - 0.1) return
      pushHistory('캡션 왼쪽 자르기')
      setTextClips((prev) =>
        prev.map((t) =>
          t.id === selection.id
            ? { ...t, timelineStart: playhead, duration: tEnd - playhead }
            : t,
        ),
      )
      return
    }
    if (selection?.kind !== 'video' || videoTrackLocked) return
    const unlockedTexts = textClips.filter(
      (t) =>
        t.defaultRole === undefined &&
        !lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const preservedTexts = textClips.filter(
      (t) =>
        t.defaultRole !== undefined ||
        lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const res = trimClipLeftLinked(
      videoClips,
      unlockedTexts,
      selection.id,
      playhead,
    )
    if (res.nextPlayhead === null) return
    pushHistory('클립 왼쪽 자르기')
    setVideoClips(res.clips)
    setTextClips(
      syncDefaultCaptionTracks(
        res.clips,
        [...res.texts, ...preservedTexts],
        () => nextId('cseg'),
      ),
    )
    setPlayhead(res.nextPlayhead)
  }, [
    selection,
    playhead,
    videoClips,
    textClips,
    videoTrackLocked,
    lockedCaptionLayers,
    pushHistory,
  ])

  const handleTrimRight = useCallback(() => {
    if (selection?.kind === 'text') {
      const target = textClips.find((t) => t.id === selection.id)
      if (
        !target ||
        target.defaultRole !== undefined ||
        lockedCaptionLayers.includes(target.layer ?? 0)
      ) {
        return
      }
      const tEnd = target.timelineStart + target.duration
      if (playhead >= tEnd || playhead <= target.timelineStart + 0.1) return
      pushHistory('캡션 오른쪽 자르기')
      setTextClips((prev) =>
        prev.map((t) =>
          t.id === selection.id
            ? { ...t, duration: playhead - target.timelineStart }
            : t,
        ),
      )
      return
    }
    if (selection?.kind !== 'video' || videoTrackLocked) return
    const unlockedTexts = textClips.filter(
      (t) =>
        t.defaultRole === undefined &&
        !lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const preservedTexts = textClips.filter(
      (t) =>
        t.defaultRole !== undefined ||
        lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const res = trimClipRightLinked(
      videoClips,
      unlockedTexts,
      selection.id,
      playhead,
    )
    if (res.clips === videoClips) return
    pushHistory('클립 오른쪽 자르기')
    setVideoClips(res.clips)
    setTextClips(
      syncDefaultCaptionTracks(
        res.clips,
        [...res.texts, ...preservedTexts],
        () => nextId('cseg'),
      ),
    )
  }, [
    selection,
    playhead,
    videoClips,
    textClips,
    videoTrackLocked,
    lockedCaptionLayers,
    pushHistory,
  ])

  const handleSplit = useCallback(() => {
    if (selection?.kind === 'text') {
      const target = textClips.find((t) => t.id === selection.id)
      if (!target || lockedCaptionLayers.includes(target.layer ?? 0)) return
      if (target.defaultRole === 'title') return
      if (target.captionSegments && target.captionSegments.length > 0) {
        const splitRes = splitSegmentedCaptionAtTime(
          target,
          playhead,
          videoClips,
          () => nextId('cseg'),
        )
        if (!splitRes) return
        pushHistory('캡션 구간 분리')
        setTextClips((prev) =>
          prev.map((t) => (t.id === target.id ? splitRes.clip : t)),
        )
        setActiveCaptionSegIndex(splitRes.newSegmentIndex)
        return
      }
      const res = splitTextClipAtTime(textClips, selection.id, playhead, () =>
        nextId('text'),
      )
      if (!res.rightId) return
      pushHistory('캡션 분리')
      setTextClips(res.texts)
      setSelection({ kind: 'text', id: res.rightId })
      return
    }
    if (videoTrackLocked) return
    const targetVideoId =
      selection?.kind === 'video' ? selection.id : activeVideoClip?.id
    if (!targetVideoId) return
    const res = splitClipAtTime(videoClips, targetVideoId, playhead, () =>
      nextId('vclip'),
    )
    if (!res.rightId) return
    pushHistory('클립 분리')
    setVideoClips(res.clips)
    // Also split unlocked non-default text clips overlapping playhead
    let nextTexts = textClips
    for (const t of textClips) {
      if (t.defaultRole !== undefined) continue
      if (lockedCaptionLayers.includes(t.layer ?? 0)) continue
      if (
        playhead > t.timelineStart + 0.1 &&
        playhead < t.timelineStart + t.duration - 0.1
      ) {
        nextTexts = splitTextClipAtTime(nextTexts, t.id, playhead, () =>
          nextId('text'),
        ).texts
      }
    }
    setTextClips(
      syncDefaultCaptionTracks(res.clips, nextTexts, () => nextId('cseg')),
    )
    setSelection({ kind: 'video', id: res.rightId })
  }, [
    selection,
    activeVideoClip,
    playhead,
    videoClips,
    textClips,
    videoTrackLocked,
    lockedCaptionLayers,
    pushHistory,
  ])

  const handleRemoveGaps = useCallback(() => {
    if (videoClips.length === 0 || videoTrackLocked) return
    pushHistory('타임라인 공백 제거')
    const unlockedTexts = textClips.filter(
      (t) =>
        t.defaultRole === undefined &&
        !lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const preservedTexts = textClips.filter(
      (t) =>
        t.defaultRole !== undefined ||
        lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const res = removeGapsLinked(videoClips, unlockedTexts)
    setVideoClips(res.clips)
    setTextClips(
      syncDefaultCaptionTracks(
        res.clips,
        [...res.texts, ...preservedTexts],
        () => nextId('cseg'),
      ),
    )
  }, [videoClips, textClips, videoTrackLocked, lockedCaptionLayers, pushHistory])

  const handleToggleExtract = useCallback(() => {
    if (videoClips.length === 0 || videoTrackLocked) return
    if (extractStart === null) {
      setExtractStart(playhead)
      return
    }
    const unlockedTexts = textClips.filter(
      (t) =>
        t.defaultRole === undefined &&
        !lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const preservedTexts = textClips.filter(
      (t) =>
        t.defaultRole !== undefined ||
        lockedCaptionLayers.includes(t.layer ?? 0),
    )
    const res = extractRangeLinked(
      videoClips,
      unlockedTexts,
      extractStart,
      playhead,
      () => nextId('vclip'),
    )
    setExtractStart(null)
    if (res.nextPlayhead === null) return
    pushHistory('구간 들어내기')
    setVideoClips(res.clips)
    setTextClips(
      syncDefaultCaptionTracks(
        res.clips,
        [...res.texts, ...preservedTexts],
        () => nextId('cseg'),
      ),
    )
    setPlayhead(res.nextPlayhead)
    const nextActive = findActiveVideoClip(res.clips, res.nextPlayhead)
    setSelection(nextActive ? { kind: 'video', id: nextActive.id } : null)
  }, [
    extractStart,
    playhead,
    videoClips,
    textClips,
    videoTrackLocked,
    lockedCaptionLayers,
    pushHistory,
  ])

  const handleCopySelected = useCallback(() => {
    const multiCount =
      multiSelection.videoIds.length + multiSelection.textIds.length
    if (multiCount > 1) {
      const videos = videoClips
        .filter((c) => multiSelection.videoIds.includes(c.id))
        .map((c) => ({ ...c }))
      const texts = textClips
        .filter((t) => multiSelection.textIds.includes(t.id))
        .map((t) => ({ ...t, charColors: { ...t.charColors } }))
      const allStarts = [
        ...videos.map((v) => v.timelineStart),
        ...texts.map((t) => t.timelineStart),
      ]
      const baseStart = allStarts.length > 0 ? Math.min(...allStarts) : 0
      clipboardRef.current = { kind: 'multi', videos, texts, baseStart }
      return
    }
    if (selection?.kind === 'video') {
      const found = videoClips.find((c) => c.id === selection.id)
      if (found) clipboardRef.current = { kind: 'video', clip: { ...found } }
    } else if (selection?.kind === 'text') {
      const found = textClips.find((t) => t.id === selection.id)
      if (found) {
        clipboardRef.current = {
          kind: 'text',
          clip: { ...found, charColors: { ...found.charColors } },
        }
      }
    }
  }, [selection, multiSelection, videoClips, textClips])

  const handlePasteAtPlayhead = useCallback(() => {
    const copied = clipboardRef.current
    if (!copied) return
    pushHistory('클립 붙여넣기')
    if (copied.kind === 'multi') {
      const newVideoIds: string[] = []
      const newTextIds: string[] = []
      const addedVideos: VideoClip[] = copied.videos.map((v) => {
        const id = nextId('vclip')
        newVideoIds.push(id)
        return {
          ...v,
          id,
          timelineStart: Math.max(0, playhead + (v.timelineStart - copied.baseStart)),
        }
      })
      const workingTexts = [...textClips]
      const addedTexts: TextClip[] = copied.texts.map((t) => {
        const id = nextId('text')
        newTextIds.push(id)
        const start = Math.max(0, playhead + (t.timelineStart - copied.baseStart))
        const layer = findFreeTextLayer(workingTexts, start, t.duration)
        const { defaultRole: _stripRole, ...restText } = t
        const cloned: TextClip = {
          ...restText,
          id,
          timelineStart: start,
          layer,
          charColors: { ...t.charColors },
        }
        workingTexts.push(cloned)
        return cloned
      })
      if (addedVideos.length > 0) {
        setVideoClips((prev) => [...prev, ...addedVideos])
      }
      if (addedTexts.length > 0) {
        setTextClips((prev) => [...prev, ...addedTexts])
      }
      setSelection(null)
      setMultiSelection({ videoIds: newVideoIds, textIds: newTextIds })
      return
    }
    if (copied.kind === 'video') {
      const id = nextId('vclip')
      const cloned: VideoClip = {
        ...copied.clip,
        id,
        timelineStart: playhead,
      }
      setVideoClips((prev) => [...prev, cloned])
      setSelection({ kind: 'video', id })
      setMultiSelection({ videoIds: [], textIds: [] })
    } else {
      const id = nextId('text')
      const layer = findFreeTextLayer(
        textClips,
        playhead,
        copied.clip.duration,
      )
      const { defaultRole: _stripRole, ...restCopiedText } = copied.clip
      const cloned: TextClip = {
        ...restCopiedText,
        id,
        timelineStart: playhead,
        layer,
        charColors: { ...copied.clip.charColors },
      }
      setTextClips((prev) => [...prev, cloned])
      setSelection({ kind: 'text', id })
      setMultiSelection({ videoIds: [], textIds: [] })
    }
  }, [playhead, textClips, pushHistory])

  const handleDuplicateVideoClip = useCallback(
    (id: string): string | null => {
      const src = videoClips.find((c) => c.id === id)
      if (!src) return null
      const newId = nextId('vclip')
      setVideoClips((prev) => [...prev, { ...src, id: newId }])
      return newId
    },
    [videoClips],
  )

  const handleDuplicateTextClip = useCallback(
    (id: string): string | null => {
      const src = textClips.find((t) => t.id === id)
      if (!src) return null
      const newId = nextId('text')
      setTextClips((prev) => [
        ...prev,
        { ...src, id: newId, charColors: { ...src.charColors } },
      ])
      return newId
    },
    [textClips],
  )

  const handleAddText = useCallback(() => {
    pushHistory('캡션 추가')
    const id = nextId('text')
    const timelineStart = activeVideoClip ? activeVideoClip.timelineStart : playhead
    const duration = activeVideoClip ? activeVideoClip.duration : 3
    const layer = findFreeTextLayer(textClips, timelineStart, duration)
    const bottomY = aspectRatio === '9:16' ? 0.76 : 0.86
    const topY = aspectRatio === '9:16' ? 0.16 : 0.13
    const newText: TextClip = {
      id,
      text: '캡션을 입력하세요',
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: 64,
      fontWeight: 700,
      fontFamily: DEFAULT_FONT_ID,
      strokeColor: '#000000',
      strokeWidth: 6.4,
      backgroundColor: '',
      timelineStart,
      duration,
      layer,
      x: 0.5,
      y: Math.max(topY, bottomY - layer * 0.14),
      align: 'center',
      transition: 'none',
    }
    setTextClips((prev) => [...prev, newText])
    setSelection({ kind: 'text', id })
    setMultiSelection({ videoIds: [], textIds: [] })
  }, [playhead, activeVideoClip, textClips, aspectRatio, pushHistory])

  const handleAddDynamicText = useCallback(() => {
    pushHistory('전체화면 텍스트 추가')
    const id = nextId('text')
    const timelineStart = activeVideoClip ? activeVideoClip.timelineStart : playhead
    const duration = activeVideoClip ? activeVideoClip.duration : 3
    const layer = findFreeTextLayer(textClips, timelineStart, duration)
    const defaultSize = 50
    const newText: TextClip = {
      id,
      text: '전체화면 텍스트',
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: defaultSize,
      fontWeight: 700,
      fontFamily: DEFAULT_FONT_ID,
      strokeColor: '#000000',
      strokeWidth: Number((defaultSize * 0.1).toFixed(1)),
      backgroundColor: '',
      timelineStart,
      duration,
      layer,
      x: 0.5,
      y: 0.5,
      align: 'left',
      isDynamic: true,
      transition: 'shrink',
      transitionDuration: DEFAULT_TRANSITION_DURATION,
      transitionStartPos: 'center',
      transitionEndPos: 'top-left',
      transitionEndBehavior: 'stay',
    }
    setTextClips((prev) => [...prev, newText])
    setSelection({ kind: 'text', id })
    setMultiSelection({ videoIds: [], textIds: [] })
  }, [playhead, activeVideoClip, textClips, aspectRatio, pushHistory])

  const handleAddTimerText = useCallback(() => {
    pushHistory('타이머 초시계 추가')
    const id = nextId('text')
    const timelineStart = activeVideoClip ? activeVideoClip.timelineStart : playhead
    const duration = activeVideoClip ? activeVideoClip.duration : 10
    const layer = findFreeTextLayer(textClips, timelineStart, duration)
    const defaultSize = 64
    const newText: TextClip = {
      id,
      text: '00:00.00',
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: defaultSize,
      fontWeight: 700,
      fontFamily: DEFAULT_FONT_ID,
      strokeColor: '#000000',
      strokeWidth: Number((defaultSize * 0.1).toFixed(1)),
      backgroundColor: '',
      timelineStart,
      duration,
      layer,
      x: 0.5,
      y: aspectRatio === '9:16' ? 0.16 : 0.13,
      align: 'center',
      isTimer: true,
      transition: 'none',
    }
    setTextClips((prev) => [...prev, newText])
    setSelection({ kind: 'text', id })
    setMultiSelection({ videoIds: [], textIds: [] })
  }, [playhead, activeVideoClip, textClips, aspectRatio, pushHistory])

  const handleAddCounterText = useCallback(() => {
    pushHistory('카운터 추가')
    const id = nextId('text')
    const timelineStart = activeVideoClip ? activeVideoClip.timelineStart : playhead
    const duration = activeVideoClip ? activeVideoClip.duration : 5
    const layer = findFreeTextLayer(textClips, timelineStart, duration)
    const defaultSize = 72
    const newText: TextClip = {
      id,
      text: '{n}',
      defaultColor: '#FFFFFF',
      charColors: {},
      fontSize: defaultSize,
      fontWeight: 700,
      fontFamily: DEFAULT_FONT_ID,
      strokeColor: '#000000',
      strokeWidth: Number((defaultSize * 0.1).toFixed(1)),
      backgroundColor: '',
      timelineStart,
      duration,
      layer,
      x: 0.5,
      y: aspectRatio === '9:16' ? 0.16 : 0.13,
      align: 'center',
      isCounter: true,
      counterStart: 1,
      counterEnd: 5,
      counterStepEffect: 'pop',
      transition: 'none',
    }
    setTextClips((prev) => [...prev, newText])
    setSelection({ kind: 'text', id })
    setMultiSelection({ videoIds: [], textIds: [] })
    setCounterMarkStep(0)
  }, [playhead, activeVideoClip, textClips, aspectRatio, pushHistory])

  const handleMarqueeSelect = useCallback(
    (sel: { videoIds: string[]; textIds: string[] }) => {
      setMultiSelection(sel)
      const total = sel.videoIds.length + sel.textIds.length
      if (total === 1) {
        if (sel.videoIds.length === 1) {
          setSelection({ kind: 'video', id: sel.videoIds[0] })
        } else {
          setSelection({ kind: 'text', id: sel.textIds[0] })
        }
      } else {
        setSelection(null)
      }
    },
    [],
  )

  const handleToggleMultiSelect = useCallback(
    (target: { kind: 'video' | 'text'; id: string }) => {
      setMultiSelection((prev) => {
        const videoSet = new Set(prev.videoIds)
        const textSet = new Set(prev.textIds)
        if (videoSet.size + textSet.size === 0 && selection) {
          if (selection.kind === 'video') videoSet.add(selection.id)
          if (selection.kind === 'text') textSet.add(selection.id)
        }
        if (target.kind === 'video') {
          if (videoSet.has(target.id)) videoSet.delete(target.id)
          else videoSet.add(target.id)
        } else {
          if (textSet.has(target.id)) textSet.delete(target.id)
          else textSet.add(target.id)
        }
        const next = {
          videoIds: Array.from(videoSet),
          textIds: Array.from(textSet),
        }
        const total = next.videoIds.length + next.textIds.length
        if (total === 1) {
          setSelection(
            next.videoIds.length === 1
              ? { kind: 'video', id: next.videoIds[0] }
              : { kind: 'text', id: next.textIds[0] },
          )
        } else {
          setSelection(null)
        }
        return next
      })
    },
    [selection],
  )

  const handleMoveMultiClips = useCallback(
    (stepDelta: number) => {
      if (Math.abs(stepDelta) < 1e-6) return
      const vSet = new Set(multiSelection.videoIds)
      const tSet = new Set(multiSelection.textIds)
      if (vSet.size > 0 && !videoTrackLocked) {
        setVideoClips((prev) =>
          prev.map((c) =>
            vSet.has(c.id)
              ? { ...c, timelineStart: Math.max(0, c.timelineStart + stepDelta) }
              : c,
          ),
        )
      }
      if (tSet.size > 0) {
        setTextClips((prev) =>
          prev.map((t) =>
            tSet.has(t.id) &&
            t.defaultRole === undefined &&
            !lockedCaptionLayers.includes(t.layer ?? 0)
              ? { ...t, timelineStart: Math.max(0, t.timelineStart + stepDelta) }
              : t,
          ),
        )
      }
    },
    [multiSelection, videoTrackLocked, lockedCaptionLayers],
  )

  const handleDeleteSelected = useCallback(() => {
    const multiTotal =
      multiSelection.videoIds.length + multiSelection.textIds.length
    if (multiTotal > 0) {
      pushHistory('다중 선택 삭제')
      const vSet = new Set(multiSelection.videoIds)
      const tSet = new Set(multiSelection.textIds)
      if (vSet.size > 0 && !videoTrackLocked) {
        setVideoClips((prev) => prev.filter((c) => !vSet.has(c.id)))
      }
      if (tSet.size > 0) {
        setTextClips((prev) =>
          prev.filter(
            (t) => !tSet.has(t.id) || lockedCaptionLayers.includes(t.layer ?? 0),
          ),
        )
      }
      setMultiSelection({ videoIds: [], textIds: [] })
      setSelection(null)
      return
    }
    if (!selection) return
    if (selection.kind === 'video' && videoTrackLocked) return
    if (selection.kind === 'music' && musicTrackLocked) return
    if (selection.kind === 'text') {
      const target = textClips.find((t) => t.id === selection.id)
      if (target && lockedCaptionLayers.includes(target.layer ?? 0)) return
    }
    pushHistory('클립 삭제')
    if (selection.kind === 'video') {
      setVideoClips((prev) => prev.filter((c) => c.id !== selection.id))
    } else if (selection.kind === 'text') {
      setTextClips((prev) => prev.filter((t) => t.id !== selection.id))
    } else if (selection.kind === 'music') {
      setMusicClip(null)
    }
    setSelection(null)
  }, [
    selection,
    multiSelection,
    textClips,
    videoTrackLocked,
    lockedCaptionLayers,
    musicTrackLocked,
    pushHistory,
  ])

  const updatePendingMaskPoints = useCallback(
    (
      next:
        | { x: number; y: number }[]
        | ((prev: { x: number; y: number }[]) => { x: number; y: number }[]),
    ) => {
      const resolved =
        typeof next === 'function' ? next(pendingMaskPointsRef.current) : next
      pendingMaskPointsRef.current = resolved
      setPendingMaskPoints(resolved)
    },
    [],
  )

  const resetMaskDraft = useCallback(() => {
    pendingMaskPointsRef.current = []
    setPendingMaskPoints([])
    setMaskCursorPos(null)
    setMaskSnapToStart(false)
    maskDrawingActiveRef.current = false
    maskRectStartRef.current = null
  }, [])

  const buildCircleMaskPoints = useCallback(
    (cx: number, cy: number, diameterPx: number, ratio: AspectRatio) => {
      const { width: vw, height: vh } = CANVAS_PRESETS[ratio]
      const r = Math.max(10, diameterPx / 2)
      const rx = r / vw
      const ry = r / vh
      const segments = 36
      const pts: { x: number; y: number }[] = []
      for (let i = 0; i < segments; i++) {
        const theta = (i / segments) * Math.PI * 2
        pts.push({
          x: Math.max(0, Math.min(1, cx + rx * Math.cos(theta))),
          y: Math.max(0, Math.min(1, cy + ry * Math.sin(theta))),
        })
      }
      return pts
    },
    [],
  )

  const cancelMaskDrawing = useCallback(() => {
    resetMaskDraft()
    setMaskDrawMode(null)
  }, [resetMaskDraft])

  const commitMaskPoints = useCallback(
    (points: { x: number; y: number }[]) => {
      const targetClip = activeVideoClip ?? selectedVideoClip
      if (!maskDrawMode || !targetClip || points.length < 3) return
      const refTime =
        pendingRefSourceTime ??
        targetClip.sourceStart +
          Math.max(0, playhead - targetClip.timelineStart)
      const newMask: VideoMaskRegion = {
        id: `mask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        mode: maskDrawMode,
        points,
        refSourceTime: maskDrawMode === 'clean-plate' ? refTime : undefined,
        featherPx:
          maskDrawMode === 'blur'
            ? lastBlurFeatherPx
            : lastCleanPlateFeatherPx,
        blurPx: maskDrawMode === 'blur' ? lastBlurPx : undefined,
      }
      pushHistory(
        maskDrawMode === 'clean-plate'
          ? '배경 교체 마스크 추가'
          : '블러 마스크 추가',
      )
      setVideoClips((prev) =>
        prev.map((c) =>
          c.id === targetClip.id
            ? { ...c, masks: [...(c.masks ?? []), newMask] }
            : c,
        ),
      )
      if (maskDrawMode === 'clean-plate') {
        ensureCleanPlate(targetClip.assetId, refTime, () => {
          drawPreviewRef.current()
        })
      }
      resetMaskDraft()
      setMaskDrawMode(null)
    },
    [
      maskDrawMode,
      activeVideoClip,
      selectedVideoClip,
      pendingRefSourceTime,
      playhead,
      pushHistory,
      ensureCleanPlate,
      resetMaskDraft,
      lastBlurFeatherPx,
      lastCleanPlateFeatherPx,
      lastBlurPx,
    ],
  )

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      setIsPlaying(false)
      videoElRef.current?.pause()
      return
    }
    if (totalDuration <= 0) return
    if (playhead >= totalDuration - 0.02) {
      setPlayhead(0)
      const firstClip = [...videoClips].sort(
        (a, b) => a.timelineStart - b.timelineStart,
      )[0]
      if (firstClip && videoElRef.current) {
        const firstUrl = assets[firstClip.assetId]?.url ?? ''
        if (firstUrl) {
          if (videoElRef.current.getAttribute('data-url') !== firstUrl) {
            videoElRef.current.setAttribute('data-url', firstUrl)
            videoElRef.current.src = firstUrl
            videoElRef.current.load()
          }
          videoElRef.current.currentTime = firstClip.sourceStart
        }
      }
    }
    const v = videoElRef.current
    if (v && v.readyState >= 2) {
      void v.play().catch(() => {})
    }
    setIsPlaying(true)
  }, [isPlaying, totalDuration, playhead, videoClips, assets])

  const openExportDialog = useCallback(
    (targetRatio: AspectRatio) => {
      if (videoClips.length === 0 || exportState.active) return
      setIsPlaying(false)
      const hasActiveBgm = Boolean(
        musicClip && musicClip.enabled && !musicTrackMuted && musicClip.volume > 0,
      )
      setExportState({
        open: true,
        phase: 'setup',
        active: false,
        progress: 0,
        status: '',
        targetRatio,
        error: null,
        alsoWithoutBgm: targetRatio === '9:16' && hasActiveBgm,
      })
    },
    [videoClips.length, exportState.active, musicClip, musicTrackMuted],
  )

  // Keyboard shortcuts (Premiere Pro compatible)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (exportState.open) {
        if (e.key === 'Escape' && !exportState.active) {
          return
        }
        e.preventDefault()
        return
      }
      if (unsavedConfirm) {
        if (e.key === 'Escape' && !unsavedSaving) {
          e.preventDefault()
          setUnsavedConfirm(null)
        } else {
          e.preventDefault()
        }
        return
      }
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('[role="listbox"], [data-slot="select-content"]')))
      ) {
        return
      }
      const mod = e.ctrlKey || e.metaKey

      if (maskDrawMode) {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (pendingMaskPoints.length > 0) {
            resetMaskDraft()
          } else {
            cancelMaskDrawing()
          }
          return
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault()
          if (
            maskDrawTool === 'polygon' &&
            pendingMaskPointsRef.current.length > 0
          ) {
            updatePendingMaskPoints((prev) => prev.slice(0, -1))
            setMaskSnapToStart(false)
          }
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          if (pendingMaskPointsRef.current.length >= 3) {
            commitMaskPoints(pendingMaskPointsRef.current)
          }
          return
        }
        if (maskDrawTool === 'circle' && (e.key === '[' || e.key === ']')) {
          e.preventDefault()
          setMaskCircleDiameterPx((d) =>
            e.key === '[' ? Math.max(20, d - 20) : Math.min(800, d + 20),
          )
          return
        }
      }

      if (!maskDrawMode && focusEditMode && e.key === 'Escape') {
        e.preventDefault()
        setFocusEditMode(false)
        return
      }

      if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
      } else if ((e.key === 'z' || e.key === 'Z') && mod) {
        e.preventDefault()
        if (e.shiftKey) {
          handleRedo()
        } else {
          handleUndo()
        }
      } else if ((e.key === 'y' || e.key === 'Y') && mod) {
        e.preventDefault()
        handleRedo()
      } else if ((e.key === 'c' || e.key === 'C') && mod) {
        e.preventDefault()
        handleCopySelected()
      } else if ((e.key === 'v' || e.key === 'V') && mod) {
        e.preventDefault()
        handlePasteAtPlayhead()
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault()
        if (mod) {
          handleSplit()
        } else {
          setIsPlaying(false)
          videoElRef.current?.pause()
        }
      } else if (e.key === 'l' || e.key === 'L') {
        if (!mod) {
          e.preventDefault()
          if (!isPlaying) togglePlay()
        }
      } else if (e.key === 'f' || e.key === 'F') {
        if (!mod && isPlaying) {
          e.preventDefault()
          setPlaybackRate((r) => (r === 2 ? 1 : 2))
        }
      } else if (e.key === 'q' || e.key === 'Q' || e.key === '[') {
        e.preventDefault()
        handleTrimLeft()
      } else if (e.key === 'w' || e.key === 'W' || e.key === ']') {
        e.preventDefault()
        handleTrimRight()
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault()
        if (mod) {
          void handleSaveProject(false)
        } else {
          handleSplit()
        }
      } else if (e.key === 'e' || e.key === 'E') {
        if (!mod) {
          e.preventDefault()
          handleToggleExtract()
        }
      } else if (e.key === 'Escape' && extractStart !== null) {
        e.preventDefault()
        setExtractStart(null)
      } else if (e.key === 't' || e.key === 'T') {
        if (!mod) {
          e.preventDefault()
          handleAddText()
        }
      } else if ((e.key === 'm' || e.key === 'M') && mod) {
        e.preventDefault()
        openExportDialog(aspectRatio)
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        handleDeleteSelected()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setIsPlaying(false)
        const step = e.shiftKey ? 5 / DEFAULT_FPS : 1 / DEFAULT_FPS
        setPlayhead((p) => Math.max(0, p - step))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setIsPlaying(false)
        const step = e.shiftKey ? 5 / DEFAULT_FPS : 1 / DEFAULT_FPS
        setPlayhead((p) => Math.min(totalDuration, p + step))
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        setIsPlaying(false)
        const points = Array.from(
          new Set([
            0,
            totalDuration,
            ...videoClips.flatMap((c) => [
              c.timelineStart,
              c.timelineStart + c.duration,
            ]),
          ]),
        ).sort((a, b) => a - b)
        if (e.key === 'ArrowUp') {
          const prev = [...points].reverse().find((pt) => pt < playhead - 0.01)
          if (prev !== undefined) setPlayhead(prev)
        } else {
          const next = points.find((pt) => pt > playhead + 0.01)
          if (next !== undefined) setPlayhead(next)
        }
      } else if (e.key === 'Home') {
        e.preventDefault()
        setIsPlaying(false)
        setPlayhead(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        setIsPlaying(false)
        setPlayhead(totalDuration)
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        setPxPerSec((z) => stepTimelineZoom(z, 1))
      } else if (e.key === '-') {
        e.preventDefault()
        setPxPerSec((z) => stepTimelineZoom(z, -1))
      } else if (e.key === '\\') {
        e.preventDefault()
        if (totalDuration > 0) {
          setPxPerSec(clampTimelineZoom(Math.round((700 / totalDuration) * 10) / 10))
        }
      } else if (e.code === 'Backquote') {
        e.preventDefault()
        void toggleFullscreen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    togglePlay,
    handleUndo,
    handleRedo,
    handleCopySelected,
    handlePasteAtPlayhead,
    isPlaying,
    handleTrimLeft,
    handleTrimRight,
    handleSplit,
    handleToggleExtract,
    extractStart,
    handleAddText,
    handleDeleteSelected,
    toggleFullscreen,
    aspectRatio,
    totalDuration,
    videoClips,
    playhead,
    exportState.open,
    exportState.active,
    maskDrawMode,
    maskDrawTool,
    pendingMaskPoints,
    updatePendingMaskPoints,
    resetMaskDraft,
    cancelMaskDrawing,
    commitMaskPoints,
    focusEditMode,
    openExportDialog,
    unsavedConfirm,
    unsavedSaving,
    handleSaveProject,
  ])

  const handleExport = async () => {
    const targetRatio = exportState.targetRatio ?? aspectRatio
    const alsoWithoutBgm = exportState.alsoWithoutBgm
    if (videoClips.length === 0 || exportState.active) {
      return
    }
    setIsPlaying(false)
    const controller = new AbortController()
    exportAbortRef.current = controller

    setExportState((prev) => ({
      ...prev,
      open: true,
      phase: 'exporting',
      active: true,
      progress: 0,
      status: '내보내기 준비 중...',
      targetRatio,
      error: null,
    }))

    // If exporting in a ratio different from current preview, adjust fitMode for export
    const exportClips = videoClips.map((c) => ({
      ...c,
      fitMode:
        targetRatio === aspectRatio
          ? c.fitMode
          : targetRatio === '9:16'
            ? ('cover' as const)
            : ('contain' as const),
    }))

    const saveMp4 = async (fileName: string, blob: Blob): Promise<boolean> => {
      if (workspaceDirHandle) {
        const ok = await saveFileInDirectory(workspaceDirHandle, fileName, blob)
        if (ok) return true
      }
      return await saveBlobWithPicker(
        blob,
        fileName,
        'MP4 비디오 파일',
        'video/mp4',
        ['.mp4'],
        projectFileHandleRef.current,
      )
    }

    try {
      const { primary, withoutBgm } = await exportFhdMp4Dual({
        aspectRatio: targetRatio,
        fps: DEFAULT_FPS,
        videoClips: exportClips,
        textClips,
        musicClip,
        assets,
        videoTrackHidden,
        hiddenCaptionLayers,
        musicTrackMuted,
        alsoWithoutBgm,
        signal: controller.signal,
        onProgress: (progress, status) => {
          if (controller.signal.aborted) return
          setExportState((prev) => ({ ...prev, progress, status }))
        },
      })

      const primaryName = `${projectBaseName}.mp4`
      const savedPrimary = await saveMp4(primaryName, primary)
      const withoutBgmName = `${projectBaseName}_without_bgm.mp4`
      let savedWithoutBgm = false
      if (withoutBgm) {
        savedWithoutBgm = await saveMp4(withoutBgmName, withoutBgm)
      }
      const savedNames = [
        ...(savedPrimary ? [primaryName] : []),
        ...(savedWithoutBgm ? [withoutBgmName] : []),
      ]

      setExportState((prev) => ({
        ...prev,
        open: true,
        phase: 'done',
        active: false,
        progress: savedNames.length > 0 ? 1 : 0,
        status:
          savedNames.length > 0
            ? workspaceDirHandle
              ? `작업 폴더에 저장됨: ${savedNames.join(', ')}`
              : `FHD 내보내기 완료 (${savedNames.join(', ')})`
            : '저장 취소됨',
        targetRatio: null,
        error: null,
      }))
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setExportState((prev) => ({
          ...prev,
          open: true,
          phase: 'done',
          active: false,
          progress: 0,
          status: '내보내기가 취소되었습니다.',
          targetRatio: null,
          error: null,
        }))
        return
      }
      setExportState((prev) => ({
        ...prev,
        open: true,
        phase: 'done',
        active: false,
        error: err instanceof Error ? err.message : String(err),
      }))
    }
  }

  return (
    <div
      className={`dark flex flex-col h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100 ${
        exportState.open ? 'pointer-events-none select-none' : ''
      }`}
    >
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleImportVideos(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          void handleImportMusic(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={projectInputRef}
        type="file"
        accept=".json,.myopencut.json,application/json"
        className="hidden"
        onChange={(e) => {
          void handleImportProjectFile(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handleRelinkFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={onnxInputRef}
        type="file"
        accept=".onnx"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          try {
            await cacheLocalOnnxModel(file)
            if (selectedVideoClip) {
              void handleRunAiMusicRemoval(selectedVideoClip)
            }
          } catch (err) {
            setAiRemovalState((prev) => ({
              ...prev,
              error: err instanceof Error ? err.message : String(err),
            }))
          }
        }}
      />

      {/* Autosave Restore / Missing Media Relink Banner */}
      {(pendingProject || relinkNotice) && (
        <div className="px-4 py-2 bg-sky-950/50 border-b border-sky-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-sky-200">
            {pendingProject ? (
              pendingIsAutosave ? (
                <span>
                  이전 작업 자동 저장본이 있습니다 (비디오{' '}
                  {pendingProject.videoClips.length}개, 자막{' '}
                  {pendingProject.textClips.length}개).{' '}
                  {pendingProject.assets.length > 0
                    ? `원본 파일 ${pendingProject.assets.length}개를 선택해 복원하세요.`
                    : '바로 복원할 수 있습니다.'}
                </span>
              ) : (
                <span>
                  {relinkNotice ??
                    `프로젝트의 원본 미디어 ${pendingProject.assets.length}개를 선택해 연결하세요.`}
                </span>
              )
            ) : (
              <span>{relinkNotice}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {pendingProject && pendingProject.assets.length === 0 && (
              <Button
                type="button"
                size="xs"
                className="bg-sky-600 hover:bg-sky-700 text-white"
                onClick={() =>
                  runWithUnsavedGuard({
                    title: '저장본을 불러올까요?',
                    description:
                      '현재 프로젝트에 저장하지 않은 변경 사항이 있습니다. 저장본을 복원하면 현재 작업 내용이 대체됩니다.',
                    proceedLabel: '복원하기',
                    onProceed: () =>
                      applyRestoredProject(pendingProject, new Map(), true),
                  })
                }
              >
                복원하기
              </Button>
            )}
            {pendingProject && pendingProject.assets.length > 0 && (
              <>
                <Button
                  type="button"
                  size="xs"
                  className="bg-sky-600 hover:bg-sky-700 text-white"
                  onClick={() => void pickRelinkFilesWithHandles()}
                >
                  <Upload className="w-3 h-3 mr-1" />
                  원본 파일 선택하여 복원
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="border-sky-700/70 text-sky-200 hover:bg-sky-900/50"
                  onClick={() => void pickRelinkDirectory()}
                  title="원본 파일들이 있는 폴더를 선택하면 한 번에 자동으로 연결합니다"
                >
                  <FolderOpen className="w-3 h-3 mr-1" />
                  폴더 선택하여 자동 연결
                </Button>
                {pendingRelinkCount > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="border-emerald-700/70 text-emerald-300 hover:bg-emerald-950/50"
                    onClick={() =>
                      runWithUnsavedGuard({
                        title: '연결된 파일만으로 프로젝트를 열까요?',
                        description:
                          '현재 프로젝트에 저장하지 않은 변경 사항이 있습니다. 프로젝트를 열면 현재 작업 내용이 대체됩니다.',
                        proceedLabel: '열기',
                        onProceed: () =>
                          applyRestoredProject(
                            pendingProject,
                            pendingRelinkMapRef.current,
                            true,
                          ),
                      })
                    }
                  >
                    연결된 파일({pendingRelinkCount}개)만으로 열기
                  </Button>
                )}
              </>
            )}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-zinc-300 hover:text-white"
              onClick={() => {
                if (pendingIsAutosave) {
                  void clearAutosaveProject()
                }
                pendingRelinkMapRef.current.clear()
                setPendingRelinkCount(0)
                setPendingProject(null)
                setPendingIsAutosave(false)
                setRelinkNotice(null)
              }}
            >
              무시
            </Button>
          </div>
        </div>
      )}

      {/* Main 3-Column Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: Tabbed Media & Project Panel (collapsible) */}
        {leftCollapsed ? (
          <aside className="w-10 shrink-0 border-r border-zinc-800 bg-zinc-900/50 flex flex-col items-center justify-between py-2.5">
            <div className="flex flex-col items-center gap-3">
              <button
                type="button"
                onClick={() => setLeftCollapsed(false)}
                className="h-7 w-7 flex items-center justify-center rounded hover:bg-zinc-800 text-sky-400"
                title="KrembleCut — 왼쪽 패널 펼치기"
              >
                <Film className="w-4 h-4" />
              </button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => setLeftCollapsed(false)}
                className="h-7 w-7 text-zinc-400 hover:text-zinc-100"
                title="왼쪽 패널 펼치기"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </Button>
              <button
                type="button"
                onClick={() => {
                  setLeftPanelTab('media')
                  setLeftCollapsed(false)
                }}
                className={`py-1 px-1 rounded text-[11px] tracking-wider [writing-mode:vertical-rl] transition-colors ${
                  leftPanelTab === 'media'
                    ? 'text-sky-300 font-medium bg-sky-500/10'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
                title="미디어 탭 열기"
              >
                미디어
              </button>
              <button
                type="button"
                onClick={() => {
                  setLeftPanelTab('project')
                  setLeftCollapsed(false)
                }}
                className={`py-1 px-1 rounded text-[11px] tracking-wider [writing-mode:vertical-rl] transition-colors ${
                  leftPanelTab === 'project'
                    ? 'text-sky-300 font-medium bg-sky-500/10'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
                title="프로젝트 탭 열기"
              >
                프로젝트
              </button>
            </div>
            <div className="flex flex-col items-center gap-1.5 pt-2 border-t border-zinc-800/80">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => void handleSaveProject(false)}
                className="relative h-7 w-7 text-zinc-300 hover:text-white"
                title={
                  hasUnsavedChanges
                    ? '저장 (미저장 변경 사항 있음 · Ctrl+S)'
                    : '저장 (Ctrl+S)'
                }
              >
                <Save className="w-3.5 h-3.5" />
                {hasUnsavedChanges && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400" />
                )}
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => setShowSafeZone((s) => !s)}
                className={`h-7 w-7 ${
                  showSafeZone
                    ? 'text-sky-400 bg-sky-500/15 hover:bg-sky-500/25'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
                title="세이프존"
              >
                <Shield className="w-3.5 h-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => setShowCenterGuide((s) => !s)}
                className={`h-7 w-7 ${
                  showCenterGuide
                    ? 'text-amber-400 bg-amber-500/15 hover:bg-amber-500/25'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
                title="중앙선"
              >
                <Crosshair className="w-3.5 h-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={videoClips.length === 0 || exportState.active}
                onClick={() => openExportDialog(aspectRatio)}
                className="h-7 w-7 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-950/40 disabled:opacity-40"
                title={`현재 비율(${aspectRatio}) FHD 내보내기`}
              >
                <Download className="w-3.5 h-3.5" />
              </Button>
            </div>
          </aside>
        ) : (
          <aside className="w-64 shrink-0 border-r border-zinc-800 bg-zinc-900/40 flex flex-col overflow-hidden">
            {/* Brand Header */}
            <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 bg-zinc-900/80 shrink-0">
              <div className="flex items-center gap-2 font-semibold text-sm min-w-0">
                <Film className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="truncate">KrembleCut</span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setGuideOpen(true)}
                  className="h-6 w-6 text-zinc-400 hover:text-sky-300"
                  title="화면 구성 요소별 비주얼 가이드 보기"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setLeftCollapsed(true)}
                  className="h-6 w-6 text-zinc-400 hover:text-zinc-100"
                  title="왼쪽 패널 접기"
                >
                  <PanelLeftClose className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            {/* 2-Tab Bar */}
            <div className="grid grid-cols-2 gap-1 p-1.5 border-b border-zinc-800/80 bg-zinc-950/60 shrink-0">
              {(
                [
                  { key: 'media', label: '미디어' },
                  { key: 'project', label: '프로젝트' },
                ] as const
              ).map((tab) => {
                const active = leftPanelTab === tab.key
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setLeftPanelTab(tab.key)}
                    className={`h-7 rounded text-xs font-medium transition-colors ${
                      active
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70'
                    }`}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>

            {leftPanelTab === 'media' ? (
              <div
                data-guide="media-panel"
                className="flex-1 flex flex-col min-h-0 overflow-hidden"
              >
                <div className="p-3 border-b border-zinc-800 space-y-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    className="w-full bg-sky-500 hover:bg-sky-600 text-white text-xs"
                    onClick={() => void pickVideosWithHandles()}
                  >
                    <Upload className="w-3.5 h-3.5 mr-1.5" />
                    영상 추가 (2.7K / 4K)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full border-emerald-700/60 text-emerald-300 hover:bg-emerald-950/40 text-xs"
                    onClick={() => void pickMusicWithHandle()}
                  >
                    <Music className="w-3.5 h-3.5 mr-1.5" />
                    배경 음악 추가
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    불러온 미디어
                  </p>
                  {Object.values(assets).length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4 text-center">
                      위 버튼으로 영상이나
                      <br />
                      음악 파일을 추가하세요.
                    </p>
                  ) : (
                    Object.values(assets).map((asset) => (
                      <div
                        key={asset.id}
                        className="rounded-md border border-zinc-800 bg-zinc-900/80 p-2 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className="font-medium text-zinc-200 min-w-0 truncate"
                            title={asset.name}
                          >
                            {truncateMiddle(asset.name)}
                          </span>
                          <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-sky-300">
                            {asset.resolutionTag}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-zinc-500">
                          <span>{asset.duration.toFixed(1)}초</span>
                          {asset.kind === 'video' && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="h-5 px-1.5 text-[11px] text-sky-400 hover:text-sky-300"
                              onClick={() =>
                                appendVideoAssetToTimeline(asset, aspectRatio)
                              }
                            >
                              <Plus className="w-3 h-3 mr-0.5" />
                              트랙에 추가
                            </Button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {/* Project Save / Load */}
                <div data-guide="header-save" className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      프로젝트 파일
                    </p>
                    {hasUnsavedChanges && (
                      <span className="rounded bg-amber-500/15 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                        미저장
                      </span>
                    )}
                  </div>
                  {projectFileName && (
                    <div
                      className="rounded bg-zinc-800/90 border border-zinc-700/70 px-2.5 py-1.5 text-xs font-mono text-zinc-200 truncate"
                      title={projectFileName}
                    >
                      {projectFileName}
                    </div>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full h-8 text-xs border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                    onClick={() => void handleSaveProject(false)}
                    title="저장 (최초 1회 위치 지정 후 같은 파일에 바로 덮어쓰기)"
                  >
                    <Save className="w-3.5 h-3.5 mr-1.5" />
                    저장
                  </Button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="h-7 text-[11px] border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                      onClick={() => void handleSaveProject(true)}
                      title="새 위치/파일 이름으로 저장"
                    >
                      다른 이름으로
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="h-7 text-[11px] border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                      onClick={() => void handleOpenProjectWithPicker()}
                      title="프로젝트 파일 불러오기"
                    >
                      <FolderOpen className="w-3 h-3 mr-1" />
                      불러오기
                    </Button>
                  </div>
                </div>

                {/* Aspect Ratio */}
                <div
                  data-guide="aspect-ratio"
                  className="space-y-2 pt-3 border-t border-zinc-800/80"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    화면 비율
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-zinc-950 p-1 border border-zinc-800">
                    <Button
                      type="button"
                      size="sm"
                      variant={aspectRatio === '16:9' ? 'default' : 'ghost'}
                      className={`h-7 text-xs ${
                        aspectRatio === '16:9'
                          ? 'bg-sky-500 hover:bg-sky-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                      onClick={() => handleSwitchAspectRatio('16:9')}
                    >
                      <RectangleHorizontal className="w-3.5 h-3.5 mr-1" />
                      16:9
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={aspectRatio === '9:16' ? 'default' : 'ghost'}
                      className={`h-7 text-xs ${
                        aspectRatio === '9:16'
                          ? 'bg-sky-500 hover:bg-sky-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                      onClick={() => handleSwitchAspectRatio('9:16')}
                    >
                      <RectangleVertical className="w-3.5 h-3.5 mr-1" />
                      9:16
                    </Button>
                  </div>
                </div>

                {/* Preview Guides */}
                <div className="space-y-2 pt-3 border-t border-zinc-800/80">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    미리보기 가이드
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={showSafeZone ? 'default' : 'outline'}
                      className={`h-8 text-xs ${
                        showSafeZone
                          ? 'bg-sky-600 hover:bg-sky-700 text-white'
                          : 'border-zinc-700 text-zinc-300'
                      }`}
                      onClick={() => setShowSafeZone((s) => !s)}
                    >
                      <Shield className="w-3.5 h-3.5 mr-1" />
                      세이프존
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={showCenterGuide ? 'default' : 'outline'}
                      className={`h-8 text-xs ${
                        showCenterGuide
                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                          : 'border-zinc-700 text-zinc-300'
                      }`}
                      onClick={() => setShowCenterGuide((s) => !s)}
                      title="가로·세로 중앙 가이드선 켜기/끄기"
                    >
                      <Crosshair className="w-3.5 h-3.5 mr-1" />
                      중앙선
                    </Button>
                  </div>
                </div>

                {/* Export & Thumbnail */}
                <div
                  data-guide="export-actions"
                  className="space-y-2 pt-3 border-t border-zinc-800/80"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    내보내기
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!activeVideoClip}
                    className="w-full h-8 text-xs border-amber-500/50 text-amber-300 hover:bg-amber-950/40"
                    onClick={() => {
                      setIsPlaying(false)
                      setThumbnailOpen(true)
                    }}
                  >
                    <ImageIcon className="w-3.5 h-3.5 mr-1.5" />
                    현재 프레임 썸네일
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={videoClips.length === 0 || exportState.active}
                    className="w-full h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                    onClick={() => openExportDialog(aspectRatio)}
                    title={`현재 비율(${aspectRatio}) FHD MP4로 내보내기`}
                  >
                    <Download className="w-3.5 h-3.5 mr-1.5" />
                    FHD 내보내기
                  </Button>
                </div>

                {/* Help / Guide */}
                <div className="pt-3 border-t border-zinc-800/80">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full h-8 text-xs border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800"
                    onClick={() => setGuideOpen(true)}
                  >
                    <HelpCircle className="w-3.5 h-3.5 mr-1.5 text-sky-400" />
                    화면 가이드 보기
                  </Button>
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Center: Canvas Preview + Vertical Right Transport */}
        <main
          data-guide="preview-stage"
          className="flex-1 flex flex-row min-w-0 bg-zinc-950"
        >
          <div
            ref={previewStageRef}
            className="relative flex-1 flex items-center justify-center p-2 min-w-0 min-h-0 overflow-hidden bg-zinc-950 [container-type:size]"
          >
            {isFullscreen && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void toggleFullscreen()}
                className="absolute top-4 right-4 z-30 border-zinc-700 bg-zinc-900/80 text-zinc-100 hover:bg-zinc-800"
              >
                <Minimize2 className="w-4 h-4 mr-1.5" />
                전체화면 닫기 (ESC)
              </Button>
            )}
            <div
              onDragStart={(e) => {
                if (maskDrawMode) e.preventDefault()
              }}
              onContextMenu={(e) => {
                if (!maskDrawMode) return
                e.preventDefault()
                if (
                  maskDrawTool === 'polygon' &&
                  pendingMaskPointsRef.current.length > 0
                ) {
                  updatePendingMaskPoints((prev) => prev.slice(0, -1))
                  setMaskSnapToStart(false)
                }
              }}
              onDoubleClick={(e) => {
                if (maskDrawMode && maskDrawTool === 'polygon') {
                  e.preventDefault()
                  e.stopPropagation()
                  if (pendingMaskPointsRef.current.length >= 3) {
                    commitMaskPoints(pendingMaskPointsRef.current)
                  }
                }
              }}
              onPointerDown={(e) => {
                const targetMaskClip = activeVideoClip ?? selectedVideoClip
                if (maskDrawMode) {
                  if (!targetMaskClip || e.button !== 0) return
                  e.preventDefault()
                  const rect = e.currentTarget.getBoundingClientRect()
                  const x = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
                  )
                  const y = Math.max(
                    0,
                    Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)),
                  )
                  if (maskDrawTool === 'circle') {
                    commitMaskPoints(
                      buildCircleMaskPoints(
                        x,
                        y,
                        maskCircleDiameterPx,
                        aspectRatio,
                      ),
                    )
                    return
                  }
                  if (maskDrawTool === 'polygon') {
                    const currentPts = pendingMaskPointsRef.current
                    const firstPt = currentPts[0]
                    if (
                      currentPts.length >= 3 &&
                      firstPt &&
                      Math.hypot(
                        (x - firstPt.x) * rect.width,
                        (y - firstPt.y) * rect.height,
                      ) <= 14
                    ) {
                      commitMaskPoints(currentPts)
                      return
                    }
                    const lastPt = currentPts[currentPts.length - 1]
                    if (
                      lastPt &&
                      Math.hypot(
                        (x - lastPt.x) * rect.width,
                        (y - lastPt.y) * rect.height,
                      ) < 3
                    ) {
                      return
                    }
                    updatePendingMaskPoints([...currentPts, { x, y }])
                    setMaskCursorPos({ x, y })
                    setMaskSnapToStart(false)
                    return
                  }
                  if (maskDrawTool === 'rect') {
                    maskRectStartRef.current = { x, y }
                    maskDrawingActiveRef.current = true
                    updatePendingMaskPoints([
                      { x, y },
                      { x, y },
                      { x, y },
                      { x, y },
                    ])
                    setMaskCursorPos({ x, y })
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId)
                    } catch {
                      // Ignore capture failures on non-mouse/synthetic pointers
                    }
                    return
                  }
                  // Lasso freehand drag start
                  maskDrawingActiveRef.current = true
                  updatePendingMaskPoints([{ x, y }])
                  setMaskCursorPos({ x, y })
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId)
                  } catch {
                    // Ignore capture failures on non-mouse/synthetic pointers
                  }
                  return
                }
                if (
                  focusEditMode &&
                  activeVideoClip?.outOfFocus?.enabled &&
                  e.button === 0
                ) {
                  e.preventDefault()
                  const rect = e.currentTarget.getBoundingClientRect()
                  const x = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
                  )
                  const y = Math.max(
                    0,
                    Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)),
                  )
                  pushHistory('아웃포커싱 초점 이동')
                  focusDraggingRef.current = true
                  setVideoClips((prev) =>
                    prev.map((c) =>
                      c.id === activeVideoClip.id
                        ? {
                            ...c,
                            outOfFocus: {
                              ...DEFAULT_OUT_OF_FOCUS,
                              ...(c.outOfFocus ?? {}),
                              centerX: x,
                              centerY: y,
                            },
                          }
                        : c,
                    ),
                  )
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId)
                  } catch {
                    // Ignore capture failures
                  }
                  return
                }
                if (!activeVideoClip) return
                setSelection({ kind: 'video', id: activeVideoClip.id })
                previewDragRef.current = {
                  clipId: activeVideoClip.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origOffsetX: activeVideoClip.offsetX,
                  origOffsetY: activeVideoClip.offsetY,
                  hasMoved: false,
                }
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  // Ignore capture failures
                }
              }}
              onPointerMove={(e) => {
                if (maskDrawMode) {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const x = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
                  )
                  const y = Math.max(
                    0,
                    Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)),
                  )
                  setMaskCursorPos({ x, y })
                  if (maskDrawTool === 'circle') {
                    return
                  }
                  if (maskDrawTool === 'polygon') {
                    const currentPts = pendingMaskPointsRef.current
                    const firstPt = currentPts[0]
                    setMaskSnapToStart(
                      Boolean(
                        currentPts.length >= 3 &&
                          firstPt &&
                          Math.hypot(
                            (x - firstPt.x) * rect.width,
                            (y - firstPt.y) * rect.height,
                          ) <= 14,
                      ),
                    )
                    return
                  }
                  if (!maskDrawingActiveRef.current) return
                  if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) return
                  if (maskDrawTool === 'rect' && maskRectStartRef.current) {
                    const s = maskRectStartRef.current
                    let ex = x
                    let ey = y
                    if (e.shiftKey) {
                      const dxPx = (x - s.x) * rect.width
                      const dyPx = (y - s.y) * rect.height
                      const side = Math.max(Math.abs(dxPx), Math.abs(dyPx))
                      ex = Math.max(
                        0,
                        Math.min(
                          1,
                          s.x + ((dxPx >= 0 ? 1 : -1) * side) / Math.max(1, rect.width),
                        ),
                      )
                      ey = Math.max(
                        0,
                        Math.min(
                          1,
                          s.y + ((dyPx >= 0 ? 1 : -1) * side) / Math.max(1, rect.height),
                        ),
                      )
                    }
                    const x1 = Math.min(s.x, ex)
                    const x2 = Math.max(s.x, ex)
                    const y1 = Math.min(s.y, ey)
                    const y2 = Math.max(s.y, ey)
                    updatePendingMaskPoints([
                      { x: x1, y: y1 },
                      { x: x2, y: y1 },
                      { x: x2, y: y2 },
                      { x: x1, y: y2 },
                    ])
                    return
                  }
                  updatePendingMaskPoints((prev) => {
                    const last = prev[prev.length - 1]
                    if (
                      last &&
                      Math.hypot(
                        (x - last.x) * rect.width,
                        (y - last.y) * rect.height,
                      ) < 3
                    ) {
                      return prev
                    }
                    return [...prev, { x, y }]
                  })
                  return
                }
                if (
                  focusDraggingRef.current &&
                  activeVideoClip?.outOfFocus?.enabled
                ) {
                  if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
                    focusDraggingRef.current = false
                    return
                  }
                  const rect = e.currentTarget.getBoundingClientRect()
                  const x = Math.max(
                    0,
                    Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)),
                  )
                  const y = Math.max(
                    0,
                    Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)),
                  )
                  setVideoClips((prev) =>
                    prev.map((c) =>
                      c.id === activeVideoClip.id
                        ? {
                            ...c,
                            outOfFocus: {
                              ...DEFAULT_OUT_OF_FOCUS,
                              ...(c.outOfFocus ?? {}),
                              centerX: x,
                              centerY: y,
                            },
                          }
                        : c,
                    ),
                  )
                  return
                }
                const drag = previewDragRef.current
                if (!drag || e.buttons !== 1) return
                const dx = e.clientX - drag.startX
                const dy = e.clientY - drag.startY
                if (!drag.hasMoved) {
                  if (Math.hypot(dx, dy) < 3) return
                  drag.hasMoved = true
                  pushHistory('미리보기 위치 이동')
                }
                const rect = e.currentTarget.getBoundingClientRect()
                const nextX = Math.max(
                  -1,
                  Math.min(1, drag.origOffsetX + (dx / Math.max(1, rect.width)) * 2),
                )
                const nextY = Math.max(
                  -1,
                  Math.min(1, drag.origOffsetY + (dy / Math.max(1, rect.height)) * 2),
                )
                setVideoClips((prev) =>
                  prev.map((c) =>
                    c.id === drag.clipId
                      ? { ...c, offsetX: nextX, offsetY: nextY }
                      : c,
                  ),
                )
              }}
              onPointerLeave={() => {
                if (maskDrawMode && !maskDrawingActiveRef.current) {
                  setMaskCursorPos(null)
                  setMaskSnapToStart(false)
                }
              }}
              onPointerUp={(e) => {
                if (maskDrawMode) {
                  if (
                    maskDrawTool === 'polygon' ||
                    maskDrawTool === 'circle'
                  ) {
                    return
                  }
                  if (!maskDrawingActiveRef.current) return
                  maskDrawingActiveRef.current = false
                  const latestPts = pendingMaskPointsRef.current
                  if (maskDrawTool === 'rect') {
                    const rect = e.currentTarget.getBoundingClientRect()
                    if (latestPts.length === 4) {
                      const xs = latestPts.map((p) => p.x)
                      const ys = latestPts.map((p) => p.y)
                      const wPx = (Math.max(...xs) - Math.min(...xs)) * rect.width
                      const hPx = (Math.max(...ys) - Math.min(...ys)) * rect.height
                      if (wPx >= 6 && hPx >= 6) {
                        commitMaskPoints(latestPts)
                        return
                      }
                    }
                    resetMaskDraft()
                    return
                  }
                  if (latestPts.length >= 3) {
                    commitMaskPoints(latestPts)
                  } else {
                    resetMaskDraft()
                  }
                  return
                }
                focusDraggingRef.current = false
                previewDragRef.current = null
              }}
              onPointerCancel={() => {
                resetMaskDraft()
                focusDraggingRef.current = false
                previewDragRef.current = null
              }}
              className={`relative flex items-center justify-center rounded-md border border-zinc-800 shadow-2xl bg-black overflow-hidden select-none touch-none ${
                maskDrawMode ||
                (focusEditMode && activeVideoClip?.outOfFocus?.enabled)
                  ? 'cursor-crosshair'
                  : activeVideoClip
                    ? 'cursor-move'
                    : ''
              }`}
              style={{
                width:
                  aspectRatio === '16:9'
                    ? 'min(100cqw, calc(100cqh * 16 / 9))'
                    : 'min(100cqw, calc(100cqh * 9 / 16))',
                height:
                  aspectRatio === '16:9'
                    ? 'min(100cqh, calc(100cqw * 9 / 16))'
                    : 'min(100cqh, calc(100cqw * 16 / 9))',
              }}
            >
              {/* Hardware-accelerated native <video> preview (avoids 4K per-frame canvas copy) */}
              <video
                ref={videoElRef}
                playsInline
                preload="auto"
                onLoadedData={drawPreview}
                onSeeked={drawPreview}
                className={`w-full h-full pointer-events-none transition-opacity ${
                  activeVideoClip && !videoTrackHidden
                    ? (activeVideoClip.rotation ?? 0) !== 0 ||
                      activeVideoClip.flipHorizontal ||
                      activeVideoTransition !== null
                      ? 'opacity-[0.001]'
                      : 'opacity-100'
                    : 'opacity-0'
                } ${
                  activeVideoClip?.fitMode === 'cover'
                    ? 'object-cover'
                    : 'object-contain'
                }`}
                style={
                  activeVideoClip
                    ? {
                        objectPosition: `${50 - activeVideoClip.offsetX * 50}% ${50 - activeVideoClip.offsetY * 50}%`,
                        transform:
                          activeVideoClip.fitMode === 'cover'
                            ? `scale(${activeVideoClip.scale})`
                            : `translate(${activeVideoClip.offsetX * 25}%, ${activeVideoClip.offsetY * 25}%) scale(${activeVideoClip.scale})`,
                      }
                    : undefined
                }
              />
              <canvas
                ref={previewCanvasRef}
                className="pointer-events-none absolute inset-0 z-10 w-full h-full"
              />
              {(pendingMaskPoints.length > 0 || maskDrawMode) &&
                (() => {
                  const vw = CANVAS_PRESETS[aspectRatio].width
                  const vh = CANVAS_PRESETS[aspectRatio].height
                  const accent =
                    maskDrawMode === 'clean-plate' ? '#34d399' : '#38bdf8'
                  const fillRgba =
                    maskDrawMode === 'clean-plate'
                      ? 'rgba(16, 185, 129, 0.24)'
                      : 'rgba(56, 189, 248, 0.24)'
                  const lastPt =
                    pendingMaskPoints[pendingMaskPoints.length - 1] ?? null
                  const rubberTarget = maskSnapToStart
                    ? pendingMaskPoints[0]
                    : maskCursorPos
                  const polyPreviewPts =
                    maskDrawTool === 'polygon' &&
                    rubberTarget &&
                    !maskSnapToStart &&
                    pendingMaskPoints.length >= 2
                      ? [...pendingMaskPoints, rubberTarget]
                      : pendingMaskPoints

                  return (
                    <>
                      <svg
                        viewBox={`0 0 ${vw} ${vh}`}
                        className="pointer-events-none absolute inset-0 z-20 w-full h-full"
                      >
                        {activeVideoClip?.masks?.map((mask) => {
                          const mColor =
                            mask.mode === 'clean-plate' ? '#34d399' : '#38bdf8'
                          const mFill =
                            mask.mode === 'clean-plate'
                              ? 'rgba(16, 185, 129, 0.14)'
                              : 'rgba(56, 189, 248, 0.14)'
                          const ptsStr = mask.points
                            .map((p) => `${p.x * vw},${p.y * vh}`)
                            .join(' ')
                          return (
                            <g key={mask.id}>
                              <polygon
                                points={ptsStr}
                                fill={mFill}
                                stroke="rgba(0, 0, 0, 0.75)"
                                strokeWidth={5}
                                strokeDasharray="12 8"
                              />
                              <polygon
                                points={ptsStr}
                                fill="none"
                                stroke={mColor}
                                strokeWidth={2.5}
                                strokeDasharray="12 8"
                              />
                            </g>
                          )
                        })}

                        {polyPreviewPts.length >= 3 && (
                          <polygon
                            points={polyPreviewPts
                              .map((p) => `${p.x * vw},${p.y * vh}`)
                              .join(' ')}
                            fill={fillRgba}
                            stroke="none"
                          />
                        )}

                        {maskDrawTool === 'rect' &&
                          pendingMaskPoints.length === 4 && (
                            <g>
                              <polygon
                                points={pendingMaskPoints
                                  .map((p) => `${p.x * vw},${p.y * vh}`)
                                  .join(' ')}
                                fill={fillRgba}
                                stroke="rgba(0, 0, 0, 0.85)"
                                strokeWidth={6}
                              />
                              <polygon
                                points={pendingMaskPoints
                                  .map((p) => `${p.x * vw},${p.y * vh}`)
                                  .join(' ')}
                                fill="none"
                                stroke={accent}
                                strokeWidth={3}
                              />
                            </g>
                          )}

                        {maskDrawTool !== 'rect' &&
                          pendingMaskPoints.length >= 2 && (
                            <g>
                              <polyline
                                points={pendingMaskPoints
                                  .map((p) => `${p.x * vw},${p.y * vh}`)
                                  .join(' ')}
                                fill="none"
                                stroke="rgba(0, 0, 0, 0.85)"
                                strokeWidth={6}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                              <polyline
                                points={pendingMaskPoints
                                  .map((p) => `${p.x * vw},${p.y * vh}`)
                                  .join(' ')}
                                fill="none"
                                stroke={accent}
                                strokeWidth={3}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </g>
                          )}

                        {maskDrawTool === 'lasso' &&
                          pendingMaskPoints.length >= 2 &&
                          lastPt && (
                            <line
                              x1={lastPt.x * vw}
                              y1={lastPt.y * vh}
                              x2={pendingMaskPoints[0].x * vw}
                              y2={pendingMaskPoints[0].y * vh}
                              stroke={accent}
                              strokeWidth={2.5}
                              strokeDasharray="10 8"
                              opacity={0.75}
                            />
                          )}

                        {maskDrawTool === 'polygon' &&
                          lastPt &&
                          rubberTarget && (
                            <g>
                              <line
                                x1={lastPt.x * vw}
                                y1={lastPt.y * vh}
                                x2={rubberTarget.x * vw}
                                y2={rubberTarget.y * vh}
                                stroke="rgba(0, 0, 0, 0.8)"
                                strokeWidth={5}
                                strokeDasharray="12 8"
                              />
                              <line
                                x1={lastPt.x * vw}
                                y1={lastPt.y * vh}
                                x2={rubberTarget.x * vw}
                                y2={rubberTarget.y * vh}
                                stroke={maskSnapToStart ? '#fde047' : accent}
                                strokeWidth={2.5}
                                strokeDasharray="12 8"
                              />
                            </g>
                          )}

                        {maskDrawTool === 'polygon' &&
                          pendingMaskPoints.map((pt, idx) => {
                            const isStart = idx === 0
                            const canClose =
                              isStart && pendingMaskPoints.length >= 3
                            return (
                              <g key={`v-${idx}`}>
                                {canClose && (
                                  <circle
                                    cx={pt.x * vw}
                                    cy={pt.y * vh}
                                    r={maskSnapToStart ? 18 : 13}
                                    fill={
                                      maskSnapToStart
                                        ? 'rgba(250, 204, 21, 0.25)'
                                        : 'none'
                                    }
                                    stroke={maskSnapToStart ? '#fde047' : accent}
                                    strokeWidth={3}
                                  />
                                )}
                                <circle
                                  cx={pt.x * vw}
                                  cy={pt.y * vh}
                                  r={isStart ? 8 : 6}
                                  fill={
                                    isStart && maskSnapToStart
                                      ? '#fde047'
                                      : '#ffffff'
                                  }
                                  stroke="rgba(0, 0, 0, 0.9)"
                                  strokeWidth={2.5}
                                />
                              </g>
                            )
                          })}

                        {maskDrawTool === 'lasso' &&
                          pendingMaskPoints.length >= 1 && (
                            <g>
                              <circle
                                cx={pendingMaskPoints[0].x * vw}
                                cy={pendingMaskPoints[0].y * vh}
                                r={7}
                                fill="#ffffff"
                                stroke="rgba(0, 0, 0, 0.9)"
                                strokeWidth={2.5}
                              />
                              {lastPt && pendingMaskPoints.length >= 2 && (
                                <circle
                                  cx={lastPt.x * vw}
                                  cy={lastPt.y * vh}
                                  r={5}
                                  fill={accent}
                                  stroke="rgba(0, 0, 0, 0.9)"
                                  strokeWidth={2}
                                />
                              )}
                            </g>
                          )}
                        {maskDrawTool === 'circle' && maskCursorPos && (
                          <g>
                            <circle
                              cx={maskCursorPos.x * vw}
                              cy={maskCursorPos.y * vh}
                              r={Math.max(10, maskCircleDiameterPx / 2)}
                              fill={fillRgba}
                              stroke="rgba(0, 0, 0, 0.85)"
                              strokeWidth={5}
                            />
                            <circle
                              cx={maskCursorPos.x * vw}
                              cy={maskCursorPos.y * vh}
                              r={Math.max(10, maskCircleDiameterPx / 2)}
                              fill="none"
                              stroke={accent}
                              strokeWidth={2.5}
                              strokeDasharray="10 6"
                            />
                            <circle
                              cx={maskCursorPos.x * vw}
                              cy={maskCursorPos.y * vh}
                              r={4}
                              fill={accent}
                              stroke="rgba(0, 0, 0, 0.9)"
                              strokeWidth={1.5}
                            />
                          </g>
                        )}
                      </svg>

                      {maskDrawMode && (
                        <div
                          onPointerDown={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full bg-zinc-950/90 border border-zinc-700/80 px-2.5 py-1 text-[11px] text-zinc-200 whitespace-nowrap shadow-lg"
                        >
                          <div className="flex items-center gap-1 pr-1.5 border-r border-zinc-700/80">
                            {(
                              [
                                { key: 'polygon', label: '다각형' },
                                { key: 'lasso', label: '자유 올가미' },
                                { key: 'rect', label: '사각형' },
                                { key: 'circle', label: '원' },
                              ] as const
                            ).map((tool) => (
                              <button
                                key={`stage-tool-${tool.key}`}
                                type="button"
                                onClick={() => {
                                  resetMaskDraft()
                                  setMaskDrawTool(tool.key)
                                }}
                                className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors ${
                                  maskDrawTool === tool.key
                                    ? 'bg-amber-600 text-white'
                                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                                }`}
                              >
                                {tool.label}
                              </button>
                            ))}
                          </div>
                          {maskDrawTool === 'circle' && (
                            <div className="flex items-center gap-1 pr-1.5 border-r border-zinc-700/80">
                              <button
                                type="button"
                                onClick={() =>
                                  setMaskCircleDiameterPx((d) =>
                                    Math.max(20, d - 20),
                                  )
                                }
                                className="w-4 h-4 flex items-center justify-center rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] leading-none"
                                title="원 지름 줄이기 ([)"
                              >
                                -
                              </button>
                              <span className="min-w-[40px] text-center tabular-nums text-[10px] text-amber-300 font-medium">
                                {maskCircleDiameterPx}px
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setMaskCircleDiameterPx((d) =>
                                    Math.min(800, d + 20),
                                  )
                                }
                                className="w-4 h-4 flex items-center justify-center rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] leading-none"
                                title="원 지름 키우기 (])"
                              >
                                +
                              </button>
                            </div>
                          )}
                          <span>
                            {maskDrawTool === 'polygon'
                              ? pendingMaskPoints.length === 0
                                ? '클릭으로 점 추가 (Esc: 종료)'
                                : pendingMaskPoints.length < 3
                                  ? '클릭 추가 · 우클릭/Backspace 취소'
                                  : '시작점 클릭·더블클릭·Enter 완성'
                              : maskDrawTool === 'lasso'
                                ? '마우스 누른 채 드래그해 한 바퀴 그리기'
                                : maskDrawTool === 'rect'
                                  ? '드래그로 사각형 (Shift: 정사각형)'
                                  : '클릭 한 번으로 원형 적용 ([ / ] 크기)'}
                          </span>
                          <button
                            type="button"
                            onClick={cancelMaskDrawing}
                            className="ml-0.5 text-zinc-400 hover:text-white"
                            title="그리기 종료 (Esc)"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {maskDrawMode &&
                        maskDrawTool === 'polygon' &&
                        pendingMaskPoints.length > 0 && (
                          <div
                            onPointerDown={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 rounded-md bg-zinc-950/90 border border-zinc-700 px-2 py-1 shadow-xl"
                          >
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              className="h-6 px-2 text-[11px] border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                              onClick={() => {
                                updatePendingMaskPoints((prev) => prev.slice(0, -1))
                                setMaskSnapToStart(false)
                              }}
                            >
                              점 취소
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              disabled={pendingMaskPoints.length < 3}
                              className="h-6 px-2 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40"
                              onClick={() => commitMaskPoints(pendingMaskPoints)}
                            >
                              영역 완성 ({pendingMaskPoints.length}점)
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="h-6 px-2 text-[11px] text-zinc-400 hover:text-white"
                              onClick={resetMaskDraft}
                            >
                              초기화
                            </Button>
                          </div>
                        )}
                    </>
                  )
                })()}
              {!maskDrawMode &&
                focusEditMode &&
                activeVideoClip?.outOfFocus?.enabled &&
                (() => {
                  const vw = CANVAS_PRESETS[aspectRatio].width
                  const vh = CANVAS_PRESETS[aspectRatio].height
                  const oof = {
                    ...DEFAULT_OUT_OF_FOCUS,
                    ...activeVideoClip.outOfFocus,
                  }
                  const cx = oof.centerX * vw
                  const cy = oof.centerY * vh
                  const outerMult = 1 + oof.feather * 2.5
                  return (
                    <>
                      <svg
                        viewBox={`0 0 ${vw} ${vh}`}
                        className="pointer-events-none absolute inset-0 z-20 w-full h-full"
                      >
                        {oof.shape === 'radial' ? (
                          <g
                            transform={`translate(${cx} ${cy}) rotate(${oof.rotationDeg})`}
                          >
                            <ellipse
                              cx={0}
                              cy={0}
                              rx={Math.max(4, oof.radiusX * vw)}
                              ry={Math.max(4, oof.radiusY * vh)}
                              fill="none"
                              stroke="rgba(0, 0, 0, 0.75)"
                              strokeWidth={5}
                            />
                            <ellipse
                              cx={0}
                              cy={0}
                              rx={Math.max(4, oof.radiusX * vw)}
                              ry={Math.max(4, oof.radiusY * vh)}
                              fill="none"
                              stroke="#22d3ee"
                              strokeWidth={2.5}
                            />
                            <ellipse
                              cx={0}
                              cy={0}
                              rx={Math.max(4, oof.radiusX * vw * outerMult)}
                              ry={Math.max(4, oof.radiusY * vh * outerMult)}
                              fill="none"
                              stroke="#22d3ee"
                              strokeWidth={2}
                              strokeDasharray="10 8"
                              opacity={0.75}
                            />
                          </g>
                        ) : (
                          (() => {
                            const bandY = Math.max(4, oof.radiusY * vh)
                            const outerY = bandY + Math.max(4, oof.feather * vh)
                            const spanX = Math.max(vw, vh) * 1.6
                            return (
                              <g
                                transform={`translate(${cx} ${cy}) rotate(${oof.rotationDeg})`}
                              >
                                {[-bandY, bandY].map((yPos, i) => (
                                  <g key={`band-${i}`}>
                                    <line
                                      x1={-spanX}
                                      y1={yPos}
                                      x2={spanX}
                                      y2={yPos}
                                      stroke="rgba(0, 0, 0, 0.75)"
                                      strokeWidth={5}
                                    />
                                    <line
                                      x1={-spanX}
                                      y1={yPos}
                                      x2={spanX}
                                      y2={yPos}
                                      stroke="#22d3ee"
                                      strokeWidth={2.5}
                                    />
                                  </g>
                                ))}
                                {[-outerY, outerY].map((yPos, i) => (
                                  <line
                                    key={`outer-${i}`}
                                    x1={-spanX}
                                    y1={yPos}
                                    x2={spanX}
                                    y2={yPos}
                                    stroke="#22d3ee"
                                    strokeWidth={2}
                                    strokeDasharray="10 8"
                                    opacity={0.75}
                                  />
                                ))}
                              </g>
                            )
                          })()
                        )}
                        <g transform={`translate(${cx} ${cy})`}>
                          <line
                            x1={-16}
                            y1={0}
                            x2={16}
                            y2={0}
                            stroke="rgba(0, 0, 0, 0.85)"
                            strokeWidth={4}
                          />
                          <line
                            x1={0}
                            y1={-16}
                            x2={0}
                            y2={16}
                            stroke="rgba(0, 0, 0, 0.85)"
                            strokeWidth={4}
                          />
                          <line
                            x1={-16}
                            y1={0}
                            x2={16}
                            y2={0}
                            stroke="#22d3ee"
                            strokeWidth={2}
                          />
                          <line
                            x1={0}
                            y1={-16}
                            x2={0}
                            y2={16}
                            stroke="#22d3ee"
                            strokeWidth={2}
                          />
                          <circle
                            cx={0}
                            cy={0}
                            r={6}
                            fill="#ffffff"
                            stroke="#0891b2"
                            strokeWidth={2.5}
                          />
                        </g>
                      </svg>

                      <div
                        onPointerDown={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full bg-zinc-950/90 border border-cyan-700/70 px-2.5 py-1 text-[11px] text-zinc-200 whitespace-nowrap shadow-lg"
                      >
                        <div className="flex items-center gap-1 pr-1.5 border-r border-zinc-700/80">
                          {(
                            [
                              { key: 'radial', label: '원형 / 타원' },
                              { key: 'linear', label: '틸트시프트' },
                            ] as const
                          ).map((sh) => (
                            <button
                              key={`focus-pill-${sh.key}`}
                              type="button"
                              onClick={() =>
                                updateSelectedOutOfFocus(
                                  { shape: sh.key },
                                  true,
                                )
                              }
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors ${
                                oof.shape === sh.key
                                  ? 'bg-cyan-600 text-white'
                                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                              }`}
                            >
                              {sh.label}
                            </button>
                          ))}
                        </div>
                        <span>미리보기 클릭·드래그로 초점 이동</span>
                        <button
                          type="button"
                          onClick={() => setFocusEditMode(false)}
                          className="ml-0.5 text-zinc-400 hover:text-white"
                          title="초점 조정 종료 (Esc)"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )
                })()}
              {showSafeZone && (
                <>
                  <div
                    className="pointer-events-none absolute z-20 border-2 border-dashed border-cyan-300 bg-cyan-400/5 shadow-[0_0_0_1px_rgba(0,0,0,0.85),inset_0_0_0_1px_rgba(0,0,0,0.85)]"
                    style={
                      aspectRatio === '9:16'
                        ? {
                            left: '8%',
                            right: '14%',
                            top: '12%',
                            bottom: '20%',
                          }
                        : {
                            left: '8%',
                            right: '8%',
                            top: '8%',
                            bottom: '8%',
                          }
                    }
                  />
                  {/* Naver Safe Zone: centered square within existing safe zone */}
                  <div
                    className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 border-2 border-dashed border-green-400 shadow-[0_0_0_1px_rgba(0,0,0,0.85),inset_0_0_0_1px_rgba(0,0,0,0.85)]"
                    style={
                      aspectRatio === '9:16'
                        ? { width: '72%', aspectRatio: '1 / 1' }
                        : { height: '84%', aspectRatio: '1 / 1' }
                    }
                  />
                </>
              )}
              {showCenterGuide && (
                <div className="pointer-events-none absolute inset-0 z-20">
                  <div className="absolute left-0 right-0 top-1/2 -translate-y-px border-t border-dashed border-amber-400/85" />
                  <div className="absolute top-0 bottom-0 left-1/2 -translate-x-px border-l border-dashed border-amber-400/85" />
                </div>
              )}
              {videoClips.length === 0 && (
                <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center text-center p-6">
                  <p className="text-sm font-medium text-zinc-400">
                    영상을 추가하면 여기에 미리보기가 표시됩니다
                  </p>
                  <p className="text-xs text-zinc-600 mt-1">
                    {CANVAS_PRESETS[aspectRatio].label} · {DEFAULT_FPS}fps
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Vertical Right Transport Rail */}
          <div className="w-14 shrink-0 flex flex-col items-center justify-center gap-2 py-2 px-1 border-l border-zinc-800/80 bg-zinc-900/50">
            <Button
              type="button"
              size="icon-sm"
              className="h-9 w-9 bg-sky-500 hover:bg-sky-600 text-white"
              onClick={togglePlay}
              title="재생 / 일시정지 (Space)"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4" />
              )}
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => {
                setIsPlaying(false)
                setPlayhead(0)
              }}
              title="처음으로"
            >
              <SkipBack className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => {
                setIsPlaying(false)
                setPlayhead((p) => Math.max(0, p - 1 / DEFAULT_FPS))
              }}
              title="-1 프레임 (←)"
            >
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => {
                setIsPlaying(false)
                setPlayhead((p) => Math.min(totalDuration, p + 1 / DEFAULT_FPS))
              }}
              title="+1 프레임 (→)"
            >
              <ChevronRight className="w-4 h-4" />
            </Button>
            <div className="my-1 flex flex-col items-center font-mono text-[10px] tabular-nums text-center leading-tight">
              <span className="text-zinc-200">
                {formatTimecode(playhead, DEFAULT_FPS)}
              </span>
              <span className="text-zinc-500">
                {formatTimecode(totalDuration, DEFAULT_FPS)}
              </span>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setPlaybackRate((r) => (r === 2 ? 1 : 2))}
              className={`h-7 w-10 px-0 font-mono text-[11px] ${
                playbackRate === 2
                  ? 'border-amber-500/70 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="재생 속도 1x / 2x 토글 (재생 중 단축키: F)"
            >
              {playbackRate}x
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              onClick={() => void toggleFullscreen()}
              className="h-8 w-8 border-zinc-700 text-zinc-200 hover:bg-zinc-800"
              title="전체 화면 미리보기 (ESC로 종료)"
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </Button>
          </div>
        </main>

        {/* Right: Inspector (collapsible to maximize center preview) */}
        {rightCollapsed ? (
          <aside className="w-9 shrink-0 border-l border-zinc-800 bg-zinc-900/40 flex flex-col items-center py-2.5 gap-3">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              onClick={() => setRightCollapsed(false)}
              className="h-7 w-7 text-zinc-400 hover:text-zinc-100"
              title="오른쪽 패널 펼치기"
            >
              <PanelRightOpen className="w-4 h-4" />
            </Button>
            <button
              type="button"
              onClick={() => setRightCollapsed(false)}
              className="text-[11px] text-zinc-500 hover:text-zinc-300 tracking-wider [writing-mode:vertical-rl]"
              title="오른쪽 패널 펼치기"
            >
              속성 · 히스토리 · 단축키
            </button>
          </aside>
        ) : (
          <aside
            data-guide="inspector"
            className="w-80 shrink-0 border-l border-zinc-800 bg-zinc-900/40 flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-zinc-800/80 shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                인스펙터
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => setRightCollapsed(true)}
                className="h-6 w-6 text-zinc-400 hover:text-zinc-100"
                title="오른쪽 사이드로 최소화"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
              </Button>
            </div>
            {/* 3-Tab Bar */}
            <div className="grid grid-cols-3 gap-1 p-1.5 border-b border-zinc-800/80 bg-zinc-950/60 shrink-0">
              {(
                [
                  { key: 'properties', label: '속성' },
                  {
                    key: 'history',
                    label:
                      chronologicalHistory.entries.length > 1
                        ? `히스토리 (${chronologicalHistory.entries.length - 1})`
                        : '히스토리',
                  },
                  { key: 'shortcuts', label: '단축키' },
                ] as const
              ).map((tab) => {
                const active = rightPanelTab === tab.key
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setRightPanelTab(tab.key)}
                    className={`h-7 rounded text-xs font-medium transition-colors ${
                      active
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70'
                    }`}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
            {rightPanelTab === 'history' ? (
              <div className="flex-1 min-h-0 p-3.5 flex flex-col overflow-hidden">
                <HistoryPanel
                  entries={chronologicalHistory.entries}
                  currentIndex={chronologicalHistory.currentIndex}
                  maxEntries={MAX_HISTORY_ENTRIES}
                  onJump={handleJumpHistory}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                />
              </div>
            ) : rightPanelTab === 'shortcuts' ? (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
                <div className="space-y-1">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
                    단축키 안내 (Premiere Pro 호환)
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    클립을 선택하지 않아도 언제든 단축키를 확인할 수 있습니다.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-zinc-300">
                    재생 · 탐색
                  </p>
                  <ul className="space-y-1 text-[11px] text-zinc-400">
                    <li>• Space / K / L: 재생 · 일시정지</li>
                    <li>• F (재생 중): 2배속 / 정속 토글</li>
                    <li>• ← / → (Shift: 5프레임): 프레임 이동</li>
                    <li>• ↑ / ↓: 이전 / 다음 클립 경계 이동</li>
                    <li>• Home / End: 처음 / 끝으로 이동</li>
                  </ul>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-zinc-800/80">
                  <p className="text-[11px] font-semibold text-zinc-300">
                    편집 · 타임라인
                  </p>
                  <ul className="space-y-1 text-[11px] text-zinc-400">
                    <li>• Q / W (또는 [ / ]): 클립 왼쪽 / 오른쪽 자르기</li>
                    <li>• Ctrl+K (또는 S): 클립 분리하기</li>
                    <li>• E (Esc 취소): 구간 들어내기 (시작/종료)</li>
                    <li>• T: 캡션 추가</li>
                    <li>• Ctrl+C / Ctrl+V / Alt+드래그: 복사 · 붙여넣기</li>
                    <li>• Ctrl+Z / Ctrl+Shift+Z: 실행 취소 · 다시 실행</li>
                    <li>• Delete / Backspace: 선택 항목 삭제</li>
                  </ul>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-zinc-800/80">
                  <p className="text-[11px] font-semibold text-zinc-300">
                    보기 · 프로젝트
                  </p>
                  <ul className="space-y-1 text-[11px] text-zinc-400">
                    <li>• = / - / \: 타임라인 확대 · 축소 · 맞춤</li>
                    <li>• ` (백틱): 전체화면 미리보기</li>
                    <li>• Ctrl+S: 프로젝트 저장</li>
                    <li>• Ctrl+M: 현재 비율 FHD 내보내기</li>
                  </ul>
                </div>
              </div>
            ) : (
            <div className="flex-1 overflow-y-auto p-3.5 space-y-5">
          {/* Multi-Selection Batch Edit Inspector */}
          {multiSelection.videoIds.length + multiSelection.textIds.length > 1 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
                  다중 선택 일괄 수정
                </h3>
                <span className="text-[11px] font-mono text-zinc-400">
                  비디오 {multiSelection.videoIds.length} · 캡션{' '}
                  {multiSelection.textIds.length}
                </span>
              </div>

              {multiSelection.videoIds.length > 0 && (
                <div className="space-y-3 rounded-md border border-sky-800/50 bg-sky-950/20 p-2.5">
                  <div className="text-[11px] font-semibold text-sky-300">
                    선택된 비디오 ({multiSelection.videoIds.length}개)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="border-zinc-700 text-zinc-200 text-[11px]"
                      onClick={() => {
                        pushHistory('다중 비디오 꽉 채우기')
                        const vSet = new Set(multiSelection.videoIds)
                        setVideoClips((prev) =>
                          prev.map((c) =>
                            vSet.has(c.id) ? { ...c, fitMode: 'cover' } : c,
                          ),
                        )
                      }}
                    >
                      전체 꽉 채우기
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="border-zinc-700 text-zinc-200 text-[11px]"
                      onClick={() => {
                        pushHistory('다중 비디오 원본 비율')
                        const vSet = new Set(multiSelection.videoIds)
                        setVideoClips((prev) =>
                          prev.map((c) =>
                            vSet.has(c.id) ? { ...c, fitMode: 'contain' } : c,
                          ),
                        )
                      }}
                    >
                      전체 원본 비율
                    </Button>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs text-zinc-300">일괄 회전</Label>
                      <div className="grid grid-cols-4 gap-1">
                        {([0, 90, 180, 270] as const).map((deg) => (
                          <Button
                            key={`multi-rot-${deg}`}
                            type="button"
                            size="xs"
                            variant="outline"
                            className="h-6 px-1.5 text-[11px] font-mono border-zinc-700 text-zinc-200"
                            onClick={() => {
                              pushHistory(`다중 비디오 회전 (${deg}°)`)
                              const vSet = new Set(multiSelection.videoIds)
                              setVideoClips((prev) =>
                                prev.map((c) =>
                                  vSet.has(c.id) ? { ...c, rotation: deg } : c,
                                ),
                              )
                            }}
                          >
                            {deg}°
                          </Button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <Label className="text-xs text-zinc-300">
                        일괄 좌우 반전
                      </Label>
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="h-6 text-[11px] border-zinc-700"
                          onClick={() => {
                            pushHistory('다중 비디오 좌우 반전')
                            const vSet = new Set(multiSelection.videoIds)
                            setVideoClips((prev) =>
                              prev.map((c) =>
                                vSet.has(c.id)
                                  ? { ...c, flipHorizontal: true }
                                  : c,
                              ),
                            )
                          }}
                        >
                          ON
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="h-6 text-[11px] border-zinc-700"
                          onClick={() => {
                            pushHistory('다중 비디오 반전 해제')
                            const vSet = new Set(multiSelection.videoIds)
                            setVideoClips((prev) =>
                              prev.map((c) =>
                                vSet.has(c.id)
                                  ? { ...c, flipHorizontal: false }
                                  : c,
                              ),
                            )
                          }}
                        >
                          해제
                        </Button>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-zinc-300">일괄 음소거</Label>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="h-6 text-[11px] border-zinc-700"
                        onClick={() => {
                          pushHistory('다중 비디오 음소거')
                          const vSet = new Set(multiSelection.videoIds)
                          setVideoClips((prev) =>
                            prev.map((c) =>
                              vSet.has(c.id) ? { ...c, muted: true } : c,
                            ),
                          )
                        }}
                      >
                        음소거 ON
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="h-6 text-[11px] border-zinc-700"
                        onClick={() => {
                          pushHistory('다중 비디오 음소거 해제')
                          const vSet = new Set(multiSelection.videoIds)
                          setVideoClips((prev) =>
                            prev.map((c) =>
                              vSet.has(c.id) ? { ...c, muted: false } : c,
                            ),
                          )
                        }}
                      >
                        해제
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-zinc-300">
                      <span>일괄 볼륨</span>
                      <span className="font-mono text-[11px] text-sky-300">
                        {Math.round(
                          ((videoClips.find((c) =>
                            multiSelection.videoIds.includes(c.id),
                          )?.volume ?? 1) *
                            100),
                        )}
                        %
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={1}
                      step={0.05}
                      value={[
                        videoClips.find((c) =>
                          multiSelection.videoIds.includes(c.id),
                        )?.volume ?? 1,
                      ]}
                      onValueChange={(raw) => {
                        const val = Array.isArray(raw) ? raw[0] : raw
                        pushHistory('다중 비디오 볼륨', 'multi-video-volume')
                        const vSet = new Set(multiSelection.videoIds)
                        setVideoClips((prev) =>
                          prev.map((c) =>
                            vSet.has(c.id) ? { ...c, volume: val } : c,
                          ),
                        )
                      }}
                    />
                  </div>
                </div>
              )}

              {multiSelection.textIds.length > 0 && (() => {
                const tSet = new Set(multiSelection.textIds)
                const selectedBatchTexts = textClips.filter((t) => tSet.has(t.id))
                const batchFontSize = selectedBatchTexts[0]?.fontSize ?? 64
                const batchFontIds = new Set(
                  selectedBatchTexts.map((t) => t.fontFamily ?? DEFAULT_FONT_ID),
                )
                const isMixedFont = batchFontIds.size > 1
                const batchFontId = isMixedFont
                  ? undefined
                  : (selectedBatchTexts[0]?.fontFamily ?? DEFAULT_FONT_ID)
                return (
                <div className="space-y-3 rounded-md border border-violet-800/50 bg-violet-950/20 p-2.5">
                  <div className="text-[11px] font-semibold text-violet-300">
                    선택된 캡션 ({multiSelection.textIds.length}개)
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-300">일괄 폰트</Label>
                    <FontSelect
                      value={batchFontId}
                      mixed={isMixedFont}
                      onChange={(fontId) => {
                        pushHistory('다중 캡션 폰트', 'multi-text-fontFamily')
                        setTextClips((prev) =>
                          prev.map((t) =>
                            tSet.has(t.id) ? { ...t, fontFamily: fontId } : t,
                          ),
                        )
                        void ensureTextClipsFontsLoaded(
                          selectedBatchTexts.map((t) => ({
                            ...t,
                            fontFamily: fontId,
                          })),
                        ).then(() => drawPreviewRef.current())
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-zinc-300">
                      <span>일괄 글자 크기</span>
                      <input
                        type="number"
                        min={12}
                        max={500}
                        step={2}
                        value={batchFontSize}
                        onChange={(e) => {
                          const raw = Number(e.target.value)
                          if (!Number.isFinite(raw)) return
                          const val = Math.max(12, Math.min(500, raw))
                          pushHistory('다중 캡션 글자 크기', 'multi-text-fontSize')
                          setTextClips((prev) =>
                            prev.map((t) =>
                              tSet.has(t.id)
                                ? {
                                    ...t,
                                    fontSize: val,
                                    strokeWidth: Number((val * 0.1).toFixed(1)),
                                  }
                                : t,
                            ),
                          )
                        }}
                        className="w-16 h-6 rounded bg-zinc-900 border border-zinc-700 px-1.5 text-right font-mono text-xs text-zinc-100"
                      />
                    </div>
                    <Slider
                      min={12}
                      max={500}
                      step={2}
                      value={[Math.max(12, Math.min(500, batchFontSize))]}
                      onValueChange={(raw) => {
                        const val = Array.isArray(raw) ? raw[0] : raw
                        pushHistory('다중 캡션 글자 크기', 'multi-text-fontSize')
                        setTextClips((prev) =>
                          prev.map((t) =>
                            tSet.has(t.id)
                              ? {
                                  ...t,
                                  fontSize: val,
                                  strokeWidth: Number((val * 0.1).toFixed(1)),
                                }
                              : t,
                          ),
                        )
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-zinc-300">
                      기본 글자색
                      <input
                        type="color"
                        defaultValue="#FFFFFF"
                        onChange={(e) => {
                          const val = e.target.value
                          pushHistory('다중 캡션 글자색', 'multi-text-defaultColor')
                          setTextClips((prev) =>
                            prev.map((t) =>
                              tSet.has(t.id) ? { ...t, defaultColor: val } : t,
                            ),
                          )
                        }}
                        className="w-5 h-5 rounded bg-transparent cursor-pointer"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-zinc-300">
                      외곽선
                      <input
                        type="color"
                        defaultValue="#000000"
                        onChange={(e) => {
                          const val = e.target.value
                          pushHistory('다중 캡션 외곽선색', 'multi-text-strokeColor')
                          setTextClips((prev) =>
                            prev.map((t) =>
                              tSet.has(t.id) ? { ...t, strokeColor: val } : t,
                            ),
                          )
                        }}
                        className="w-5 h-5 rounded bg-transparent cursor-pointer"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { key: 'left', label: '좌', x: 0.08 },
                          { key: 'center', label: '중', x: 0.5 },
                          {
                            key: 'right',
                            label: '우',
                            x: aspectRatio === '9:16' ? 0.86 : 0.92,
                          },
                        ] as const
                      ).map((opt) => {
                        const active =
                          selectedBatchTexts.length > 0 &&
                          selectedBatchTexts.every((t) => t.align === opt.key)
                        return (
                          <Button
                            key={opt.key}
                            type="button"
                            size="xs"
                            variant={active ? 'default' : 'outline'}
                            className={`h-6 px-1 text-[11px] ${
                              active
                                ? 'bg-violet-600 hover:bg-violet-700 text-white'
                                : 'border-zinc-700 text-zinc-300'
                            }`}
                            onClick={() => {
                              pushHistory(`다중 캡션 가로 정렬 (${opt.label})`)
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  tSet.has(t.id)
                                    ? { ...t, align: opt.key, x: opt.x }
                                    : t,
                                ),
                              )
                            }}
                          >
                            {opt.label}
                          </Button>
                        )
                      })}
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          {
                            key: 'top',
                            label: '상',
                            y: aspectRatio === '9:16' ? 0.16 : 0.13,
                          },
                          { key: 'middle', label: '중', y: 0.5 },
                          {
                            key: 'bottom',
                            label: '하',
                            y: aspectRatio === '9:16' ? 0.76 : 0.86,
                          },
                        ] as const
                      ).map((opt) => {
                        const active =
                          selectedBatchTexts.length > 0 &&
                          selectedBatchTexts.every(
                            (t) => Math.abs(t.y - opt.y) < 0.03,
                          )
                        return (
                          <Button
                            key={opt.key}
                            type="button"
                            size="xs"
                            variant={active ? 'default' : 'outline'}
                            className={`h-6 px-1 text-[11px] ${
                              active
                                ? 'bg-violet-600 hover:bg-violet-700 text-white'
                                : 'border-zinc-700 text-zinc-300'
                            }`}
                            onClick={() => {
                              pushHistory(`다중 캡션 세로 정렬 (${opt.label})`)
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  tSet.has(t.id) ? { ...t, y: opt.y } : t,
                                ),
                              )
                            }}
                          >
                            {opt.label}
                          </Button>
                        )
                      })}
                    </div>
                  </div>
                </div>
                )
              })()}
            </div>
          )}

          {/* Selected Video Clip Inspector */}
          {selectedVideoClip && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
                  비디오 클립 설정
                </h3>
                <p className="text-xs text-zinc-400 truncate mt-0.5">
                  {selectedVideoClip.name}
                </p>
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-zinc-300">
                  화면 비율 맞춤 ({aspectRatio})
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={
                      selectedVideoClip.fitMode === 'cover'
                        ? 'default'
                        : 'outline'
                    }
                    className={
                      selectedVideoClip.fitMode === 'cover'
                        ? 'bg-sky-500 text-white text-xs'
                        : 'border-zinc-700 text-zinc-300 text-xs'
                    }
                    onClick={() => {
                      if (selectedVideoClip.fitMode === 'cover') return
                      pushHistory('화면 맞춤 (Cover)')
                      setVideoClips((prev) =>
                        prev.map((c) =>
                          c.id === selectedVideoClip.id
                            ? { ...c, fitMode: 'cover' }
                            : c,
                        ),
                      )
                    }}
                  >
                    꽉 채우기 (Cover)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={
                      selectedVideoClip.fitMode === 'contain'
                        ? 'default'
                        : 'outline'
                    }
                    className={
                      selectedVideoClip.fitMode === 'contain'
                        ? 'bg-sky-500 text-white text-xs'
                        : 'border-zinc-700 text-zinc-300 text-xs'
                    }
                    onClick={() => {
                      if (selectedVideoClip.fitMode === 'contain') return
                      pushHistory('화면 맞춤 (Fit)')
                      setVideoClips((prev) =>
                        prev.map((c) =>
                          c.id === selectedVideoClip.id
                            ? { ...c, fitMode: 'contain' }
                            : c,
                        ),
                      )
                    }}
                  >
                    전체 보기 (Fit)
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-zinc-300">회전 / 반전</Label>
                  <span className="text-[11px] font-mono text-zinc-400">
                    {selectedVideoClip.rotation ?? 0}°
                    {selectedVideoClip.flipHorizontal ? ' · 좌우반전' : ''}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {([0, 90, 180, 270] as const).map((deg) => {
                    const active = (selectedVideoClip.rotation ?? 0) === deg
                    return (
                      <Button
                        key={`rot-${deg}`}
                        type="button"
                        size="xs"
                        variant={active ? 'default' : 'outline'}
                        className={`h-7 text-xs font-mono ${
                          active
                            ? 'bg-sky-500 hover:bg-sky-600 text-white'
                            : 'border-zinc-700 text-zinc-300'
                        }`}
                        onClick={() => {
                          if (active) return
                          pushHistory(`비디오 회전 (${deg}°)`)
                          setVideoClips((prev) =>
                            prev.map((c) =>
                              c.id === selectedVideoClip.id
                                ? { ...c, rotation: deg }
                                : c,
                            ),
                          )
                        }}
                      >
                        {deg}°
                      </Button>
                    )
                  })}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="h-7 text-xs border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                    onClick={() => {
                      pushHistory('비디오 90° 회전')
                      setVideoClips((prev) =>
                        prev.map((c) =>
                          c.id === selectedVideoClip.id
                            ? {
                                ...c,
                                rotation: (((c.rotation ?? 0) + 90) %
                                  360) as VideoRotation,
                              }
                            : c,
                        ),
                      )
                    }}
                  >
                    <RotateCw className="w-3.5 h-3.5 mr-1 text-sky-400" />
                    90° 회전
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={
                      selectedVideoClip.flipHorizontal ? 'default' : 'outline'
                    }
                    className={`h-7 text-xs ${
                      selectedVideoClip.flipHorizontal
                        ? 'bg-sky-500 hover:bg-sky-600 text-white'
                        : 'border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                    }`}
                    onClick={() => {
                      pushHistory('비디오 좌우 반전')
                      setVideoClips((prev) =>
                        prev.map((c) =>
                          c.id === selectedVideoClip.id
                            ? { ...c, flipHorizontal: !c.flipHorizontal }
                            : c,
                        ),
                      )
                    }}
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5 mr-1" />
                    좌우 반전
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs text-zinc-300">
                  <span>확대 / 축소</span>
                  <span className="font-mono">
                    {selectedVideoClip.scale.toFixed(2)}x
                  </span>
                </div>
                <Slider
                  min={0.5}
                  max={2.5}
                  step={0.05}
                  value={[selectedVideoClip.scale]}
                  onValueChange={(raw) => {
                    const val = Array.isArray(raw) ? raw[0] : raw
                    pushHistory('비디오 확대/축소', `v-scale:${selectedVideoClip.id}`)
                    setVideoClips((prev) =>
                      prev.map((c) =>
                        c.id === selectedVideoClip.id
                          ? { ...c, scale: val }
                          : c,
                      ),
                    )
                  }}
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs text-zinc-300">
                  <span>좌우 위치 (Pan X)</span>
                  <span className="font-mono">
                    {Math.round(selectedVideoClip.offsetX * 100)}%
                  </span>
                </div>
                <Slider
                  min={-1}
                  max={1}
                  step={0.02}
                  value={[selectedVideoClip.offsetX]}
                  onValueChange={(raw) => {
                    const val = Array.isArray(raw) ? raw[0] : raw
                    pushHistory('비디오 좌우 위치', `v-panx:${selectedVideoClip.id}`)
                    setVideoClips((prev) =>
                      prev.map((c) =>
                        c.id === selectedVideoClip.id
                          ? { ...c, offsetX: val }
                          : c,
                      ),
                    )
                  }}
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs text-zinc-300">
                  <span>상하 위치 (Pan Y)</span>
                  <span className="font-mono">
                    {Math.round(selectedVideoClip.offsetY * 100)}%
                  </span>
                </div>
                <Slider
                  min={-1}
                  max={1}
                  step={0.02}
                  value={[selectedVideoClip.offsetY]}
                  onValueChange={(raw) => {
                    const val = Array.isArray(raw) ? raw[0] : raw
                    pushHistory('비디오 상하 위치', `v-pany:${selectedVideoClip.id}`)
                    setVideoClips((prev) =>
                      prev.map((c) =>
                        c.id === selectedVideoClip.id
                          ? { ...c, offsetY: val }
                          : c,
                      ),
                    )
                  }}
                />
              </div>

              <div
                ref={videoTransitionSectionRef}
                className="pt-2 border-t border-zinc-800 space-y-2.5"
              >
                {(() => {
                  const seams = findVideoTransitionSeams(videoClips)
                  const hasPrevAdjacentClip = seams.some(
                    (s) => s.nextClip.id === selectedVideoClip.id,
                  )
                  const curTrans: VideoTransitionType =
                    selectedVideoClip.transitionIn ?? 'none'
                  const curDur =
                    selectedVideoClip.transitionInDuration ??
                    DEFAULT_VIDEO_TRANSITION_DURATION
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-xs text-sky-300 font-medium">
                          화면 전환 (클립 경계)
                        </Label>
                        {curTrans !== 'none' && (
                          <span className="text-[10px] font-mono text-sky-400">
                            {curDur.toFixed(2)}s
                          </span>
                        )}
                      </div>
                      {!hasPrevAdjacentClip && (
                        <p className="text-[10px] text-zinc-500">
                          첫 클립에서는 페이드(블랙에서 등장)만 적용됩니다.
                        </p>
                      )}
                      <div className="grid grid-cols-4 gap-1">
                        {VIDEO_TRANSITION_OPTIONS.map((opt) => {
                          const isDisabled =
                            !hasPrevAdjacentClip &&
                            opt.id !== 'none' &&
                            opt.id !== 'fade'
                          const active = curTrans === opt.id
                          return (
                            <Button
                              key={opt.id}
                              type="button"
                              size="xs"
                              disabled={isDisabled}
                              variant={active ? 'default' : 'outline'}
                              className={`h-7 px-1 text-[10px] ${
                                active
                                  ? 'bg-sky-600 hover:bg-sky-700 text-white'
                                  : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                              }`}
                              onClick={() => {
                                pushHistory('클립 화면 전환 변경')
                                setVideoClips((prev) =>
                                  prev.map((c) =>
                                    c.id === selectedVideoClip.id
                                      ? {
                                          ...c,
                                          transitionIn:
                                            opt.id === 'none'
                                              ? undefined
                                              : opt.id,
                                          transitionInDuration:
                                            opt.id === 'none'
                                              ? undefined
                                              : (c.transitionInDuration ??
                                                DEFAULT_VIDEO_TRANSITION_DURATION),
                                        }
                                      : c,
                                  ),
                                )
                              }}
                            >
                              {opt.label}
                            </Button>
                          )
                        })}
                      </div>
                      {curTrans !== 'none' && (
                        <div className="space-y-2 rounded-md border border-sky-900/50 bg-sky-950/20 p-2">
                          <div className="flex items-center justify-between text-[11px] text-zinc-300">
                            <span>전환 시간</span>
                            <div className="flex items-center gap-1">
                              {[0.3, 0.5, 0.8].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => {
                                    pushHistory('클립 전환 시간 변경')
                                    setVideoClips((prev) =>
                                      prev.map((c) =>
                                        c.id === selectedVideoClip.id
                                          ? {
                                              ...c,
                                              transitionInDuration: preset,
                                            }
                                          : c,
                                      ),
                                    )
                                  }}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                                    Math.abs(curDur - preset) < 0.01
                                      ? 'bg-sky-600/40 border-sky-400 text-white'
                                      : 'border-zinc-700 text-zinc-400 hover:text-zinc-200'
                                  }`}
                                >
                                  {preset.toFixed(1)}s
                                </button>
                              ))}
                            </div>
                          </div>
                          <Slider
                            min={0.15}
                            max={1.2}
                            step={0.05}
                            value={[curDur]}
                            onValueChange={(raw) => {
                              const val = Array.isArray(raw) ? raw[0] : raw
                              pushHistory(
                                '클립 전환 시간 변경',
                                `v-trans-dur:${selectedVideoClip.id}`,
                              )
                              setVideoClips((prev) =>
                                prev.map((c) =>
                                  c.id === selectedVideoClip.id
                                    ? {
                                        ...c,
                                        transitionInDuration: Number(
                                          val.toFixed(2),
                                        ),
                                      }
                                    : c,
                                ),
                              )
                            }}
                          />
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="w-full h-7 text-[11px] border-sky-700/60 text-sky-200 hover:bg-sky-950/50"
                            onClick={() => {
                              setPlayhead(
                                Math.max(0, selectedVideoClip.timelineStart - 0.5),
                              )
                              setIsPlaying(true)
                            }}
                          >
                            <Play className="w-3 h-3 mr-1" />
                            전환 미리보기
                          </Button>
                        </div>
                      )}
                      {videoClips.length > 1 && (
                        <div className="grid grid-cols-2 gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={curTrans === 'none' || seams.length === 0}
                            className="h-7 text-[11px] border-zinc-700 text-zinc-200 hover:bg-zinc-800 disabled:opacity-45"
                            onClick={() => {
                              pushHistory('모든 클립 경계에 전환 적용')
                              const targetIds = new Set(
                                seams.map((s) => s.nextClip.id),
                              )
                              setVideoClips((prev) =>
                                prev.map((c) =>
                                  targetIds.has(c.id)
                                    ? {
                                        ...c,
                                        transitionIn: curTrans,
                                        transitionInDuration: curDur,
                                      }
                                    : c,
                                ),
                              )
                            }}
                          >
                            모든 경계에 적용
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={
                              !videoClips.some(
                                (c) => (c.transitionIn ?? 'none') !== 'none',
                              )
                            }
                            className="h-7 text-[11px] text-zinc-400 hover:text-rose-300 hover:bg-rose-950/30 disabled:opacity-45"
                            onClick={() => {
                              pushHistory('모든 클립 전환 해제')
                              setVideoClips((prev) =>
                                prev.map((c) => ({
                                  ...c,
                                  transitionIn: undefined,
                                  transitionInDuration: undefined,
                                })),
                              )
                            }}
                          >
                            모두 해제
                          </Button>
                        </div>
                      )}
                    </>
                  )
                })()}
              </div>

              <div className="pt-2 border-t border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-zinc-300">
                    원본 영상 음소거
                  </Label>
                  <Switch
                    checked={selectedVideoClip.muted}
                    onCheckedChange={(checked) => {
                      pushHistory(checked ? '비디오 음소거' : '비디오 음소거 해제')
                      setVideoClips((prev) =>
                        prev.map((c) =>
                          c.id === selectedVideoClip.id
                            ? { ...c, muted: checked }
                            : c,
                        ),
                      )
                    }}
                  />
                </div>
                {!selectedVideoClip.muted && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-zinc-400">
                        <span>클립 볼륨</span>
                        <span>{Math.round(selectedVideoClip.volume * 100)}%</span>
                      </div>
                      <Slider
                        min={0}
                        max={1}
                        step={0.05}
                        value={[selectedVideoClip.volume]}
                        onValueChange={(raw) => {
                          const val = Array.isArray(raw) ? raw[0] : raw
                          pushHistory('비디오 볼륨', `v-vol:${selectedVideoClip.id}`)
                          setVideoClips((prev) =>
                            prev.map((c) =>
                              c.id === selectedVideoClip.id
                                ? { ...c, volume: val }
                                : c,
                            ),
                          )
                        }}
                      />
                    </div>

                    {/* Fixed-tripod object removal / blur masks */}
                    <div className="pt-2 border-t border-zinc-800/70 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs text-zinc-300 font-medium">
                          오브젝트 제거 / 블러 (고정 삼각대)
                        </Label>
                        {maskDrawMode && (
                          <button
                            type="button"
                            className="text-[11px] text-zinc-400 hover:text-zinc-200 underline"
                            onClick={cancelMaskDrawing}
                          >
                            그리기 취소
                          </button>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="w-full h-7 text-[11px] border-emerald-700/60 text-emerald-300 hover:bg-emerald-950/40"
                          onClick={() => {
                            const refT =
                              selectedVideoClip.sourceStart +
                              Math.max(
                                0,
                                Math.min(
                                  selectedVideoClip.duration,
                                  playhead - selectedVideoClip.timelineStart,
                                ),
                              )
                            setPendingRefSourceTime(refT)
                            ensureCleanPlate(selectedVideoClip.assetId, refT, () => {
                              drawPreviewRef.current()
                            })
                          }}
                        >
                          현재 프레임을 깨끗한 배경으로 지정 (
                          {(
                            pendingRefSourceTime ??
                            selectedVideoClip.sourceStart +
                              Math.max(
                                0,
                                Math.min(
                                  selectedVideoClip.duration,
                                  playhead - selectedVideoClip.timelineStart,
                                ),
                              )
                          ).toFixed(2)}
                          s)
                        </Button>

                        <div className="grid grid-cols-2 gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant={
                              maskDrawMode === 'clean-plate'
                                ? 'default'
                                : 'outline'
                            }
                            className={`h-7 text-[11px] ${
                              maskDrawMode === 'clean-plate'
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                : 'border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                            }`}
                            onClick={() => {
                              setIsPlaying(false)
                              resetMaskDraft()
                              setMaskDrawMode((m) =>
                                m === 'clean-plate' ? null : 'clean-plate',
                              )
                            }}
                          >
                            배경 교체 그리기
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant={
                              maskDrawMode === 'blur' ? 'default' : 'outline'
                            }
                            className={`h-7 text-[11px] ${
                              maskDrawMode === 'blur'
                                ? 'bg-sky-600 hover:bg-sky-700 text-white'
                                : 'border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                            }`}
                            onClick={() => {
                              setIsPlaying(false)
                              resetMaskDraft()
                              setMaskDrawMode((m) =>
                                m === 'blur' ? null : 'blur',
                              )
                            }}
                          >
                            블러 영역 그리기
                          </Button>
                        </div>

                        {maskDrawMode && (
                          <div className="space-y-1.5 rounded border border-zinc-800 bg-zinc-900/60 p-2">
                            <div className="flex items-center justify-between text-[11px] text-zinc-400">
                              <span>선택 도구 (포토샵 방식)</span>
                            </div>
                            <div className="grid grid-cols-4 gap-1">
                              {(
                                [
                                  { key: 'polygon', label: '다각형' },
                                  { key: 'lasso', label: '자유 올가미' },
                                  { key: 'rect', label: '사각형' },
                                  { key: 'circle', label: '원' },
                                ] as const
                              ).map((tool) => {
                                const active = maskDrawTool === tool.key
                                return (
                                  <Button
                                    key={tool.key}
                                    type="button"
                                    size="xs"
                                    variant={active ? 'default' : 'outline'}
                                    className={`h-6 px-1 text-[11px] ${
                                      active
                                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                        : 'border-zinc-700 text-zinc-300'
                                    }`}
                                    onClick={() => {
                                      resetMaskDraft()
                                      setMaskDrawTool(tool.key)
                                    }}
                                  >
                                    {tool.label}
                                  </Button>
                                )
                              })}
                            </div>
                            {maskDrawTool === 'circle' && (
                              <div className="space-y-1.5 pt-1 border-t border-zinc-800/80">
                                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                                  <span>원 지름 (px)</span>
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={20}
                                      max={800}
                                      step={4}
                                      value={maskCircleDiameterPx}
                                      onChange={(e) => {
                                        const v = Number(e.target.value)
                                        if (Number.isFinite(v)) {
                                          setMaskCircleDiameterPx(
                                            Math.max(
                                              20,
                                              Math.min(800, Math.round(v)),
                                            ),
                                          )
                                        }
                                      }}
                                      className="w-14 rounded bg-zinc-950 border border-zinc-700 px-1.5 py-0.5 text-right text-[11px] text-zinc-200 tabular-nums focus:outline-none focus:border-amber-500"
                                    />
                                    <span className="text-[10px] text-zinc-500">
                                      px
                                    </span>
                                  </div>
                                </div>
                                <Slider
                                  min={20}
                                  max={600}
                                  step={4}
                                  value={[Math.min(600, maskCircleDiameterPx)]}
                                  onValueChange={(raw) => {
                                    const val = Array.isArray(raw)
                                      ? raw[0]
                                      : raw
                                    setMaskCircleDiameterPx(val)
                                  }}
                                />
                              </div>
                            )}
                            <div className="pt-1 border-t border-zinc-800/80 space-y-2">
                              <div className="space-y-1">
                                <div className="flex justify-between text-[10px] text-zinc-400">
                                  <span>가장자리 부드럽게 (Feather)</span>
                                  <span className="font-mono">
                                    {maskDrawMode === 'blur'
                                      ? lastBlurFeatherPx
                                      : lastCleanPlateFeatherPx}
                                    px
                                  </span>
                                </div>
                                <Slider
                                  value={[
                                    maskDrawMode === 'blur'
                                      ? lastBlurFeatherPx
                                      : lastCleanPlateFeatherPx,
                                  ]}
                                  min={0}
                                  max={48}
                                  step={1}
                                  onValueChange={(raw) => {
                                    const val = Array.isArray(raw)
                                      ? raw[0]
                                      : (raw as number)
                                    if (maskDrawMode === 'blur') {
                                      setLastBlurFeatherPx(val)
                                    } else {
                                      setLastCleanPlateFeatherPx(val)
                                    }
                                  }}
                                />
                              </div>
                              {maskDrawMode === 'blur' && (
                                <div className="space-y-1">
                                  <div className="flex justify-between text-[10px] text-zinc-400">
                                    <span>블러 강도</span>
                                    <span className="font-mono">
                                      {lastBlurPx}px
                                    </span>
                                  </div>
                                  <Slider
                                    value={[lastBlurPx]}
                                    min={4}
                                    max={64}
                                    step={2}
                                    onValueChange={(raw) => {
                                      const val = Array.isArray(raw)
                                        ? raw[0]
                                        : (raw as number)
                                      setLastBlurPx(val)
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                            <p className="text-[11px] text-amber-300 leading-relaxed">
                              {maskDrawTool === 'polygon'
                                ? '미리보기에서 클릭해 점을 찍고, 시작점 클릭·더블클릭·Enter로 영역을 완성하세요. (우클릭/Backspace: 점 취소)'
                                : maskDrawTool === 'lasso'
                                  ? '미리보기에서 마우스를 누른 채 자유롭게 그려 영역을 선택하세요.'
                                  : maskDrawTool === 'rect'
                                    ? '미리보기에서 드래그해 사각형 영역을 선택하세요. (Shift: 정사각형)'
                                    : '미리보기에서 원하는 위치를 한 번 클릭하면 원형으로 바로 적용됩니다. ([ / ] 키로 지름 조절)'}
                            </p>
                          </div>
                        )}
                      </div>

                      {(selectedVideoClip.masks?.length ?? 0) > 0 && (
                        <div className="space-y-2 pt-1">
                          {selectedVideoClip.masks!.map((mask, idx) => (
                            <div
                              key={mask.id}
                              className="rounded border border-zinc-800 bg-zinc-950/70 p-2 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-[11px] font-medium ${
                                    mask.mode === 'clean-plate'
                                      ? 'text-emerald-300'
                                      : 'text-sky-300'
                                  }`}
                                >
                                  #{idx + 1}{' '}
                                  {mask.mode === 'clean-plate'
                                    ? `배경 교체 (${(mask.refSourceTime ?? selectedVideoClip.sourceStart).toFixed(2)}s)`
                                    : mask.invert
                                      ? '가우시안 블러 (바깥)'
                                      : '가우시안 블러'}
                                </span>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  className="h-5 px-1.5 text-[10px] text-red-400 hover:text-red-300 hover:bg-red-950/30"
                                  onClick={() => {
                                    pushHistory('마스크 삭제')
                                    setVideoClips((prev) =>
                                      prev.map((c) =>
                                        c.id === selectedVideoClip.id
                                          ? {
                                              ...c,
                                              masks: (c.masks ?? []).filter(
                                                (m) => m.id !== mask.id,
                                              ),
                                            }
                                          : c,
                                      ),
                                    )
                                  }}
                                >
                                  삭제
                                </Button>
                              </div>

                              <div className="space-y-1">
                                <div className="flex justify-between text-[10px] text-zinc-400">
                                  <span>가장자리 부드럽게 (Feather)</span>
                                  <span className="font-mono">
                                    {mask.featherPx ?? 14}px
                                  </span>
                                </div>
                                <Slider
                                  value={[mask.featherPx ?? 14]}
                                  min={0}
                                  max={48}
                                  step={1}
                                  onValueChange={(val) => {
                                    const v = Array.isArray(val) ? val[0] : (val as number)
                                    pushHistory('마스크 Feather 조절', `mask-feather:${mask.id}`)
                                    if (mask.mode === 'blur') {
                                      setLastBlurFeatherPx(v)
                                    } else {
                                      setLastCleanPlateFeatherPx(v)
                                    }
                                    setVideoClips((prev) =>
                                      prev.map((c) =>
                                        c.id === selectedVideoClip.id
                                          ? {
                                              ...c,
                                              masks: (c.masks ?? []).map((m) =>
                                                m.id === mask.id
                                                  ? { ...m, featherPx: v }
                                                  : m,
                                              ),
                                            }
                                          : c,
                                      ),
                                    )
                                  }}
                                />
                              </div>

                              {mask.mode === 'blur' && (
                                <div className="space-y-2">
                                  <div className="grid grid-cols-2 gap-1">
                                    {(
                                      [
                                        { invert: false, label: '안쪽 흐리기' },
                                        { invert: true, label: '바깥 흐리기' },
                                      ] as const
                                    ).map((opt) => {
                                      const active =
                                        Boolean(mask.invert) === opt.invert
                                      return (
                                        <Button
                                          key={`mask-invert-${opt.invert ? 'out' : 'in'}`}
                                          type="button"
                                          size="xs"
                                          variant={active ? 'default' : 'outline'}
                                          className={`h-6 px-1.5 text-[10px] ${
                                            active
                                              ? 'bg-sky-600 hover:bg-sky-700 text-white'
                                              : 'border-zinc-700 text-zinc-300'
                                          }`}
                                          onClick={() => {
                                            if (active) return
                                            pushHistory(
                                              opt.invert
                                                ? '블러 마스크 반전 (바깥)'
                                                : '블러 마스크 (안쪽)',
                                            )
                                            setVideoClips((prev) =>
                                              prev.map((c) =>
                                                c.id === selectedVideoClip.id
                                                  ? {
                                                      ...c,
                                                      masks: (c.masks ?? []).map(
                                                        (m) =>
                                                          m.id === mask.id
                                                            ? {
                                                                ...m,
                                                                invert:
                                                                  opt.invert,
                                                              }
                                                            : m,
                                                      ),
                                                    }
                                                  : c,
                                              ),
                                            )
                                          }}
                                        >
                                          {opt.label}
                                        </Button>
                                      )
                                    })}
                                  </div>
                                  <div className="space-y-1">
                                    <div className="flex justify-between text-[10px] text-zinc-400">
                                      <span>블러 강도</span>
                                      <span className="font-mono">
                                        {mask.blurPx ?? 24}px
                                      </span>
                                    </div>
                                    <Slider
                                      value={[mask.blurPx ?? 24]}
                                      min={4}
                                      max={64}
                                      step={2}
                                      onValueChange={(val) => {
                                        const v = Array.isArray(val) ? val[0] : (val as number)
                                        pushHistory('블러 마스크 강도', `mask-blur:${mask.id}`)
                                        setLastBlurPx(v)
                                        setVideoClips((prev) =>
                                          prev.map((c) =>
                                            c.id === selectedVideoClip.id
                                              ? {
                                                  ...c,
                                                  masks: (c.masks ?? []).map((m) =>
                                                    m.id === mask.id
                                                      ? { ...m, blurPx: v }
                                                      : m,
                                                  ),
                                                }
                                              : c,
                                          ),
                                        )
                                      }}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {ENABLE_AI_MUSIC_REMOVAL_UI && (
                    <div className="pt-2 border-t border-zinc-800/70 space-y-2.5">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-xs text-zinc-300 flex items-center gap-1">
                            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                            녹음된 음악 제거 (AI)
                          </Label>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={aiRemovalState.active}
                            className="h-7 text-[11px] border-emerald-600/50 text-emerald-300 hover:bg-emerald-950/50"
                            onClick={() =>
                              void handleRunAiMusicRemoval(selectedVideoClip)
                            }
                          >
                            {aiRemovalState.active &&
                            aiRemovalState.clipId === selectedVideoClip.id
                              ? '분석 중...'
                              : selectedVideoClip.aiCleanAudioUrl
                                ? 'AI 다시 분석'
                                : 'AI 분리 실행'}
                          </Button>
                        </div>

                        {aiRemovalState.active &&
                          aiRemovalState.clipId === selectedVideoClip.id && (
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] text-emerald-300">
                                <span className="truncate">
                                  {aiRemovalState.status}
                                </span>
                                <span className="font-mono">
                                  {aiRemovalState.progress}%
                                </span>
                              </div>
                              <Progress
                                value={aiRemovalState.progress}
                                className="h-1.5"
                              />
                            </div>
                          )}

                        {aiRemovalState.error &&
                          aiRemovalState.clipId === selectedVideoClip.id && (
                            <div className="space-y-1.5">
                              <p className="text-[11px] text-red-400">
                                {aiRemovalState.error}
                              </p>
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                className="h-6 text-[11px] border-zinc-700 text-zinc-300"
                                onClick={() => onnxInputRef.current?.click()}
                              >
                                모델 파일(.onnx) 직접 불러오기
                              </Button>
                            </div>
                          )}

                        {selectedVideoClip.aiCleanAudioUrl && (
                          <div className="space-y-2.5 rounded bg-emerald-950/30 border border-emerald-800/40 px-2.5 py-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-emerald-300">
                                AI 음성 분리 결과 적용
                              </span>
                              <Switch
                                checked={Boolean(selectedVideoClip.useAiCleanAudio)}
                                onCheckedChange={(checked) => {
                                  pushHistory(
                                    checked
                                      ? 'AI 음성 분리 적용'
                                      : 'AI 음성 분리 해제',
                                  )
                                  setVideoClips((prev) =>
                                    prev.map((c) =>
                                      c.id === selectedVideoClip.id
                                        ? { ...c, useAiCleanAudio: checked }
                                        : c,
                                    ),
                                  )
                                }}
                              />
                            </div>

                            {selectedVideoClip.useAiCleanAudio && (
                              <>
                                <div className="space-y-1">
                                  <div className="flex justify-between text-[11px] text-zinc-300">
                                    <span>바벨·충격음 보존</span>
                                    <span className="font-mono">
                                      {Math.round(
                                        (selectedVideoClip.aiTransientPreserve ??
                                          0.75) * 100,
                                      )}
                                      %
                                    </span>
                                  </div>
                                  <Slider
                                    min={0}
                                    max={1}
                                    step={0.05}
                                    value={[
                                      selectedVideoClip.aiTransientPreserve ??
                                        0.75,
                                    ]}
                                    onValueChange={(raw) => {
                                      const val = Array.isArray(raw)
                                        ? raw[0]
                                        : raw
                                      pushHistory(
                                        'AI 충격음 보존 조절',
                                        `ai-transient:${selectedVideoClip.assetId}`,
                                      )
                                      const asset =
                                        assets[selectedVideoClip.assetId]
                                      const remixed = asset
                                        ? remixAiSeparatedAudio(asset.url, {
                                            transientPreserve: val,
                                            ambienceBlend:
                                              selectedVideoClip.aiAmbienceBlend ??
                                              0,
                                          })
                                        : null
                                      setVideoClips((prev) =>
                                        prev.map((c) =>
                                          c.assetId ===
                                          selectedVideoClip.assetId
                                            ? {
                                                ...c,
                                                aiTransientPreserve: val,
                                                ...(remixed
                                                  ? { aiCleanAudioUrl: remixed }
                                                  : {}),
                                              }
                                            : c,
                                        ),
                                      )
                                    }}
                                  />
                                </div>

                                <div className="space-y-1">
                                  <div className="flex justify-between text-[11px] text-zinc-400">
                                    <span>원본 배경음 살짝 섞기</span>
                                    <span className="font-mono">
                                      {Math.round(
                                        (selectedVideoClip.aiAmbienceBlend ??
                                          0) * 100,
                                      )}
                                      %
                                    </span>
                                  </div>
                                  <Slider
                                    min={0}
                                    max={0.4}
                                    step={0.02}
                                    value={[
                                      selectedVideoClip.aiAmbienceBlend ?? 0,
                                    ]}
                                    onValueChange={(raw) => {
                                      const val = Array.isArray(raw)
                                        ? raw[0]
                                        : raw
                                      pushHistory(
                                        'AI 배경음 블렌드 조절',
                                        `ai-ambience:${selectedVideoClip.assetId}`,
                                      )
                                      const asset =
                                        assets[selectedVideoClip.assetId]
                                      const remixed = asset
                                        ? remixAiSeparatedAudio(asset.url, {
                                            transientPreserve:
                                              selectedVideoClip.aiTransientPreserve ??
                                              0.75,
                                            ambienceBlend: val,
                                          })
                                        : null
                                      setVideoClips((prev) =>
                                        prev.map((c) =>
                                          c.assetId ===
                                          selectedVideoClip.assetId
                                            ? {
                                                ...c,
                                                aiAmbienceBlend: val,
                                                ...(remixed
                                                  ? { aiCleanAudioUrl: remixed }
                                                  : {}),
                                              }
                                            : c,
                                        ),
                                      )
                                    }}
                                  />
                                </div>
                              </>
                            )}
                          </div>
                        )}
                        <p className="text-[11px] text-zinc-500">
                          브라우저 내 AI 모델(Kim_Vocal_2)로 녹음된 배경음악을
                          제거하고 사람 목소리만 추출합니다. (서버 비용 $0)
                        </p>
                      </div>
                    </div>
                    )}
                  </div>
                )}
              </div>

              {/* Stage-1 Out-of-Focus / Depth-of-Field effect */}
              <div className="pt-2 border-t border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-zinc-300 font-medium">
                    아웃포커싱 (심도 효과)
                  </Label>
                  <Switch
                    checked={Boolean(selectedVideoClip.outOfFocus?.enabled)}
                    onCheckedChange={(checked) => {
                      updateSelectedOutOfFocus({ enabled: checked }, true)
                      if (checked) {
                        setMaskDrawMode(null)
                        setFocusEditMode(true)
                      } else {
                        setFocusEditMode(false)
                      }
                    }}
                  />
                </div>
                {selectedVideoClip.outOfFocus?.enabled &&
                  (() => {
                    const oof = {
                      ...DEFAULT_OUT_OF_FOCUS,
                      ...selectedVideoClip.outOfFocus,
                    }
                    return (
                      <div className="space-y-2.5 rounded border border-zinc-800 bg-zinc-900/50 p-2.5">
                        <div className="space-y-1">
                          <span className="text-[11px] text-zinc-400">
                            초점 모양
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            {(
                              [
                                { key: 'radial', label: '원형 / 타원' },
                                { key: 'linear', label: '틸트시프트' },
                              ] as const
                            ).map((opt) => {
                              const active = oof.shape === opt.key
                              return (
                                <Button
                                  key={`oof-shape-${opt.key}`}
                                  type="button"
                                  size="xs"
                                  variant={active ? 'default' : 'outline'}
                                  className={`h-6 text-[11px] ${
                                    active
                                      ? 'bg-cyan-600 hover:bg-cyan-700 text-white'
                                      : 'border-zinc-700 text-zinc-300'
                                  }`}
                                  onClick={() =>
                                    updateSelectedOutOfFocus(
                                      { shape: opt.key },
                                      true,
                                    )
                                  }
                                >
                                  {opt.label}
                                </Button>
                              )
                            })}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant={focusEditMode ? 'default' : 'outline'}
                            className={`flex-1 h-7 text-[11px] ${
                              focusEditMode
                                ? 'bg-cyan-600 hover:bg-cyan-700 text-white'
                                : 'border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                            }`}
                            onClick={() => {
                              if (!focusEditMode) setMaskDrawMode(null)
                              setFocusEditMode((v) => !v)
                            }}
                          >
                            초점 위치 조정 ({Math.round(oof.centerX * 100)}% ·{' '}
                            {Math.round(oof.centerY * 100)}%)
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="h-7 px-2 text-[11px] border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                            onClick={() =>
                              updateSelectedOutOfFocus(
                                { centerX: 0.5, centerY: 0.5 },
                                true,
                              )
                            }
                          >
                            중앙
                          </Button>
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-zinc-400">
                            <span>블러 강도</span>
                            <span className="font-mono">{oof.blurPx}px</span>
                          </div>
                          <Slider
                            min={2}
                            max={48}
                            step={1}
                            value={[oof.blurPx]}
                            onValueChange={(raw) => {
                              const val = Array.isArray(raw) ? raw[0] : raw
                              updateSelectedOutOfFocus({ blurPx: val })
                            }}
                          />
                        </div>

                        {oof.shape === 'radial' ? (
                          <>
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] text-zinc-400">
                                <span>초점 가로 크기</span>
                                <span className="font-mono">
                                  {Math.round(oof.radiusX * 100)}%
                                </span>
                              </div>
                              <Slider
                                min={0.05}
                                max={0.85}
                                step={0.01}
                                value={[oof.radiusX]}
                                onValueChange={(raw) => {
                                  const val = Array.isArray(raw) ? raw[0] : raw
                                  updateSelectedOutOfFocus({ radiusX: val })
                                }}
                              />
                            </div>
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] text-zinc-400">
                                <span>초점 세로 크기</span>
                                <span className="font-mono">
                                  {Math.round(oof.radiusY * 100)}%
                                </span>
                              </div>
                              <Slider
                                min={0.05}
                                max={0.85}
                                step={0.01}
                                value={[oof.radiusY]}
                                onValueChange={(raw) => {
                                  const val = Array.isArray(raw) ? raw[0] : raw
                                  updateSelectedOutOfFocus({ radiusY: val })
                                }}
                              />
                            </div>
                          </>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex justify-between text-[11px] text-zinc-400">
                              <span>초점 폭</span>
                              <span className="font-mono">
                                {Math.round(oof.radiusY * 100)}%
                              </span>
                            </div>
                            <Slider
                              min={0.05}
                              max={0.6}
                              step={0.01}
                              value={[Math.min(0.6, oof.radiusY)]}
                              onValueChange={(raw) => {
                                const val = Array.isArray(raw) ? raw[0] : raw
                                updateSelectedOutOfFocus({ radiusY: val })
                              }}
                            />
                          </div>
                        )}

                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-zinc-400">
                            <span>경계 부드러움</span>
                            <span className="font-mono">
                              {Math.round(oof.feather * 100)}%
                            </span>
                          </div>
                          <Slider
                            min={0.05}
                            max={0.6}
                            step={0.01}
                            value={[oof.feather]}
                            onValueChange={(raw) => {
                              const val = Array.isArray(raw) ? raw[0] : raw
                              updateSelectedOutOfFocus({ feather: val })
                            }}
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-zinc-400">
                            <span>각도</span>
                            <span className="font-mono">{oof.rotationDeg}°</span>
                          </div>
                          <Slider
                            min={-90}
                            max={90}
                            step={1}
                            value={[oof.rotationDeg]}
                            onValueChange={(raw) => {
                              const val = Array.isArray(raw) ? raw[0] : raw
                              updateSelectedOutOfFocus({ rotationDeg: val })
                            }}
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-zinc-400">
                            <span>렌즈 비네팅</span>
                            <span className="font-mono">
                              {Math.round(oof.vignette * 100)}%
                            </span>
                          </div>
                          <Slider
                            min={0}
                            max={0.6}
                            step={0.02}
                            value={[oof.vignette]}
                            onValueChange={(raw) => {
                              const val = Array.isArray(raw) ? raw[0] : raw
                              updateSelectedOutOfFocus({ vignette: val })
                            }}
                          />
                        </div>

                        {videoClips.length > 1 && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="w-full h-7 text-[11px] border-cyan-700/60 text-cyan-300 hover:bg-cyan-950/40"
                            onClick={() => {
                              pushHistory('아웃포커싱 전체 클립 적용')
                              setVideoClips((prev) =>
                                prev.map((c) => ({
                                  ...c,
                                  outOfFocus: { ...oof },
                                })),
                              )
                            }}
                          >
                            전체 영상 클립에 동일 적용
                          </Button>
                        )}
                      </div>
                    )
                  })()}
              </div>
            </div>
          )}

          {/* Selected Caption / Dynamic Text Inspector */}
          {selectedTextClip && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3
                  className={`text-xs font-semibold uppercase tracking-wider ${
                    selectedTextClip.isDynamic
                      ? 'text-amber-400'
                      : selectedTextClip.isTimer
                        ? 'text-emerald-400'
                        : selectedTextClip.isCounter
                          ? 'text-cyan-400'
                          : 'text-violet-400'
                  }`}
                >
                  {selectedTextClip.defaultRole === 'title'
                    ? '타이틀 설정'
                    : selectedTextClip.defaultRole === 'bottom-caption'
                      ? '하단 캡션 설정'
                      : selectedTextClip.defaultRole === 'top-caption'
                        ? '상단 캡션 설정'
                        : selectedTextClip.isDynamic
                          ? '전체화면 텍스트 설정'
                          : selectedTextClip.isTimer
                            ? '타이머 초시계 설정'
                            : selectedTextClip.isCounter
                              ? '카운터 설정'
                              : '캡션 설정'}
                </h3>
                <div className="flex items-center gap-1">
                  {selectedTextClip.defaultRole === undefined && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={(selectedTextClip.layer ?? 0) <= 0}
                      className="h-6 px-1.5 text-[11px] border-zinc-700 text-zinc-300"
                      onClick={() => {
                        pushHistory('캡션 레이어 아래로')
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? { ...t, layer: Math.max(0, (t.layer ?? 0) - 1) }
                              : t,
                          ),
                        )
                      }}
                      title="아래 레이어로 이동"
                    >
                      -
                    </Button>
                  )}
                  <span className="text-[11px] font-mono text-violet-300 px-1">
                    {getTextLayerLabel(selectedTextClip.layer ?? 0)}
                  </span>
                  {selectedTextClip.defaultRole === undefined && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="h-6 px-1.5 text-[11px] border-zinc-700 text-zinc-300"
                      onClick={() => {
                        pushHistory('캡션 레이어 위로')
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? { ...t, layer: (t.layer ?? 0) + 1 }
                              : t,
                          ),
                        )
                      }}
                      title="위 레이어로 이동"
                    >
                      +
                    </Button>
                  )}
                </div>
              </div>

              {selectedTextClip.captionSegments &&
              selectedTextClip.captionSegments.length > 0 ? (
                (() => {
                  const segs = selectedTextClip.captionSegments
                  const safeSegIdx = Math.max(
                    0,
                    Math.min(segs.length - 1, activeCaptionSegIndex),
                  )
                  const activeSeg = segs[safeSegIdx]
                  const sBounds = getSegmentedCaptionBoundaries(
                    segs.length,
                    selectedTextClip.captionBoundaries,
                  )
                  const minGap = Math.min(
                    0.02,
                    0.05 / Math.max(0.2, selectedTextClip.duration),
                  )
                  const clipEnd =
                    selectedTextClip.timelineStart + selectedTextClip.duration
                  const canSplitHere =
                    playhead > selectedTextClip.timelineStart + 0.05 &&
                    playhead < clipEnd - 0.05 &&
                    !sBounds.some(
                      (b) =>
                        Math.abs(
                          b -
                            (playhead - selectedTextClip.timelineStart) /
                              Math.max(0.1, selectedTextClip.duration),
                        ) <
                        0.05 / Math.max(0.1, selectedTextClip.duration),
                    )
                  return (
                    <>
                      <PerCharColorEditor
                        key={`${selectedTextClip.id}:${safeSegIdx}`}
                        clip={{
                          ...selectedTextClip,
                          text: activeSeg.text,
                          charColors: activeSeg.charColors,
                        }}
                        onChange={(patch) => {
                          const keys = Object.keys(patch).sort().join(',')
                          const label = keys.includes('text')
                            ? `캡션 구간 ${safeSegIdx + 1} 내용 수정`
                            : `캡션 구간 ${safeSegIdx + 1} 색상 수정`
                          pushHistory(
                            label,
                            `text-seg-edit:${selectedTextClip.id}:${safeSegIdx}:${keys}`,
                          )
                          setTextClips((prev) =>
                            prev.map((t) => {
                              if (
                                t.id !== selectedTextClip.id ||
                                !t.captionSegments
                              ) {
                                return t
                              }
                              const nextSegments = t.captionSegments.map(
                                (seg, i) =>
                                  i === safeSegIdx
                                    ? {
                                        ...seg,
                                        ...(patch.text !== undefined
                                          ? { text: patch.text }
                                          : {}),
                                        ...(patch.charColors !== undefined
                                          ? { charColors: patch.charColors }
                                          : {}),
                                      }
                                    : seg,
                              )
                              const nextSummaryText =
                                nextSegments.find((s) => s.text.length > 0)
                                  ?.text ??
                                nextSegments[0]?.text ??
                                ''
                              return {
                                ...t,
                                ...(patch.defaultColor !== undefined
                                  ? { defaultColor: patch.defaultColor }
                                  : {}),
                                text: nextSummaryText,
                                captionSegments: nextSegments,
                              }
                            }),
                          )
                        }}
                      />

                      <div className="space-y-2.5 rounded-md border border-violet-800/50 bg-violet-950/20 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-[11px] text-violet-200">
                            캡션 구간 관리 (영상 클립 자동 맞춤)
                          </Label>
                          <span className="text-[10px] font-mono text-violet-300">
                            {safeSegIdx + 1} / {segs.length}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={!canSplitHere}
                            className="h-7 px-1.5 text-[11px] border-violet-600/60 bg-violet-950/40 hover:bg-violet-900/50 text-violet-200 disabled:opacity-45"
                            onClick={() => {
                              const splitRes = splitSegmentedCaptionAtTime(
                                selectedTextClip,
                                playhead,
                                videoClips,
                                () => nextId('cseg'),
                              )
                              if (!splitRes) return
                              pushHistory('캡션 구간 분리')
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id
                                    ? splitRes.clip
                                    : t,
                                ),
                              )
                              setActiveCaptionSegIndex(splitRes.newSegmentIndex)
                            }}
                            title="현재 플레이헤드 위치에서 구간을 분리합니다 (단축키: S)"
                          >
                            <Scissors className="w-3 h-3 mr-1" />
                            현재 위치 Split
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={videoClips.length === 0}
                            className="h-7 px-1.5 text-[11px] border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                            onClick={() => {
                              pushHistory('영상 클립 경계에 맞추기')
                              const titleEnd =
                                getTitleTransitionEndTime(textClips)
                              const realigned = realignSegmentedCaptionToVideos(
                                selectedTextClip,
                                videoClips,
                                titleEnd,
                                () => nextId('cseg'),
                              )
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id ? realigned : t,
                                ),
                              )
                              setActiveCaptionSegIndex(0)
                            }}
                            title="수동 분할/드래그를 초기화하고 아래 영상 클립 경계에 정확히 맞춥니다"
                          >
                            영상 클립에 맞추기
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={segs.length <= 1}
                            className="h-7 px-1.5 text-[11px] border-zinc-700 text-zinc-200 hover:bg-zinc-800 disabled:opacity-45"
                            onClick={() => {
                              const merged = mergeSegmentedCaptionSegment(
                                selectedTextClip,
                                safeSegIdx,
                              )
                              if (!merged) return
                              pushHistory('캡션 구간 합치기')
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id
                                    ? merged.clip
                                    : t,
                                ),
                              )
                              setActiveCaptionSegIndex(merged.nextSegmentIndex)
                            }}
                            title="선택된 구간을 인접 구간과 합칩니다"
                          >
                            현재 구간 합치기
                          </Button>
                        </div>

                        <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                          {segs.map((seg, idx) => {
                            const sB = idx === 0 ? 0 : sBounds[idx - 1]
                            const eB = idx === segs.length - 1 ? 1 : sBounds[idx]
                            const segStartTime =
                              selectedTextClip.timelineStart +
                              sB * selectedTextClip.duration
                            const segDurSec =
                              (eB - sB) * selectedTextClip.duration
                            const sliderMin =
                              (idx === 0 ? 0 : sBounds[idx - 1]) + minGap
                            const sliderMax =
                              (idx === sBounds.length - 1
                                ? 1
                                : sBounds[idx + 1]) - minGap
                            const isActive = idx === safeSegIdx

                            return (
                              <div
                                key={seg.id}
                                className={`space-y-1 rounded px-2 py-1 border transition-colors ${
                                  isActive
                                    ? 'bg-violet-950/50 border-violet-500/70'
                                    : 'bg-zinc-900/70 border-zinc-800/80'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="inline-flex min-w-6 items-center justify-center rounded bg-violet-500/20 px-1 py-0.5 font-mono text-[10px] font-semibold text-violet-300 shrink-0">
                                      #{idx + 1}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setIsPlaying(false)
                                        setPlayhead(segStartTime)
                                        setActiveCaptionSegIndex(idx)
                                      }}
                                      className="font-mono text-[10px] text-zinc-400 hover:text-violet-300 underline shrink-0"
                                      title="이 구간 시작 시점으로 이동"
                                    >
                                      {formatTimecode(segStartTime, DEFAULT_FPS)}
                                    </button>
                                    <span className="truncate text-[11px] text-zinc-200">
                                      {seg.text || '(빈 구간)'}
                                    </span>
                                  </div>
                                  <span className="font-mono text-[10px] text-zinc-300 shrink-0">
                                    {segDurSec.toFixed(2)}s
                                  </span>
                                </div>
                                {idx < sBounds.length && (
                                  <Slider
                                    min={sliderMin}
                                    max={Math.max(sliderMin + 0.001, sliderMax)}
                                    step={0.002}
                                    value={[sBounds[idx]]}
                                    onValueChange={(raw) => {
                                      const v = Array.isArray(raw) ? raw[0] : raw
                                      pushHistory(
                                        '캡션 구간 조절',
                                        `caption-bound:${selectedTextClip.id}:${idx}`,
                                      )
                                      const nextClip =
                                        moveSegmentedCaptionBoundary(
                                          selectedTextClip,
                                          idx,
                                          v,
                                          videoClips,
                                        )
                                      setTextClips((prev) =>
                                        prev.map((t) =>
                                          t.id === selectedTextClip.id
                                            ? nextClip
                                            : t,
                                        ),
                                      )
                                    }}
                                    className="**:data-[slot=slider-track]:h-1 **:data-[slot=slider-track]:bg-zinc-700 **:data-[slot=slider-range]:bg-violet-500"
                                  />
                                )}
                              </div>
                            )
                          })}
                        </div>
                        <p className="text-[10px] leading-relaxed text-zinc-400">
                          아래 영상 클립 추가·분리·트림 시 구간이 자동으로 동기화됩니다. 타임라인 세로 경계선을 드래그하거나 Split 버튼으로 수동 조정할 수 있습니다.
                        </p>
                      </div>
                    </>
                  )
                })()
              ) : (
                <PerCharColorEditor
                  clip={selectedTextClip}
                  onChange={(patch) => {
                    const keys = Object.keys(patch).sort().join(',')
                    const label = keys.includes('text')
                      ? '캡션 내용 수정'
                      : '캡션 색상 수정'
                    pushHistory(label, `text-edit:${selectedTextClip.id}:${keys}`)
                    setTextClips((prev) =>
                      prev.map((t) =>
                        t.id === selectedTextClip.id ? { ...t, ...patch } : t,
                      ),
                    )
                  }}
                />
              )}
              {selectedTextClip.isTimer && (
                <div className="space-y-2.5 rounded-md border border-emerald-800/50 bg-emerald-950/20 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-[11px] text-emerald-200">
                      타이머 종료 시간 (초)
                    </Label>
                    <span className="text-[11px] font-mono text-emerald-300">
                      {typeof selectedTextClip.timerEndSec === 'number'
                        ? `${formatStopwatchTime(selectedTextClip.timerEndSec)}에서 정지`
                        : '클립 끝까지'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      step={0.01}
                      placeholder="클립 끝까지"
                      value={selectedTextClip.timerEndSec ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim()
                        if (raw === '') {
                          pushHistory('타이머 종료 시간 해제')
                          setTextClips((prev) =>
                            prev.map((t) =>
                              t.id === selectedTextClip.id
                                ? { ...t, timerEndSec: undefined }
                                : t,
                            ),
                          )
                          return
                        }
                        const val = Number(raw)
                        if (!Number.isFinite(val)) return
                        pushHistory('타이머 종료 시간 입력', `timer-end:${selectedTextClip.id}`)
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? { ...t, timerEndSec: Math.max(0, val) }
                              : t,
                          ),
                        )
                      }}
                      className="h-8 bg-zinc-900 border-zinc-700 text-xs font-mono"
                    />
                  </div>
                  <Slider
                    min={0}
                    max={Math.max(0.1, selectedTextClip.duration)}
                    step={0.05}
                    value={[
                      Math.min(
                        selectedTextClip.duration,
                        selectedTextClip.timerEndSec ??
                          selectedTextClip.duration,
                      ),
                    ]}
                    onValueChange={(raw) => {
                      const val = Array.isArray(raw) ? raw[0] : raw
                      pushHistory('타이머 종료 시간 조절', `timer-end:${selectedTextClip.id}`)
                      setTextClips((prev) =>
                        prev.map((t) =>
                          t.id === selectedTextClip.id
                            ? { ...t, timerEndSec: Number(val.toFixed(2)) }
                            : t,
                        ),
                      )
                    }}
                  />
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={playhead < selectedTextClip.timelineStart}
                      onClick={() => {
                        pushHistory('타이머 종료 시간 지정')
                        const stopAt = Number(
                          Math.max(
                            0,
                            playhead - selectedTextClip.timelineStart,
                          ).toFixed(2),
                        )
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? { ...t, timerEndSec: stopAt }
                              : t,
                          ),
                        )
                      }}
                      className="flex-1 h-7 text-[11px] border-emerald-700/60 text-emerald-200 hover:bg-emerald-950/50"
                    >
                      현재 위치로 종료 지정
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={selectedTextClip.timerEndSec === undefined}
                      onClick={() => {
                        pushHistory('타이머 종료 시간 해제')
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? { ...t, timerEndSec: undefined }
                              : t,
                          ),
                        )
                      }}
                      className="h-7 px-2 text-[11px] text-zinc-400 hover:text-zinc-100"
                    >
                      해제
                    </Button>
                  </div>
                  <p className="text-[11px] leading-relaxed text-emerald-300/80">
                    종료 시간을 지정하면 해당 시간에서 타이머가 멈추고, 남은 클립 지속시간 동안 마지막 숫자가 유지됩니다. (&apos;00:00.00초&apos;처럼 앞뒤 텍스트 조합 가능)
                  </p>
                </div>
              )}

              {selectedTextClip.isCounter &&
                (() => {
                  const cStart = selectedTextClip.counterStart ?? 1
                  const cEnd = selectedTextClip.counterEnd ?? 5
                  const cValues = getCounterStepValues(cStart, cEnd)
                  const cBounds = getCounterBoundaries(
                    cStart,
                    cEnd,
                    selectedTextClip.counterBoundaries,
                  )
                  const stepCount = cValues.length
                  const maxMarkIdx = Math.max(0, stepCount - 2)
                  const activeMarkIdx = Math.min(counterMarkStep, maxMarkIdx)
                  const nextMarkValue =
                    cValues[activeMarkIdx + 1] ?? cValues[stepCount - 1]
                  const relNorm =
                    (playhead - selectedTextClip.timelineStart) /
                    Math.max(0.05, selectedTextClip.duration)
                  const canMarkAtPlayhead =
                    stepCount > 1 && relNorm > 0.005 && relNorm < 0.995
                  const minGap = Math.min(
                    0.02,
                    0.05 / Math.max(0.2, selectedTextClip.duration),
                  )
                  const currentStepEffect: CounterStepEffectType =
                    selectedTextClip.counterStepEffect ?? 'pop'

                  return (
                    <div className="space-y-3 rounded-md border border-cyan-800/50 bg-cyan-950/20 p-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[11px] text-cyan-200">
                            시작 숫자
                          </Label>
                          <Input
                            type="number"
                            step={1}
                            value={cStart}
                            onChange={(e) => {
                              const nextVal = Number(e.target.value)
                              if (!Number.isFinite(nextVal)) return
                              pushHistory('카운터 시작 숫자 변경', `counter-start:${selectedTextClip.id}`)
                              setCounterMarkStep(0)
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id
                                    ? {
                                        ...t,
                                        counterStart: Math.round(nextVal),
                                        counterBoundaries: undefined,
                                      }
                                    : t,
                                ),
                              )
                            }}
                            className="h-8 bg-zinc-900 border-zinc-700 text-xs font-mono"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-cyan-200">
                            종료 숫자
                          </Label>
                          <Input
                            type="number"
                            step={1}
                            value={cEnd}
                            onChange={(e) => {
                              const nextVal = Number(e.target.value)
                              if (!Number.isFinite(nextVal)) return
                              pushHistory('카운터 종료 숫자 변경', `counter-end:${selectedTextClip.id}`)
                              setCounterMarkStep(0)
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id
                                    ? {
                                        ...t,
                                        counterEnd: Math.round(nextVal),
                                        counterBoundaries: undefined,
                                      }
                                    : t,
                                ),
                              )
                            }}
                            className="h-8 bg-zinc-900 border-zinc-700 text-xs font-mono"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-zinc-400">
                            표시 포맷 ({'{n}'} 자리에 숫자 출력)
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { label: '{n}', fmt: '{n}' },
                              { label: '{n}회', fmt: '{n}회' },
                              { label: `{n}/${cEnd}`, fmt: `{n}/${cEnd}` },
                            ] as const
                          ).map((preset) => (
                            <Button
                              key={preset.label}
                              type="button"
                              size="xs"
                              variant={
                                selectedTextClip.text === preset.fmt
                                  ? 'default'
                                  : 'outline'
                              }
                              className={`h-6 text-[11px] font-mono ${
                                selectedTextClip.text === preset.fmt
                                  ? 'bg-cyan-600 hover:bg-cyan-700 text-white'
                                  : 'border-zinc-700 text-zinc-300'
                              }`}
                              onClick={() => {
                                pushHistory(`카운터 포맷 (${preset.label})`)
                                setTextClips((prev) =>
                                  prev.map((t) =>
                                    t.id === selectedTextClip.id
                                      ? { ...t, text: preset.fmt }
                                      : t,
                                  ),
                                )
                              }}
                            >
                              {preset.label}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-[11px] text-cyan-200">
                          숫자 변경 효과
                        </Label>
                        <div className="grid grid-cols-4 gap-1">
                          {(
                            [
                              { key: 'none', label: '없음' },
                              { key: 'pop', label: '팝' },
                              { key: 'slam', label: '슬램' },
                              { key: 'slide-up', label: '슬라이드' },
                              { key: 'flip-3d', label: '3D 플립' },
                              { key: 'blur-reveal', label: '블러' },
                              { key: 'tilt', label: '틸트' },
                            ] as const
                          ).map((fx) => {
                            const active = currentStepEffect === fx.key
                            return (
                              <Button
                                key={fx.key}
                                type="button"
                                size="xs"
                                variant={active ? 'default' : 'outline'}
                                className={`h-6 px-1 text-[11px] ${
                                  active
                                    ? 'bg-cyan-600 hover:bg-cyan-700 text-white'
                                    : 'border-zinc-700 text-zinc-300'
                                }`}
                                onClick={() => {
                                  pushHistory(`카운터 효과 (${fx.label})`)
                                  setTextClips((prev) =>
                                    prev.map((t) =>
                                      t.id === selectedTextClip.id
                                        ? { ...t, counterStepEffect: fx.key }
                                        : t,
                                    ),
                                  )
                                }}
                              >
                                {fx.label}
                              </Button>
                            )
                          })}
                        </div>
                      </div>

                      <div className="space-y-2 pt-1 border-t border-cyan-900/50">
                        <div className="flex items-center justify-between gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={!canMarkAtPlayhead}
                            className="h-7 flex-1 text-[11px] border-cyan-600/60 bg-cyan-950/50 hover:bg-cyan-900/60 text-cyan-200 disabled:opacity-45"
                            onClick={() => {
                              if (!canMarkAtPlayhead) return
                              pushHistory(`카운터 "${nextMarkValue}" 시점 찍기`)
                              const nextBounds =
                                setCounterBoundaryAndRedistributeRest(
                                  cBounds,
                                  activeMarkIdx,
                                  relNorm,
                                  minGap,
                                )
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id
                                    ? { ...t, counterBoundaries: nextBounds }
                                    : t,
                                ),
                              )
                              setCounterMarkStep((s) =>
                                Math.min(maxMarkIdx, s + 1),
                              )
                            }}
                            title="현재 플레이헤드 위치에서 다음 숫자로 전환되도록 맞춥니다"
                          >
                            플레이헤드에 &quot;{nextMarkValue}&quot; 찍기
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={stepCount <= 1 || !selectedTextClip.counterBoundaries}
                            className="h-7 px-2 text-[11px] border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                            onClick={() => {
                              pushHistory('카운터 구간 균등 분배')
                              setCounterMarkStep(0)
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id
                                    ? { ...t, counterBoundaries: undefined }
                                    : t,
                                ),
                              )
                            }}
                          >
                            균등 분배
                          </Button>
                        </div>

                        {stepCount > 1 && (
                          <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                            {cValues.map((val, idx) => {
                              const sB = idx === 0 ? 0 : cBounds[idx - 1]
                              const eB = idx === stepCount - 1 ? 1 : cBounds[idx]
                              const stepStartTime =
                                selectedTextClip.timelineStart +
                                sB * selectedTextClip.duration
                              const stepDurSec =
                                (eB - sB) * selectedTextClip.duration
                              const sliderMin =
                                (idx === 0 ? 0 : cBounds[idx - 1]) + minGap
                              const sliderMax =
                                (idx === cBounds.length - 1
                                  ? 1
                                  : cBounds[idx + 1]) - minGap

                              return (
                                <div
                                  key={`cstep-${idx}-${val}`}
                                  className="space-y-1 rounded bg-zinc-900/70 px-2 py-1 border border-zinc-800/80"
                                >
                                  <div className="flex items-center justify-between text-[11px]">
                                    <div className="flex items-center gap-1.5">
                                      <span className="inline-flex min-w-6 items-center justify-center rounded bg-cyan-500/20 px-1 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
                                        {val}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setIsPlaying(false)
                                          setPlayhead(stepStartTime)
                                          setCounterMarkStep(
                                            Math.min(maxMarkIdx, idx),
                                          )
                                        }}
                                        className="font-mono text-[10px] text-zinc-400 hover:text-cyan-300 underline"
                                        title="이 숫자 시작 시점으로 이동"
                                      >
                                        {formatTimecode(stepStartTime, DEFAULT_FPS)}
                                      </button>
                                    </div>
                                    <span className="font-mono text-[10px] text-zinc-300">
                                      {stepDurSec.toFixed(2)}초 유지
                                    </span>
                                  </div>
                                  {idx < cBounds.length && (
                                    <Slider
                                      min={sliderMin}
                                      max={Math.max(sliderMin + 0.001, sliderMax)}
                                      step={0.002}
                                      value={[cBounds[idx]]}
                                      onValueChange={(raw) => {
                                        const v = Array.isArray(raw) ? raw[0] : raw
                                        pushHistory(
                                          '카운터 구간 조절',
                                          `counter-bound:${selectedTextClip.id}:${idx}`,
                                        )
                                        const nextBounds = moveCounterBoundary(
                                          cBounds,
                                          idx,
                                          v,
                                          minGap,
                                        )
                                        setTextClips((prev) =>
                                          prev.map((t) =>
                                            t.id === selectedTextClip.id
                                              ? {
                                                  ...t,
                                                  counterBoundaries: nextBounds,
                                                }
                                              : t,
                                          ),
                                        )
                                      }}
                                      className="**:data-[slot=slider-track]:h-1 **:data-[slot=slider-track]:bg-zinc-700 **:data-[slot=slider-range]:bg-cyan-500"
                                    />
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                        <p className="text-[10px] leading-relaxed text-zinc-400">
                          타임라인 카운터 클립 안의 세로 경계선을 직접 드래그해도 유지 시간을 조절할 수 있습니다.
                        </p>
                      </div>
                    </div>
                  )
                })()}

              {selectedTextClip.defaultRole ? (
                <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-2 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">타이밍 자동 맞춤</span>
                    <span className="font-mono text-zinc-200">
                      {selectedTextClip.timelineStart.toFixed(2)}s ~{' '}
                      {(
                        selectedTextClip.timelineStart +
                        selectedTextClip.duration
                      ).toFixed(2)}
                      s ({selectedTextClip.duration.toFixed(2)}s)
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-500">
                    {selectedTextClip.defaultRole === 'title'
                      ? '0.00s ~ 전체 영상 끝 자동 맞춤'
                      : '타이틀 트랜지션 종료 ~ 전체 영상 끝 자동 맞춤'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] text-zinc-400">
                      시작 시간 (초)
                    </Label>
                    <Input
                      type="number"
                      step={0.1}
                      min={0}
                      value={Number(selectedTextClip.timelineStart.toFixed(2))}
                      onChange={(e) => {
                        pushHistory('캡션 시작 시간', `text-start:${selectedTextClip.id}`)
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? {
                                  ...t,
                                  timelineStart: Math.max(
                                    0,
                                    Number(e.target.value) || 0,
                                  ),
                                }
                              : t,
                          ),
                        )
                      }}
                      className="h-8 bg-zinc-900 border-zinc-700 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-zinc-400">
                      지속 시간 (초)
                    </Label>
                    <Input
                      type="number"
                      step={0.1}
                      min={0.2}
                      value={Number(selectedTextClip.duration.toFixed(2))}
                      onChange={(e) => {
                        pushHistory('캡션 지속 시간', `text-dur:${selectedTextClip.id}`)
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? {
                                  ...t,
                                  duration: Math.max(
                                    0.2,
                                    Number(e.target.value) || 0.2,
                                  ),
                                }
                              : t,
                          ),
                        )
                      }}
                      className="h-8 bg-zinc-900 border-zinc-700 text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs text-zinc-300">폰트</Label>
                <FontSelect
                  value={selectedTextClip.fontFamily ?? DEFAULT_FONT_ID}
                  onChange={(fontId) => {
                    pushHistory('캡션 폰트', `text-font:${selectedTextClip.id}`)
                    setTextClips((prev) =>
                      prev.map((t) =>
                        t.id === selectedTextClip.id
                          ? { ...t, fontFamily: fontId }
                          : t,
                      ),
                    )
                    void ensureFontLoaded(
                      fontId,
                      selectedTextClip.fontWeight,
                      selectedTextClip.text,
                    ).then(() => drawPreviewRef.current())
                  }}
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-zinc-300">
                  <span>글자 크기</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={12}
                      max={500}
                      step={1}
                      value={selectedTextClip.fontSize}
                      onChange={(e) => {
                        const raw = Number(e.target.value)
                        if (!Number.isFinite(raw)) return
                        const val = Math.max(12, Math.min(500, raw))
                        pushHistory('캡션 글자 크기', `text-size:${selectedTextClip.id}`)
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id
                              ? {
                                  ...t,
                                  fontSize: val,
                                  strokeWidth: Number((val * 0.1).toFixed(1)),
                                }
                              : t,
                          ),
                        )
                      }}
                      className="w-14 h-6 rounded bg-zinc-900 border border-zinc-700 px-1.5 text-right font-mono text-xs text-zinc-100 focus:border-violet-500 focus:outline-none"
                    />
                    <span className="text-[11px] text-zinc-500">px</span>
                  </div>
                </div>
                <Slider
                  min={12}
                  max={500}
                  step={2}
                  value={[Math.max(12, Math.min(500, selectedTextClip.fontSize))]}
                  onValueChange={(raw) => {
                    const val = Array.isArray(raw) ? raw[0] : raw
                    pushHistory('캡션 글자 크기', `text-size:${selectedTextClip.id}`)
                    setTextClips((prev) =>
                      prev.map((t) =>
                        t.id === selectedTextClip.id
                          ? {
                              ...t,
                              fontSize: val,
                              strokeWidth: Number((val * 0.1).toFixed(1)),
                            }
                          : t,
                      ),
                    )
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-300">가로 정렬</Label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { key: 'left', label: '왼쪽', x: 0.08 },
                        { key: 'center', label: '가운데', x: 0.5 },
                        {
                          key: 'right',
                          label: '오른쪽',
                          x: aspectRatio === '9:16' ? 0.86 : 0.92,
                        },
                      ] as const
                    ).map((opt) => {
                      const active = selectedTextClip.align === opt.key
                      return (
                        <Button
                          key={opt.key}
                          type="button"
                          size="xs"
                          variant={active ? 'default' : 'outline'}
                          className={`h-7 px-1 text-[11px] ${
                            active
                              ? 'bg-violet-600 hover:bg-violet-700 text-white'
                              : 'border-zinc-700 text-zinc-300'
                          }`}
                          onClick={() => {
                            pushHistory(`캡션 가로 정렬 (${opt.label})`)
                            setTextClips((prev) =>
                              prev.map((t) =>
                                t.id === selectedTextClip.id
                                  ? { ...t, align: opt.key, x: opt.x }
                                  : t,
                              ),
                            )
                          }}
                        >
                          {opt.label}
                        </Button>
                      )
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-300">세로 정렬</Label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        {
                          key: 'top',
                          label: '위',
                          y: aspectRatio === '9:16' ? 0.16 : 0.13,
                        },
                        { key: 'middle', label: '가운데', y: 0.5 },
                        {
                          key: 'bottom',
                          label: '아래',
                          y: aspectRatio === '9:16' ? 0.76 : 0.86,
                        },
                      ] as const
                    ).map((opt) => {
                      const active =
                        Math.abs(selectedTextClip.y - opt.y) < 0.03
                      return (
                        <Button
                          key={opt.key}
                          type="button"
                          size="xs"
                          variant={active ? 'default' : 'outline'}
                          className={`h-7 px-1 text-[11px] ${
                            active
                              ? 'bg-violet-600 hover:bg-violet-700 text-white'
                              : 'border-zinc-700 text-zinc-300'
                          }`}
                          onClick={() => {
                            pushHistory(`캡션 세로 정렬 (${opt.label})`)
                            setTextClips((prev) =>
                              prev.map((t) =>
                                t.id === selectedTextClip.id
                                  ? { ...t, y: opt.y }
                                  : t,
                              ),
                            )
                          }}
                        >
                          {opt.label}
                        </Button>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-zinc-300">
                  <span>세로 위치 (Y)</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={5}
                      max={95}
                      step={1}
                      value={Math.round(selectedTextClip.y * 100)}
                      onChange={(e) => {
                        const raw = Number(e.target.value)
                        if (!Number.isFinite(raw)) return
                        const val = Math.max(0.05, Math.min(0.95, raw / 100))
                        pushHistory('캡션 세로 위치', `text-y:${selectedTextClip.id}`)
                        setTextClips((prev) =>
                          prev.map((t) =>
                            t.id === selectedTextClip.id ? { ...t, y: val } : t,
                          ),
                        )
                      }}
                      className="w-14 h-6 rounded bg-zinc-900 border border-zinc-700 px-1.5 text-right font-mono text-xs text-zinc-100 focus:border-violet-500 focus:outline-none"
                    />
                    <span className="text-[11px] text-zinc-500">%</span>
                  </div>
                </div>
                <Slider
                  min={aspectRatio === '9:16' ? 0.15 : 0.11}
                  max={aspectRatio === '9:16' ? 0.77 : 0.89}
                  step={0.01}
                  value={[selectedTextClip.y]}
                  onValueChange={(raw) => {
                    const val = Array.isArray(raw) ? raw[0] : raw
                    pushHistory('캡션 세로 위치', `text-y:${selectedTextClip.id}`)
                    setTextClips((prev) =>
                      prev.map((t) =>
                        t.id === selectedTextClip.id ? { ...t, y: val } : t,
                      ),
                    )
                  }}
                />
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="text-bg-box"
                    checked={Boolean(selectedTextClip.backgroundColor)}
                    onCheckedChange={(checked) => {
                      pushHistory(checked ? '자막 배경 박스 켜기' : '자막 배경 박스 끄기')
                      setTextClips((prev) =>
                        prev.map((t) =>
                          t.id === selectedTextClip.id
                            ? {
                                ...t,
                                backgroundColor: checked
                                  ? 'rgba(0, 0, 0, 0.65)'
                                  : '',
                              }
                            : t,
                        ),
                      )
                    }}
                  />
                  <Label
                    htmlFor="text-bg-box"
                    className="text-xs text-zinc-300 cursor-pointer"
                  >
                    자막 배경 박스
                  </Label>
                </div>
                <label className="flex items-center gap-1.5 text-xs text-zinc-300">
                  외곽선
                  <input
                    type="color"
                    value={selectedTextClip.strokeColor}
                    onChange={(e) => {
                      pushHistory('캡션 외곽선 색상', `text-stroke:${selectedTextClip.id}`)
                      setTextClips((prev) =>
                        prev.map((t) =>
                          t.id === selectedTextClip.id
                            ? { ...t, strokeColor: e.target.value }
                            : t,
                        ),
                      )
                    }}
                    className="w-5 h-5 rounded bg-transparent cursor-pointer"
                  />
                </label>
              </div>

              {/* Transition Effect Controls (Dynamic Text / Caption) */}
              {(() => {
                const selectedTransition =
                  (selectedTextClip.transition as string) === 'blur-in'
                    ? 'blur-reveal'
                    : (selectedTextClip.transition ?? 'none')
                const needsAccentColor =
                  selectedTransition === 'marker-highlight' ||
                  selectedTransition === 'underline-draw' ||
                  selectedTransition === 'gradient-sweep'
                const defaultAccent =
                  selectedTransition === 'marker-highlight'
                    ? '#facc15'
                    : selectedTransition === 'underline-draw'
                      ? '#38bdf8'
                      : '#ffffff'
                const accentLabel =
                  selectedTransition === 'marker-highlight'
                    ? '형광펜 색상'
                    : selectedTransition === 'underline-draw'
                      ? '밑줄 색상'
                      : '스윕 빛 색상'
                const currentAccent =
                  selectedTextClip.transitionAccentColor || defaultAccent

                return (
                  <div className="pt-2 border-t border-zinc-800/80 space-y-2.5">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-zinc-300">트랜지션 효과</Label>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            { key: 'none', label: '없음' },
                            { key: 'shrink', label: '축소' },
                            { key: 'grow', label: '확대' },
                            { key: 'slide', label: '슬라이드' },
                            { key: 'pop', label: '팝' },
                            { key: 'slam', label: '슬램' },
                            { key: 'wipe', label: '와이프' },
                            { key: 'tracking', label: '자간' },
                            { key: 'tilt', label: '틸트' },
                            { key: 'typewriter', label: '타자기' },
                            { key: 'split-letters', label: '글자 분리' },
                            { key: 'gradient-sweep', label: '빛 스윕' },
                            { key: 'blur-reveal', label: '블러 리빌' },
                            { key: 'word-rotator', label: '단어 순환' },
                            { key: 'flip-3d', label: '3D 플립' },
                            { key: 'wave', label: '물결' },
                            { key: 'marker-highlight', label: '형광펜' },
                            { key: 'underline-draw', label: '밑줄' },
                            { key: 'number-counter', label: '숫자 카운트' },
                          ] as const
                        ).map((opt) => {
                          const active = selectedTransition === opt.key
                          return (
                            <Button
                              key={opt.key}
                              type="button"
                              size="xs"
                              variant={active ? 'default' : 'outline'}
                              className={`h-6 px-1 text-[11px] ${
                                active
                                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                  : 'border-zinc-700 text-zinc-300'
                              }`}
                              onClick={() => {
                                pushHistory(`텍스트 트랜지션 (${opt.label})`)
                                setTextClips((prev) =>
                                  prev.map((t) =>
                                    t.id === selectedTextClip.id
                                      ? {
                                          ...t,
                                          transition: opt.key,
                                          transitionDuration:
                                            t.transitionDuration ?? DEFAULT_TRANSITION_DURATION,
                                          transitionStartPos:
                                            t.transitionStartPos ??
                                            (t.isDynamic ? 'center' : undefined),
                                          transitionEndPos:
                                            t.transitionEndPos ??
                                            (t.isDynamic ? 'center' : undefined),
                                          transitionEndBehavior:
                                            t.transitionEndBehavior ?? 'stay',
                                        }
                                      : t,
                                  ),
                                )
                              }}
                            >
                              {opt.label}
                            </Button>
                          )
                        })}
                      </div>
                      {selectedTransition === 'word-rotator' && (
                        <p className="text-[11px] text-amber-300/90">
                          줄바꿈(Enter)으로 구분된 각 줄이 순서대로 순환합니다.
                        </p>
                      )}
                      {selectedTransition === 'number-counter' && (
                        <p className="text-[11px] text-amber-300/90">
                          텍스트 안의 숫자(예: 95lb, 1,250kcal)를 0부터 자동 카운트업합니다.
                        </p>
                      )}
                    </div>

                    {selectedTransition !== 'none' && (
                      <div className="space-y-2.5">
                        {needsAccentColor && (
                          <div className="flex items-center justify-between gap-2 rounded bg-zinc-900/70 px-2 py-1.5 border border-zinc-800">
                            <span className="text-xs text-zinc-300">
                              {accentLabel}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {[
                                '#facc15',
                                '#4ade80',
                                '#38bdf8',
                                '#f472b6',
                                '#fb923c',
                                '#ffffff',
                              ].map((swatch) => (
                                <button
                                  key={swatch}
                                  type="button"
                                  onClick={() => {
                                    pushHistory('트랜지션 강조 색상')
                                    setTextClips((prev) =>
                                      prev.map((t) =>
                                        t.id === selectedTextClip.id
                                          ? { ...t, transitionAccentColor: swatch }
                                          : t,
                                      ),
                                    )
                                  }}
                                  className={`w-4 h-4 rounded-full border ${
                                    currentAccent.toLowerCase() === swatch
                                      ? 'border-white ring-1 ring-amber-400 scale-110'
                                      : 'border-zinc-600'
                                  }`}
                                  style={{ backgroundColor: swatch }}
                                  title={swatch}
                                />
                              ))}
                              <input
                                type="color"
                                value={currentAccent}
                                onChange={(e) => {
                                  pushHistory('트랜지션 강조 색상', `text-accent:${selectedTextClip.id}`)
                                  setTextClips((prev) =>
                                    prev.map((t) =>
                                      t.id === selectedTextClip.id
                                        ? {
                                            ...t,
                                            transitionAccentColor: e.target.value,
                                          }
                                        : t,
                                    ),
                                  )
                                }}
                                className="w-5 h-5 rounded bg-transparent cursor-pointer"
                              />
                            </div>
                          </div>
                        )}

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs text-zinc-300">
                            <span>트랜지션 유지 시간</span>
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min={0.05}
                                max={5}
                                step={0.05}
                                value={Number(
                                  (
                                    selectedTextClip.transitionDuration ?? DEFAULT_TRANSITION_DURATION
                                  ).toFixed(2),
                                )}
                                onChange={(e) => {
                                  const raw = Number(e.target.value)
                                  if (!Number.isFinite(raw)) return
                                  const val = Math.max(0.05, Math.min(5, raw))
                                  pushHistory('트랜지션 유지 시간', `text-trans-dur:${selectedTextClip.id}`)
                                  setTextClips((prev) =>
                                    prev.map((t) =>
                                      t.id === selectedTextClip.id
                                        ? { ...t, transitionDuration: val }
                                        : t,
                                    ),
                                  )
                                }}
                                className="w-14 h-6 rounded bg-zinc-900 border border-zinc-700 px-1.5 text-right font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                              />
                              <span className="text-[11px] text-zinc-500">초</span>
                            </div>
                          </div>
                          <Slider
                            min={0.05}
                            max={3}
                            step={0.05}
                            value={[selectedTextClip.transitionDuration ?? DEFAULT_TRANSITION_DURATION]}
                            onValueChange={(raw) => {
                              const val = Array.isArray(raw) ? raw[0] : raw
                              pushHistory('트랜지션 유지 시간', `text-trans-dur:${selectedTextClip.id}`)
                              setTextClips((prev) =>
                                prev.map((t) =>
                                  t.id === selectedTextClip.id
                                    ? { ...t, transitionDuration: val }
                                    : t,
                                ),
                              )
                            }}
                          />
                        </div>

                        {/* 9-grid Start & End Positions inside Safe Zone */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <Label className="text-[11px] text-zinc-400">
                              트랜지션 이동 위치
                            </Label>
                            {!selectedTextClip.transitionStartPos &&
                            !selectedTextClip.transitionEndPos ? (
                              <span className="text-[10px] text-emerald-400">
                                현재 위치 유지 중
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  pushHistory('트랜지션 위치 유지 초기화')
                                  setTextClips((prev) =>
                                    prev.map((t) =>
                                      t.id === selectedTextClip.id
                                        ? {
                                            ...t,
                                            transitionStartPos: undefined,
                                            transitionEndPos: undefined,
                                          }
                                        : t,
                                    ),
                                  )
                                }}
                                className="text-[10px] text-sky-400 hover:text-sky-300 underline"
                              >
                                현재 위치 유지
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <Label className="text-[11px] text-zinc-400">
                                시작 위치 (세이프존)
                              </Label>
                              <div className="grid grid-cols-3 gap-1">
                                {NINE_GRID_POSITIONS.map((pos) => {
                                  const active =
                                    selectedTextClip.transitionStartPos ===
                                    pos.id
                                  return (
                                    <Button
                                      key={`start-${pos.id}`}
                                      type="button"
                                      size="xs"
                                      variant={active ? 'default' : 'outline'}
                                      className={`h-6 px-0 text-[10px] ${
                                        active
                                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                          : 'border-zinc-700 text-zinc-300'
                                      }`}
                                      onClick={() => {
                                        pushHistory(`트랜지션 시작 위치 (${pos.label})`)
                                        setTextClips((prev) =>
                                          prev.map((t) =>
                                            t.id === selectedTextClip.id
                                              ? {
                                                  ...t,
                                                  transitionStartPos: pos.id,
                                                }
                                              : t,
                                          ),
                                        )
                                      }}
                                    >
                                      {pos.label}
                                    </Button>
                                  )
                                })}
                              </div>
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px] text-zinc-400">
                                마지막 위치 (세이프존)
                              </Label>
                              <div className="grid grid-cols-3 gap-1">
                                {NINE_GRID_POSITIONS.map((pos) => {
                                  const active =
                                    selectedTextClip.transitionEndPos === pos.id
                                  return (
                                    <Button
                                      key={`end-${pos.id}`}
                                      type="button"
                                      size="xs"
                                      variant={active ? 'default' : 'outline'}
                                      className={`h-6 px-0 text-[10px] ${
                                        active
                                          ? 'bg-sky-600 hover:bg-sky-700 text-white'
                                          : 'border-zinc-700 text-zinc-300'
                                      }`}
                                      onClick={() => {
                                        pushHistory(`트랜지션 마지막 위치 (${pos.label})`)
                                        setTextClips((prev) =>
                                          prev.map((t) =>
                                            t.id === selectedTextClip.id
                                              ? {
                                                  ...t,
                                                  transitionEndPos: pos.id,
                                                }
                                              : t,
                                          ),
                                        )
                                      }}
                                    >
                                      {pos.label}
                                    </Button>
                                  )
                                })}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* End Behavior: Stay vs Fade-out */}
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-[11px] text-zinc-300">
                            트랜지션 종료 후
                          </Label>
                          <div className="grid grid-cols-2 gap-1">
                            {(
                              [
                                { key: 'stay', label: '그대로 유지' },
                                { key: 'fade-out', label: '페이드아웃' },
                              ] as const
                            ).map((opt) => {
                              const active =
                                (selectedTextClip.transitionEndBehavior ?? 'stay') ===
                                opt.key
                              return (
                                <Button
                                  key={opt.key}
                                  type="button"
                                  size="xs"
                                  variant={active ? 'default' : 'outline'}
                                  className={`h-6 px-2 text-[11px] ${
                                    active
                                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                      : 'border-zinc-700 text-zinc-300'
                                  }`}
                                  onClick={() => {
                                    pushHistory(`트랜지션 종료 후 (${opt.label})`)
                                    setTextClips((prev) =>
                                      prev.map((t) =>
                                        t.id === selectedTextClip.id
                                          ? { ...t, transitionEndBehavior: opt.key }
                                          : t,
                                      ),
                                    )
                                  }}
                                >
                                  {opt.label}
                                </Button>
                              )
                            })}
                          </div>
                        </div>

                        {(selectedTextClip.transitionEndBehavior ?? 'stay') ===
                          'fade-out' &&
                          (() => {
                            const transDur =
                              selectedTextClip.transitionDuration ??
                              DEFAULT_TRANSITION_DURATION
                            const curFadeStart =
                              selectedTextClip.fadeOutStart ?? 0
                            const curFadeDur =
                              selectedTextClip.fadeOutDuration ?? transDur
                            const isDefaultFade =
                              selectedTextClip.fadeOutStart === undefined &&
                              selectedTextClip.fadeOutDuration === undefined
                            const maxClipTime = Math.max(
                              selectedTextClip.duration,
                              transDur,
                              0.5,
                            )
                            return (
                              <div className="rounded-md border border-zinc-800 bg-zinc-900/60 p-2 space-y-2">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[11px] font-medium text-zinc-300">
                                    페이드아웃 타이밍
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        pushHistory('페이드아웃 기본 타이밍')
                                        setTextClips((prev) =>
                                          prev.map((t) =>
                                            t.id === selectedTextClip.id
                                              ? {
                                                  ...t,
                                                  fadeOutStart: undefined,
                                                  fadeOutDuration: undefined,
                                                }
                                              : t,
                                          ),
                                        )
                                      }}
                                      className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                        isDefaultFade
                                          ? 'border-amber-500/70 bg-amber-500/20 text-amber-200'
                                          : 'border-zinc-700 text-zinc-400 hover:text-zinc-200'
                                      }`}
                                      title="트랜지션 시작부터 트랜지션 시간만큼 페이드아웃 (기본값)"
                                    >
                                      트랜지션 시작(기본)
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        pushHistory('페이드아웃 트랜지션 후 타이밍')
                                        const nextDur = Number(
                                          Math.min(
                                            1,
                                            Math.max(
                                              0.2,
                                              selectedTextClip.duration -
                                                transDur,
                                            ),
                                          ).toFixed(2),
                                        )
                                        setTextClips((prev) =>
                                          prev.map((t) =>
                                            t.id === selectedTextClip.id
                                              ? {
                                                  ...t,
                                                  fadeOutStart: Number(
                                                    transDur.toFixed(2),
                                                  ),
                                                  fadeOutDuration: nextDur,
                                                }
                                              : t,
                                          ),
                                        )
                                      }}
                                      className="px-1.5 py-0.5 rounded text-[10px] border border-zinc-700 text-zinc-400 hover:text-zinc-200"
                                      title="트랜지션 종료 직후부터 페이드아웃"
                                    >
                                      트랜지션 후
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        pushHistory('페이드아웃 클립 끝 타이밍')
                                        const nextDur = Number(
                                          curFadeDur.toFixed(2),
                                        )
                                        const nextStart = Number(
                                          Math.max(
                                            0,
                                            selectedTextClip.duration - nextDur,
                                          ).toFixed(2),
                                        )
                                        setTextClips((prev) =>
                                          prev.map((t) =>
                                            t.id === selectedTextClip.id
                                              ? {
                                                  ...t,
                                                  fadeOutStart: nextStart,
                                                  fadeOutDuration: nextDur,
                                                }
                                              : t,
                                          ),
                                        )
                                      }}
                                      className="px-1.5 py-0.5 rounded text-[10px] border border-zinc-700 text-zinc-400 hover:text-zinc-200"
                                      title="클립 종료 시점에 맞춰 페이드아웃"
                                    >
                                      클립 끝
                                    </button>
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[11px] text-zinc-300">
                                    <span>페이드아웃 시작</span>
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="number"
                                        min={0}
                                        max={Math.max(
                                          selectedTextClip.duration,
                                          30,
                                        )}
                                        step={0.05}
                                        value={Number(curFadeStart.toFixed(2))}
                                        onChange={(e) => {
                                          const raw = Number(e.target.value)
                                          if (!Number.isFinite(raw)) return
                                          const val = Math.max(
                                            0,
                                            Math.min(
                                              Math.max(
                                                selectedTextClip.duration,
                                                30,
                                              ),
                                              raw,
                                            ),
                                          )
                                          pushHistory('페이드아웃 시작 시간', `fade-start:${selectedTextClip.id}`)
                                          setTextClips((prev) =>
                                            prev.map((t) =>
                                              t.id === selectedTextClip.id
                                                ? { ...t, fadeOutStart: val }
                                                : t,
                                            ),
                                          )
                                        }}
                                        className="w-14 h-6 rounded bg-zinc-900 border border-zinc-700 px-1.5 text-right font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                                      />
                                      <span className="text-[11px] text-zinc-500">
                                        초
                                      </span>
                                    </div>
                                  </div>
                                  <Slider
                                    min={0}
                                    max={maxClipTime}
                                    step={0.05}
                                    value={[
                                      Math.min(maxClipTime, curFadeStart),
                                    ]}
                                    onValueChange={(raw) => {
                                      const val = Array.isArray(raw)
                                        ? raw[0]
                                        : raw
                                      pushHistory('페이드아웃 시작 시간', `fade-start:${selectedTextClip.id}`)
                                      setTextClips((prev) =>
                                        prev.map((t) =>
                                          t.id === selectedTextClip.id
                                            ? { ...t, fadeOutStart: val }
                                            : t,
                                        ),
                                      )
                                    }}
                                  />
                                </div>

                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[11px] text-zinc-300">
                                    <span>듀레이션</span>
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="number"
                                        min={0.05}
                                        max={Math.max(
                                          selectedTextClip.duration,
                                          30,
                                        )}
                                        step={0.05}
                                        value={Number(curFadeDur.toFixed(2))}
                                        onChange={(e) => {
                                          const raw = Number(e.target.value)
                                          if (!Number.isFinite(raw)) return
                                          const val = Math.max(
                                            0.05,
                                            Math.min(
                                              Math.max(
                                                selectedTextClip.duration,
                                                30,
                                              ),
                                              raw,
                                            ),
                                          )
                                          pushHistory('페이드아웃 듀레이션', `fade-dur:${selectedTextClip.id}`)
                                          setTextClips((prev) =>
                                            prev.map((t) =>
                                              t.id === selectedTextClip.id
                                                ? {
                                                    ...t,
                                                    fadeOutDuration: val,
                                                  }
                                                : t,
                                            ),
                                          )
                                        }}
                                        className="w-14 h-6 rounded bg-zinc-900 border border-zinc-700 px-1.5 text-right font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                                      />
                                      <span className="text-[11px] text-zinc-500">
                                        초
                                      </span>
                                    </div>
                                  </div>
                                  <Slider
                                    min={0.05}
                                    max={Math.max(
                                      selectedTextClip.duration,
                                      transDur,
                                      3,
                                    )}
                                    step={0.05}
                                    value={[
                                      Math.min(
                                        Math.max(
                                          selectedTextClip.duration,
                                          transDur,
                                          3,
                                        ),
                                        curFadeDur,
                                      ),
                                    ]}
                                    onValueChange={(raw) => {
                                      const val = Array.isArray(raw)
                                        ? raw[0]
                                        : raw
                                      pushHistory('페이드아웃 듀레이션', `fade-dur:${selectedTextClip.id}`)
                                      setTextClips((prev) =>
                                        prev.map((t) =>
                                          t.id === selectedTextClip.id
                                            ? { ...t, fadeOutDuration: val }
                                            : t,
                                        ),
                                      )
                                    }}
                                  />
                                </div>

                                <p className="text-[10px] font-mono text-zinc-400">
                                  {curFadeStart.toFixed(2)}초 →{' '}
                                  {(curFadeStart + curFadeDur).toFixed(2)}초
                                  구간 페이드아웃
                                </p>
                              </div>
                            )
                          })()}
                      </div>
                    )}
                  </div>
                )
              })()}
            </div>
          )}

          {/* Music Settings (always shown when music exists or when music is selected) */}
          {musicClip && (
            <div className="space-y-3 pt-2 border-t border-zinc-800">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  배경 음악 (전체 영상 기준)
                </h3>
                <Switch
                  checked={musicClip.enabled}
                  onCheckedChange={(checked) => {
                    pushHistory(checked ? '배경 음악 활성화' : '배경 음악 비활성화')
                    setMusicClip((prev) =>
                      prev ? { ...prev, enabled: checked } : prev,
                    )
                  }}
                />
              </div>
              <p className="text-xs text-zinc-400 truncate">{musicClip.name}</p>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-300">
                    Fade-in (초)
                  </Label>
                  <Input
                    type="number"
                    step={0.5}
                    min={0}
                    max={15}
                    value={musicClip.fadeInSec}
                    onChange={(e) => {
                      pushHistory('배경 음악 페이드인', 'music-fadein')
                      setMusicClip((prev) =>
                        prev
                          ? {
                              ...prev,
                              fadeInSec: Math.max(
                                0,
                                Number(e.target.value) || 0,
                              ),
                            }
                          : prev,
                      )
                    }}
                    className="h-8 bg-zinc-900 border-zinc-700 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-zinc-300">
                    Fade-out (초)
                  </Label>
                  <Input
                    type="number"
                    step={0.5}
                    min={0}
                    max={15}
                    value={musicClip.fadeOutSec}
                    onChange={(e) => {
                      pushHistory('배경 음악 페이드아웃', 'music-fadeout')
                      setMusicClip((prev) =>
                        prev
                          ? {
                              ...prev,
                              fadeOutSec: Math.max(
                                0,
                                Number(e.target.value) || 0,
                              ),
                            }
                          : prev,
                      )
                    }}
                    className="h-8 bg-zinc-900 border-zinc-700 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs text-zinc-300">
                  <span>음악 볼륨</span>
                  <span className="font-mono">
                    {Math.round(musicClip.volume * 100)}%
                  </span>
                </div>
                <Slider
                  min={0}
                  max={1}
                  step={0.05}
                  value={[musicClip.volume]}
                  onValueChange={(raw) => {
                    const val = Array.isArray(raw) ? raw[0] : raw
                    pushHistory('배경 음악 볼륨', 'music-volume')
                    setMusicClip((prev) =>
                      prev ? { ...prev, volume: val } : prev,
                    )
                  }}
                />
              </div>

              <div className="flex items-center gap-2">
                <Checkbox
                  id="music-loop"
                  checked={musicClip.loop}
                  onCheckedChange={(checked) => {
                    pushHistory(
                      checked ? '배경 음악 반복 켜기' : '배경 음악 반복 끄기',
                    )
                    setMusicClip((prev) =>
                      prev ? { ...prev, loop: Boolean(checked) } : prev,
                    )
                  }}
                />
                <Label
                  htmlFor="music-loop"
                  className="text-xs text-zinc-300 cursor-pointer"
                >
                  전체 영상 길이에 맞춰 반복
                </Label>
              </div>
            </div>
          )}

          {multiSelection.videoIds.length + multiSelection.textIds.length <= 1 &&
            !selectedVideoClip &&
            !selectedTextClip &&
            !musicClip && (
              <div className="text-xs text-zinc-500 space-y-2 py-8 text-center">
                <p className="text-zinc-400 font-medium">
                  선택된 클립이 없습니다
                </p>
                <p className="text-[11px] leading-relaxed">
                  타임라인에서 비디오, 캡션 또는 배경 음악 클립을 클릭하면 여기에서
                  세부 속성을 편집할 수 있습니다.
                </p>
              </div>
            )}
            </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom: Multi-track Timeline */}
      <div data-guide="timeline" className="w-full min-w-0 shrink-0">
        <Timeline
        collapsed={timelineCollapsed}
        onToggleCollapse={() => setTimelineCollapsed((c) => !c)}
        playhead={playhead}
        totalDuration={totalDuration}
        pxPerSec={pxPerSec}
        onPxPerSecChange={setPxPerSec}
        onSeek={(t) => {
          setIsPlaying(false)
          setPlayhead(t)
        }}
        videoClips={videoClips}
        textClips={textClips}
        musicClip={musicClip}
        assets={assets}
        selection={selection}
        multiSelection={multiSelection}
        onSelect={(target) => {
          setMultiSelection({ videoIds: [], textIds: [] })
          setSelection(target)
        }}
        onToggleMultiSelect={handleToggleMultiSelect}
        onMarqueeSelect={handleMarqueeSelect}
        onMoveMultiClips={handleMoveMultiClips}
        onTrimLeft={handleTrimLeft}
        onTrimRight={handleTrimRight}
        onSplit={handleSplit}
        extractStart={extractStart}
        onToggleExtract={handleToggleExtract}
        onCancelExtract={() => setExtractStart(null)}
        onRemoveGaps={handleRemoveGaps}
        onAddText={handleAddText}
        onAddDynamicText={handleAddDynamicText}
        onAddTimerText={handleAddTimerText}
        onAddCounterText={handleAddCounterText}
        onUpdateCounterBoundaries={(id, nextBoundaries) =>
          setTextClips((prev) =>
            prev.map((t) =>
              t.id === id ? { ...t, counterBoundaries: nextBoundaries } : t,
            ),
          )
        }
        activeCaptionSegment={
          selectedTextId
            ? { clipId: selectedTextId, segmentIndex: activeCaptionSegIndex }
            : null
        }
        onSelectCaptionSegment={(clipId, segmentIndex, seekToSec) => {
          setMultiSelection({ videoIds: [], textIds: [] })
          setSelection({ kind: 'text', id: clipId })
          setActiveCaptionSegIndex(segmentIndex)
          if (seekToSec !== undefined) {
            setIsPlaying(false)
            setPlayhead(seekToSec)
          }
        }}
        onUpdateCaptionBoundary={(clipId, boundaryIndex, nextNorm) =>
          setTextClips((prev) =>
            prev.map((t) =>
              t.id === clipId
                ? moveSegmentedCaptionBoundary(
                    t,
                    boundaryIndex,
                    nextNorm,
                    videoClips,
                  )
                : t,
            ),
          )
        }
        onSelectVideoTransitionSeam={(nextClipId, cutTime) => {
          setMultiSelection({ videoIds: [], textIds: [] })
          setSelection({ kind: 'video', id: nextClipId })
          setIsPlaying(false)
          setPlayhead(cutTime + 0.05)
          requestAnimationFrame(() => {
            videoTransitionSectionRef.current?.scrollIntoView({
              behavior: 'smooth',
              block: 'nearest',
            })
          })
        }}
        onDeleteSelected={handleDeleteSelected}
        onBeginDrag={(label) => pushHistory(label ?? '타임라인 편집')}
        onMoveVideoClip={(id, nextStart) =>
          setVideoClips((prev) =>
            prev.map((c) =>
              c.id === id ? { ...c, timelineStart: nextStart } : c,
            ),
          )
        }
        onMoveTextClip={(id, nextStart, nextLayer) =>
          setTextClips((prev) =>
            prev.map((t) =>
              t.id === id
                ? {
                    ...t,
                    timelineStart: nextStart,
                    ...(nextLayer !== undefined ? { layer: nextLayer } : {}),
                  }
                : t,
            ),
          )
        }
        onResizeVideoClip={(id, nextStart, nextDuration, nextSourceStart) =>
          setVideoClips((prev) =>
            prev.map((c) =>
              c.id === id
                ? {
                    ...c,
                    timelineStart: nextStart,
                    duration: nextDuration,
                    sourceStart: nextSourceStart,
                  }
                : c,
            ),
          )
        }
        onResizeTextClip={(id, nextStart, nextDuration) =>
          setTextClips((prev) =>
            prev.map((t) =>
              t.id === id
                ? { ...t, timelineStart: nextStart, duration: nextDuration }
                : t,
            ),
          )
        }
        onDuplicateVideoClip={handleDuplicateVideoClip}
        onDuplicateTextClip={handleDuplicateTextClip}
        onToggleTrackSelect={(kind, layer) => {
          if (kind === 'video') {
            const allIds = videoClips.map((c) => c.id)
            const allSelected =
              allIds.length > 0 &&
              allIds.every((id) => multiSelection.videoIds.includes(id))
            if (allSelected) {
              setMultiSelection((prev) => ({ ...prev, videoIds: [] }))
              setSelection(null)
            } else {
              setMultiSelection({ videoIds: allIds, textIds: [] })
              setSelection(
                allIds.length === 1 ? { kind: 'video', id: allIds[0] } : null,
              )
            }
          } else if (kind === 'text') {
            const layerIds = textClips
              .filter((t) => (t.layer ?? 0) === (layer ?? 0))
              .map((t) => t.id)
            const allSelected =
              layerIds.length > 0 &&
              layerIds.every((id) => multiSelection.textIds.includes(id))
            if (allSelected) {
              setMultiSelection((prev) => ({
                ...prev,
                textIds: prev.textIds.filter((id) => !layerIds.includes(id)),
              }))
              setSelection(null)
            } else {
              setMultiSelection({ videoIds: [], textIds: layerIds })
              setSelection(
                layerIds.length === 1 ? { kind: 'text', id: layerIds[0] } : null,
              )
            }
          } else if (kind === 'music' && musicClip) {
            setMultiSelection({ videoIds: [], textIds: [] })
            setSelection((prev) =>
              prev?.kind === 'music' && prev.id === musicClip.id
                ? null
                : { kind: 'music', id: musicClip.id },
            )
          }
        }}
        videoTrackHidden={videoTrackHidden}
        hiddenCaptionLayers={hiddenCaptionLayers}
        musicTrackMuted={musicTrackMuted}
        videoTrackLocked={videoTrackLocked}
        lockedCaptionLayers={lockedCaptionLayers}
        musicTrackLocked={musicTrackLocked}
        onToggleVideoTrackHidden={() => setVideoTrackHidden((v) => !v)}
        onToggleCaptionLayerHidden={(layer) =>
          setHiddenCaptionLayers((prev) =>
            prev.includes(layer)
              ? prev.filter((l) => l !== layer)
              : [...prev, layer],
          )
        }
        onToggleMusicTrackMuted={() => setMusicTrackMuted((m) => !m)}
        onToggleVideoTrackLocked={() => {
          setVideoTrackLocked((locked) => {
            const next = !locked
            if (next) {
              setMultiSelection((prev) => ({ ...prev, videoIds: [] }))
              setSelection((prev) => (prev?.kind === 'video' ? null : prev))
            }
            return next
          })
        }}
        onToggleCaptionLayerLocked={(layer) => {
          setLockedCaptionLayers((prev) => {
            const nextLocked = !prev.includes(layer)
            if (nextLocked) {
              const lockedIds = new Set(
                textClips
                  .filter((t) => (t.layer ?? 0) === layer)
                  .map((t) => t.id),
              )
              setMultiSelection((m) => ({
                ...m,
                textIds: m.textIds.filter((id) => !lockedIds.has(id)),
              }))
              setSelection((s) =>
                s?.kind === 'text' && lockedIds.has(s.id) ? null : s,
              )
              return [...prev, layer]
            }
            return prev.filter((l) => l !== layer)
          })
        }}
        onToggleMusicTrackLocked={() => {
          setMusicTrackLocked((locked) => {
            const next = !locked
            if (next) {
              setSelection((prev) => (prev?.kind === 'music' ? null : prev))
            }
            return next
          })
        }}
        audioDb={audioDb}
      />
      </div>

      {/* Thumbnail Generator Modal */}
      <ThumbnailDialog
        open={thumbnailOpen}
        onOpenChange={setThumbnailOpen}
        aspectRatio={aspectRatio}
        playhead={playhead}
        videoElement={videoElRef.current}
        videoClip={activeVideoClip}
        activeTexts={activeTextClips}
        videoTransition={
          activeVideoTransition
            ? {
                type: activeVideoTransition.type,
                progress: activeVideoTransition.progress,
                outgoingFrame:
                  activeVideoTransition.type !== 'fade' &&
                  activeVideoTransition.outgoingClip &&
                  activeVideoTransition.outgoingSourceTime !== null
                    ? (outgoingFramesRef.current.get(
                        getOutgoingTransitionCacheKey(
                          activeVideoTransition.outgoingClip,
                          activeVideoTransition.outgoingSourceTime,
                          aspectRatio,
                        ),
                      ) ?? null)
                    : null,
              }
            : null
        }
        workspaceDirHandle={workspaceDirHandle}
        projectFileHandle={projectFileHandleRef.current}
        projectBaseName={projectBaseName}
      />

      {/* Welcome / Project Setup Dialog */}
      <Dialog open={welcomeOpen} onOpenChange={setWelcomeOpen}>
        <DialogContent className="sm:max-w-[520px] bg-zinc-950 border-zinc-800 text-zinc-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Film className="w-5 h-5 text-sky-400" />
              KrembleCut 시작하기
            </DialogTitle>
            <DialogDescription className="text-zinc-400 text-xs">
              새 프로젝트의 작업 폴더와 파일 이름을 설정하거나, 화면 구성
              가이드를 먼저 살펴보세요.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 pt-1">
            <div className="rounded-lg border border-sky-800/50 bg-sky-950/20 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-sky-300">
                <FolderPlus className="w-4 h-4" />
                새 프로젝트 시작
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-zinc-300">
                  프로젝트 파일 이름
                </Label>
                <div className="flex items-center gap-1.5">
                  <Input
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder="예: 261206_kremble"
                    className="h-8 flex-1 bg-zinc-900 border-zinc-700 text-xs"
                  />
                  <span className="shrink-0 font-mono text-xs text-zinc-400">
                    .json
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-zinc-400">
                폴더를 선택하면 해당 폴더가 작업 폴더로 지정되며, 프로젝트
                파일(5분마다 자동 저장)·내보낸 MP4·썸네일이 모두 작업 폴더에
                바로 저장됩니다.
              </p>
              <Button
                type="button"
                className="w-full bg-sky-500 hover:bg-sky-600 text-white text-xs"
                onClick={() => void handleStartNewProject()}
              >
                <FolderPlus className="w-3.5 h-3.5 mr-1.5" />
                작업 폴더 선택하고 새 프로젝트 시작
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                variant="outline"
                className="h-10 border-zinc-700 bg-zinc-900/70 hover:bg-zinc-800 text-zinc-200 text-xs"
                onClick={() => {
                  setWelcomeOpen(false)
                  setGuideOpen(true)
                }}
              >
                <BookOpen className="w-4 h-4 mr-1.5 text-amber-400" />
                사용 가이드 보기
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-10 border-zinc-700 bg-zinc-900/70 hover:bg-zinc-800 text-zinc-300 text-xs"
                onClick={() => {
                  setWelcomeOpen(false)
                  void handleOpenProjectWithPicker()
                }}
              >
                <FolderOpen className="w-4 h-4 mr-1.5 text-emerald-400" />
                기존 프로젝트 열기
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Interactive Visual Guide Overlay */}
      <VisualGuideOverlay
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onStartNewProject={() => setWelcomeOpen(true)}
        onStepChange={handleGuideStepChange}
      />

      {/* Unsaved Changes Confirmation Dialog */}
      <Dialog
        open={unsavedConfirm !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !unsavedSaving) {
            setUnsavedConfirm(null)
          }
        }}
      >
        <DialogContent
          showCloseButton={!unsavedSaving}
          className="sm:max-w-[440px] bg-zinc-950 border-zinc-800 text-zinc-100"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-amber-300">
              <Save className="w-4 h-4" />
              {unsavedConfirm?.title ?? '저장하지 않은 변경 사항'}
            </DialogTitle>
            <DialogDescription className="text-zinc-400 text-xs leading-relaxed">
              {unsavedConfirm?.description}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={unsavedSaving}
              className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
              onClick={() => setUnsavedConfirm(null)}
            >
              취소
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={unsavedSaving}
              className="border-amber-600/60 text-amber-300 hover:bg-amber-950/40"
              onClick={() => {
                const action = unsavedConfirm?.onProceed
                setUnsavedConfirm(null)
                if (action) void action()
              }}
            >
              저장하지 않고 {unsavedConfirm?.proceedLabel ?? '진행'}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={unsavedSaving}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={async () => {
                const action = unsavedConfirm?.onProceed
                setUnsavedSaving(true)
                try {
                  const ok = await handleSaveProject(false)
                  if (!ok) return
                  setUnsavedConfirm(null)
                  if (action) void action()
                } finally {
                  setUnsavedSaving(false)
                }
              }}
            >
              <Save className="w-3.5 h-3.5 mr-1" />
              {unsavedSaving ? '저장 중...' : '저장 후 진행'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* FHD Export Setup & Blocking Progress Dialog */}
      <Dialog
        open={exportState.open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && exportState.active) return
          setExportState((prev) => ({
            ...prev,
            open: nextOpen,
            error: nextOpen ? prev.error : null,
          }))
        }}
      >
        <DialogContent
          showCloseButton={!exportState.active}
          className="sm:max-w-[440px] bg-zinc-950 border-zinc-800 text-zinc-100"
        >
          {(() => {
            const dialogRatio = exportState.targetRatio ?? aspectRatio
            const hasActiveBgm = Boolean(
              musicClip &&
                musicClip.enabled &&
                !musicTrackMuted &&
                musicClip.volume > 0,
            )
            return (
              <>
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-base">
                    <Download className="w-4 h-4 text-emerald-400" />
                    FHD 내보내기
                  </DialogTitle>
                  <DialogDescription className="text-zinc-400 text-xs">
                    {exportState.phase === 'setup'
                      ? '내보내기 옵션을 확인한 뒤 시작하세요.'
                      : exportState.active
                        ? '내보내기가 진행 중입니다. 완료 후 다이얼로그를 닫을 때까지 편집할 수 없습니다.'
                        : exportState.error
                          ? '내보내기 중 오류가 발생했습니다.'
                          : '내보내기 작업이 종료되었습니다. 닫기를 누르면 편집을 계속할 수 있습니다.'}
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-3 py-1">
                  {exportState.phase === 'setup' ? (
                    <>
                      <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs flex items-center justify-between text-zinc-300">
                        <span>{CANVAS_PRESETS[dialogRatio].label}</span>
                        <span className="font-mono text-zinc-400">
                          {DEFAULT_FPS}fps ·{' '}
                          {formatTimecode(totalDuration, DEFAULT_FPS)}
                        </span>
                      </div>

                      <div className="rounded-md border border-zinc-800 bg-zinc-900/60 p-3 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <Checkbox
                            id="export-also-without-bgm"
                            checked={
                              exportState.alsoWithoutBgm && hasActiveBgm
                            }
                            disabled={!hasActiveBgm}
                            onCheckedChange={(checked) =>
                              setExportState((prev) => ({
                                ...prev,
                                alsoWithoutBgm: Boolean(checked),
                              }))
                            }
                            className="mt-0.5"
                          />
                          <div className="space-y-1 flex-1 min-w-0">
                            <Label
                              htmlFor="export-also-without-bgm"
                              className={`text-xs font-medium ${
                                hasActiveBgm
                                  ? 'text-zinc-100 cursor-pointer'
                                  : 'text-zinc-500 cursor-not-allowed'
                              }`}
                            >
                              배경 음악 제거 버전도 함께 내보내기
                            </Label>
                            <p className="text-[11px] text-zinc-400 leading-relaxed">
                              {hasActiveBgm
                                ? '비디오 인코딩을 한 번만 수행하므로 속도 저하 없이 두 파일을 동시에 생성합니다.'
                                : '현재 활성화된 배경 음악이 없습니다.'}
                            </p>
                          </div>
                        </div>
                        <div className="pt-1 border-t border-zinc-800/80 text-[11px] font-mono text-zinc-400 space-y-0.5">
                          <div className="truncate text-zinc-300">
                            • {projectBaseName}.mp4
                          </div>
                          {exportState.alsoWithoutBgm && hasActiveBgm && (
                            <div className="truncate text-emerald-300">
                              • {projectBaseName}_without_bgm.mp4
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : exportState.error ? (
                    <div className="rounded-md border border-rose-800/60 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
                      {exportState.error}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-zinc-300">
                        <span className="truncate pr-2">
                          {exportState.status || '준비 중...'}
                        </span>
                        <span className="font-mono shrink-0 text-emerald-300">
                          {Math.round(exportState.progress * 100)}%
                        </span>
                      </div>
                      <Progress
                        value={exportState.progress * 100}
                        className="h-2.5"
                      />
                    </div>
                  )}
                </div>

                <DialogFooter>
                  {exportState.phase === 'setup' ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                        onClick={() =>
                          setExportState((prev) => ({
                            ...prev,
                            open: false,
                            error: null,
                          }))
                        }
                      >
                        취소
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={() => void handleExport()}
                      >
                        <Download className="w-3.5 h-3.5 mr-1" />
                        내보내기 시작
                      </Button>
                    </>
                  ) : exportState.active ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                      onClick={() => {
                        setExportState((prev) => ({
                          ...prev,
                          status: '취소 중...',
                        }))
                        exportAbortRef.current?.abort()
                      }}
                    >
                      <X className="w-3.5 h-3.5 mr-1" />
                      취소
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() =>
                        setExportState((prev) => ({
                          ...prev,
                          open: false,
                          error: null,
                        }))
                      }
                    >
                      닫기
                    </Button>
                  )}
                </DialogFooter>
              </>
            )
          })()}
        </DialogContent>
      </Dialog>
    </div>
  )
}
