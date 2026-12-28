import { useEffect, useRef, useState } from 'react'
import { Download, Image as ImageIcon, Pipette, X } from 'lucide-react'
import { FontSelect } from '#/components/editor/FontSelect'
import { PerCharColorEditor } from '#/components/editor/PerCharColorEditor'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Label } from '#/components/ui/label'
import { Slider } from '#/components/ui/slider'
import { DEFAULT_FONT_ID, ensureTextClipsFontsLoaded } from '#/editor/fonts'
import { saveBlobWithPicker, saveFileInDirectory } from '#/editor/projectStorage'
import {
  renderThumbnailFrame,
  sampleVideoFrameColorHex,
  type VideoTransitionRenderInput,
} from '#/editor/render'
import {
  CANVAS_PRESETS,
  type AspectRatio,
  type NineGridPosition,
  type TextClip,
  type ThumbnailOptions,
  type VideoClip,
} from '#/editor/types'

const GRID_POSITIONS: { id: NineGridPosition; label: string }[] = [
  { id: 'top-left', label: '좌상' },
  { id: 'top-center', label: '상' },
  { id: 'top-right', label: '우상' },
  { id: 'middle-left', label: '좌' },
  { id: 'center', label: '중앙' },
  { id: 'middle-right', label: '우' },
  { id: 'bottom-left', label: '좌하' },
  { id: 'bottom-center', label: '하' },
  { id: 'bottom-right', label: '우하' },
]

interface ThumbnailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  aspectRatio: AspectRatio
  playhead: number
  videoElement: HTMLVideoElement | null
  videoClip: VideoClip | null
  activeTexts: TextClip[]
  videoTransition?: VideoTransitionRenderInput | null
  workspaceDirHandle?: FileSystemDirectoryHandle | null
  projectFileHandle?: FileSystemFileHandle | null
  projectBaseName?: string
}

const THUMB_PREFS_KEY = 'myopencut.thumbnail.prefs.v3'

export function ThumbnailDialog({
  open,
  onOpenChange,
  aspectRatio,
  playhead,
  videoElement,
  videoClip,
  activeTexts,
  videoTransition = null,
  workspaceDirHandle = null,
  projectFileHandle = null,
  projectBaseName = 'kremble',
}: ThumbnailDialogProps) {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)
  const [showSafeZone, setShowSafeZone] = useState(true)
  const [isPickingSpotColor, setIsPickingSpotColor] = useState(false)
  const [options, setOptions] = useState<ThumbnailOptions>({
    dimEnabled: true,
    dimPercent: 30,
    blurEnabled: false,
    blurPx: 12,
    grayscaleEnabled: true,
    spotColorEnabled: false,
    spotColorHex: '#EF4444',
    spotColorTolerance: 28,
    overrideTextEnabled: false,
    overrideText: '',
    overrideTextColor: '#FFFFFF',
    overrideCharColors: {},
    overrideStrokeColor: '#000000',
    overrideFontFamily: DEFAULT_FONT_ID,
    placementMode: 'safe-fill',
    gridPosition: 'center',
    gridFontSize: 110,
  })
  const [prefsReady, setPrefsReady] = useState(false)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(THUMB_PREFS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          showSafeZone: boolean
          options: Partial<ThumbnailOptions>
        }>
        if (typeof parsed.showSafeZone === 'boolean') {
          setShowSafeZone(parsed.showSafeZone)
        }
        if (parsed.options && typeof parsed.options === 'object') {
          setOptions((prev) => ({
            ...prev,
            ...parsed.options,
            overrideText: prev.overrideText,
          }))
        }
      }
    } catch {
      // Ignore malformed or unavailable localStorage
    } finally {
      setPrefsReady(true)
    }
  }, [])

  useEffect(() => {
    if (!prefsReady) return
    try {
      const {
        overrideText: _ignored,
        spotColorEnabled: _ignoredSpot,
        ...persistableOptions
      } = options
      window.localStorage.setItem(
        THUMB_PREFS_KEY,
        JSON.stringify({ showSafeZone, options: persistableOptions }),
      )
    } catch {
      // Ignore storage errors
    }
  }, [prefsReady, showSafeZone, options])

  useEffect(() => {
    if (!open) {
      setIsPickingSpotColor(false)
    }
  }, [open])

  const preset = CANVAS_PRESETS[aspectRatio]

  // Capture a snapshot of the video frame each time dialog opens (with rAF retry so portal canvas is mounted)
  const [frameBitmap, setFrameBitmap] = useState<HTMLCanvasElement | null>(null)
  const [renderTick, setRenderTick] = useState(0)

  useEffect(() => {
    if (!open) return
    if (!videoElement || !videoClip || videoElement.readyState < 2) {
      setFrameBitmap(null)
    } else {
      const snap = document.createElement('canvas')
      snap.width = videoElement.videoWidth || preset.width
      snap.height = videoElement.videoHeight || preset.height
      const sCtx = snap.getContext('2d')
      if (sCtx) {
        sCtx.drawImage(videoElement, 0, 0, snap.width, snap.height)
        setFrameBitmap(snap)
      }
    }
    const raf1 = requestAnimationFrame(() => setRenderTick((t) => t + 1))
    const timer = window.setTimeout(() => setRenderTick((t) => t + 1), 60)
    return () => {
      cancelAnimationFrame(raf1)
      window.clearTimeout(timer)
    }
  }, [open, videoElement, videoClip, preset.width, preset.height])

  useEffect(() => {
    if (!open) return
    const canvas = previewCanvasRef.current
    if (!canvas) return
    canvas.width = preset.width
    canvas.height = preset.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    renderThumbnailFrame({
      ctx,
      width: preset.width,
      height: preset.height,
      aspectRatio,
      videoElement: frameBitmap,
      videoClip,
      activeTexts,
      currentTime: playhead,
      videoTransition,
      options: isPickingSpotColor
        ? {
            ...options,
            grayscaleEnabled: false,
            dimEnabled: false,
            blurEnabled: false,
          }
        : options,
      showSafeZone,
    })
  }, [
    open,
    renderTick,
    preset.width,
    preset.height,
    aspectRatio,
    frameBitmap,
    videoClip,
    activeTexts,
    playhead,
    options,
    showSafeZone,
    isPickingSpotColor,
  ])

  const handlePreviewCanvasClick = (
    e: React.MouseEvent<HTMLCanvasElement>,
  ) => {
    if (!isPickingSpotColor) return
    const canvas = previewCanvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    const picked = sampleVideoFrameColorHex(
      preset.width,
      preset.height,
      frameBitmap,
      videoClip,
      normX,
      normY,
    )
    if (picked) {
      setOptions((prev) => ({
        ...prev,
        grayscaleEnabled: true,
        spotColorEnabled: true,
        spotColorHex: picked,
      }))
    }
    setIsPickingSpotColor(false)
  }

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const fontClips: Array<{
      fontFamily?: string
      fontWeight?: number
      text?: string
    }> = [...activeTexts]
    if (options.overrideTextEnabled) {
      fontClips.push({
        fontFamily: options.overrideFontFamily,
        fontWeight: 700,
        text: options.overrideText,
      })
    }
    if (fontClips.length === 0) return
    void ensureTextClipsFontsLoaded(fontClips).then(() => {
      if (!cancelled) setRenderTick((t) => t + 1)
    })
    return () => {
      cancelled = true
    }
  }, [
    open,
    activeTexts,
    options.overrideTextEnabled,
    options.overrideFontFamily,
    options.overrideText,
  ])

  const handleDownload = async () => {
    const fontClips: Array<{
      fontFamily?: string
      fontWeight?: number
      text?: string
    }> = [...activeTexts]
    if (options.overrideTextEnabled) {
      fontClips.push({
        fontFamily: options.overrideFontFamily,
        fontWeight: 700,
        text: options.overrideText,
      })
    }
    if (fontClips.length > 0) {
      await ensureTextClipsFontsLoaded(fontClips)
    }

    const outCanvas = document.createElement('canvas')
    outCanvas.width = preset.width
    outCanvas.height = preset.height
    const ctx = outCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return

    renderThumbnailFrame({
      ctx,
      width: preset.width,
      height: preset.height,
      aspectRatio,
      videoElement: frameBitmap,
      videoClip,
      activeTexts,
      currentTime: playhead,
      videoTransition,
      options,
      showSafeZone: false,
    })

    const mime = 'image/png'
    const base = projectBaseName.trim() || 'kremble'
    const fileName = `${base}_thumbnail.png`
    outCanvas.toBlob(
      async (blob) => {
        if (!blob) return
        if (workspaceDirHandle) {
          const ok = await saveFileInDirectory(
            workspaceDirHandle,
            fileName,
            blob,
          )
          if (ok) {
            setSavedNotice(`작업 폴더에 저장됨: ${fileName}`)
            window.setTimeout(() => setSavedNotice(null), 2200)
            return
          }
        }
        const ok = await saveBlobWithPicker(
          blob,
          fileName,
          'PNG 이미지',
          'image/png',
          ['.png'],
          projectFileHandle,
        )
        if (ok) {
          setSavedNotice(`저장됨: ${fileName}`)
          window.setTimeout(() => setSavedNotice(null), 2200)
        }
      },
      mime,
    )
  }

  const thumbTextAdapter: TextClip = {
    id: 'thumb-override',
    text: options.overrideText,
    defaultColor: options.overrideTextColor,
    charColors: options.overrideCharColors ?? {},
    fontSize: options.gridFontSize,
    fontWeight: 700,
    fontFamily: options.overrideFontFamily,
    strokeColor: options.overrideStrokeColor,
    strokeWidth: 6,
    backgroundColor: '',
    timelineStart: 0,
    duration: 1,
    x: 0.5,
    y: 0.5,
    align: 'center',
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[92vw] w-[1080px] max-h-[88vh] overflow-hidden p-4 bg-zinc-950 border-zinc-800 text-zinc-100">
        <DialogHeader className="pb-1">
          <DialogTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-sky-400" />
              현재 프레임 썸네일 ({playhead.toFixed(2)}초 · {preset.label})
            </span>
            {savedNotice && (
              <span className="rounded bg-emerald-950/70 border border-emerald-700/50 px-2 py-0.5 text-[11px] font-normal text-emerald-300">
                {savedNotice}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          {/* Preview */}
          <div className="md:col-span-6 flex flex-col items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 relative">
            <canvas
              ref={previewCanvasRef}
              onClick={handlePreviewCanvasClick}
              className={`max-h-[56vh] max-w-full rounded shadow-lg border object-contain ${
                isPickingSpotColor
                  ? 'border-amber-400 cursor-crosshair ring-2 ring-amber-400/50'
                  : 'border-zinc-800'
              }`}
              style={{
                aspectRatio: `${preset.width} / ${preset.height}`,
              }}
            />
            {isPickingSpotColor && (
              <div className="mt-2 w-full rounded bg-amber-950/70 border border-amber-600/60 px-2.5 py-1 text-[11px] text-amber-200 flex items-center justify-between gap-2">
                <span>미리보기 이미지에서 살릴 색상을 클릭하세요</span>
                <button
                  type="button"
                  onClick={() => setIsPickingSpotColor(false)}
                  className="text-amber-300 hover:text-white underline shrink-0"
                >
                  취소
                </button>
              </div>
            )}
            <div className="mt-2 flex items-center gap-2 self-end">
              <Checkbox
                id="thumb-safezone"
                checked={showSafeZone}
                onCheckedChange={(v) => setShowSafeZone(Boolean(v))}
              />
              <Label
                htmlFor="thumb-safezone"
                className="text-xs text-zinc-400 cursor-pointer"
              >
                세이프존 가이드 표시 (저장 시 미포함)
              </Label>
            </div>
          </div>

          {/* Controls */}
          <div className="md:col-span-6 space-y-2.5 max-h-[72vh] overflow-y-auto pr-1">
            {/* Dim Option */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="thumb-dim"
                    checked={options.dimEnabled}
                    onCheckedChange={(checked) =>
                      setOptions((prev) => ({
                        ...prev,
                        dimEnabled: Boolean(checked),
                        dimPercent:
                          Boolean(checked) && prev.dimPercent === 0
                            ? 30
                            : prev.dimPercent,
                      }))
                    }
                  />
                  <Label
                    htmlFor="thumb-dim"
                    className="text-xs font-medium cursor-pointer"
                  >
                    배경 딤(Dim) 적용
                  </Label>
                </div>
                <span className="text-xs font-mono text-sky-400">
                  {options.dimEnabled ? `${options.dimPercent}%` : 'OFF'}
                </span>
              </div>
              {options.dimEnabled && (
                <Slider
                  min={5}
                  max={80}
                  step={5}
                  value={[options.dimPercent]}
                  onValueChange={(val) => {
                    const v = Array.isArray(val) ? val[0] : val
                    setOptions((prev) => ({ ...prev, dimPercent: v }))
                  }}
                />
              )}
              <div className="flex items-center justify-between pt-1 border-t border-zinc-800/70">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="thumb-blur"
                    checked={Boolean(options.blurEnabled)}
                    onCheckedChange={(checked) =>
                      setOptions((prev) => ({
                        ...prev,
                        blurEnabled: Boolean(checked),
                        blurPx: prev.blurPx ?? 12,
                      }))
                    }
                  />
                  <Label
                    htmlFor="thumb-blur"
                    className="text-xs font-medium cursor-pointer"
                  >
                    배경 블러(Blur) 적용
                  </Label>
                </div>
                <span className="text-xs font-mono text-sky-400">
                  {options.blurEnabled ? `${options.blurPx ?? 12}px` : 'OFF'}
                </span>
              </div>
              {options.blurEnabled && (
                <Slider
                  min={2}
                  max={48}
                  step={1}
                  value={[options.blurPx ?? 12]}
                  onValueChange={(val) => {
                    const v = Array.isArray(val) ? val[0] : val
                    setOptions((prev) => ({ ...prev, blurPx: v }))
                  }}
                />
              )}
              <div className="flex items-center justify-between pt-1 border-t border-zinc-800/70">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="thumb-grayscale"
                    checked={Boolean(options.grayscaleEnabled)}
                    onCheckedChange={(checked) => {
                      const next = Boolean(checked)
                      if (!next) setIsPickingSpotColor(false)
                      setOptions((prev) => ({
                        ...prev,
                        grayscaleEnabled: next,
                      }))
                    }}
                  />
                  <Label
                    htmlFor="thumb-grayscale"
                    className="text-xs font-medium cursor-pointer"
                  >
                    그레이스케일(흑백) 적용
                  </Label>
                </div>
                <span className="text-xs font-mono text-sky-400">
                  {options.grayscaleEnabled ? 'ON' : 'OFF'}
                </span>
              </div>
              {options.grayscaleEnabled && (
                <div className="pt-2 border-t border-zinc-800/70 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant={isPickingSpotColor ? 'default' : 'outline'}
                        onClick={() => setIsPickingSpotColor((v) => !v)}
                        className={`h-7 px-2 text-xs ${
                          isPickingSpotColor
                            ? 'bg-amber-600 hover:bg-amber-700 text-white'
                            : 'border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                        }`}
                        title="이미지에서 살릴 색상을 스포이드로 선택합니다"
                      >
                        <Pipette className="w-3.5 h-3.5 mr-1 text-amber-300" />
                        {isPickingSpotColor ? '색상 선택 중...' : '스포이드 포인트 컬러'}
                      </Button>
                      {options.spotColorEnabled && (
                        <input
                          type="color"
                          value={options.spotColorHex ?? '#EF4444'}
                          onChange={(e) =>
                            setOptions((prev) => ({
                              ...prev,
                              spotColorHex: e.target.value.toUpperCase(),
                            }))
                          }
                          title="선택된 포인트 컬러 미세 조정"
                          className="w-7 h-7 rounded bg-transparent border border-zinc-700 cursor-pointer"
                        />
                      )}
                    </div>
                    {options.spotColorEnabled && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() =>
                          setOptions((prev) => ({
                            ...prev,
                            spotColorEnabled: false,
                          }))
                        }
                        className="h-6 px-1.5 text-[11px] text-zinc-400 hover:text-white"
                      >
                        <X className="w-3 h-3 mr-0.5" />
                        해제
                      </Button>
                    )}
                  </div>
                  {options.spotColorEnabled && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-zinc-400">
                        <span>유사 색상 허용 범위</span>
                        <span className="font-mono text-amber-300">
                          {options.spotColorTolerance ?? 28}
                        </span>
                      </div>
                      <Slider
                        min={5}
                        max={80}
                        step={1}
                        value={[options.spotColorTolerance ?? 28]}
                        onValueChange={(val) => {
                          const v = Array.isArray(val) ? val[0] : val
                          setOptions((prev) => ({
                            ...prev,
                            spotColorTolerance: v,
                          }))
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Replacement Overlay Text */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="thumb-override"
                    checked={options.overrideTextEnabled}
                    onCheckedChange={(checked) =>
                      setOptions((prev) => ({
                        ...prev,
                        overrideTextEnabled: Boolean(checked),
                      }))
                    }
                  />
                  <Label
                    htmlFor="thumb-override"
                    className="text-xs font-medium cursor-pointer"
                  >
                    기존 텍스트 대체 오버레이 입력
                  </Label>
                </div>
                {options.overrideTextEnabled && (
                  <label className="flex items-center gap-1.5 text-xs text-zinc-300">
                    외곽선
                    <input
                      type="color"
                      value={options.overrideStrokeColor}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          overrideStrokeColor: e.target.value,
                        }))
                      }
                      className="w-5 h-5 rounded bg-transparent cursor-pointer"
                    />
                  </label>
                )}
              </div>

              {options.overrideTextEnabled && (
                <div className="space-y-2.5 pt-0.5">
                  <PerCharColorEditor
                    clip={thumbTextAdapter}
                    onChange={(patch) =>
                      setOptions((prev) => ({
                        ...prev,
                        ...(patch.text !== undefined
                          ? { overrideText: patch.text }
                          : {}),
                        ...(patch.defaultColor !== undefined
                          ? { overrideTextColor: patch.defaultColor }
                          : {}),
                        ...(patch.charColors !== undefined
                          ? { overrideCharColors: patch.charColors }
                          : {}),
                      }))
                    }
                  />

                  <div className="space-y-1">
                    <Label className="text-xs text-zinc-300">폰트</Label>
                    <FontSelect
                      value={options.overrideFontFamily ?? DEFAULT_FONT_ID}
                      onChange={(fontId) =>
                        setOptions((prev) => ({
                          ...prev,
                          overrideFontFamily: fontId,
                        }))
                      }
                    />
                  </div>

                  {/* Placement Mode */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant={
                        options.placementMode === 'safe-fill'
                          ? 'default'
                          : 'outline'
                      }
                      className={
                        options.placementMode === 'safe-fill'
                          ? 'bg-sky-500 hover:bg-sky-600 text-white'
                          : 'border-zinc-700 text-zinc-300'
                      }
                      onClick={() =>
                        setOptions((prev) => ({
                          ...prev,
                          placementMode: 'safe-fill',
                        }))
                      }
                    >
                      세이프존 꽉 채우기
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={
                        options.placementMode === 'grid-9'
                          ? 'default'
                          : 'outline'
                      }
                      className={
                        options.placementMode === 'grid-9'
                          ? 'bg-sky-500 hover:bg-sky-600 text-white'
                          : 'border-zinc-700 text-zinc-300'
                      }
                      onClick={() =>
                        setOptions((prev) => ({
                          ...prev,
                          placementMode: 'grid-9',
                        }))
                      }
                    >
                      9개 방위 배치
                    </Button>
                  </div>

                  {options.placementMode === 'grid-9' && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-1">
                        {GRID_POSITIONS.map((pos) => (
                          <Button
                            key={pos.id}
                            type="button"
                            size="xs"
                            variant={
                              options.gridPosition === pos.id
                                ? 'default'
                                : 'outline'
                            }
                            className={`h-6 text-[11px] ${
                              options.gridPosition === pos.id
                                ? 'bg-sky-500 hover:bg-sky-600 text-white'
                                : 'border-zinc-700 text-zinc-300'
                            }`}
                            onClick={() =>
                              setOptions((prev) => ({
                                ...prev,
                                gridPosition: pos.id,
                              }))
                            }
                          >
                            {pos.label}
                          </Button>
                        ))}
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs text-zinc-400">
                          <span>글자 크기</span>
                          <span className="font-mono">{options.gridFontSize}px</span>
                        </div>
                        <Slider
                          min={40}
                          max={240}
                          step={4}
                          value={[options.gridFontSize]}
                          onValueChange={(val) => {
                            const v = Array.isArray(val) ? val[0] : val
                            setOptions((prev) => ({ ...prev, gridFontSize: v }))
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-0.5">
              <Button
                type="button"
                size="sm"
                className="w-full bg-sky-500 hover:bg-sky-600 text-white"
                onClick={() => handleDownload()}
              >
                <Download className="w-4 h-4 mr-1.5" />
                PNG 저장
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
