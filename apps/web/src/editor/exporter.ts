import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { createMusicRemovalChain } from './audioDsp'
import { ensureTextClipsFontsLoaded } from './fonts'
import {
  drawVideoFrame,
  drawVideoMasks,
  drawVideoOutOfFocus,
  renderFrame,
} from './render'
import {
  findActiveTextClips,
  findActiveVideoClip,
  findVideoTransitionSeams,
  getVideoTimelineDuration,
  resolveVideoTransitionAtTime,
} from './timelineOps'
import {
  CANVAS_PRESETS,
  DEFAULT_FPS,
  type AspectRatio,
  type MediaAsset,
  type MusicClip,
  type TextClip,
  type VideoClip,
} from './types'

export interface ExportOptions {
  aspectRatio: AspectRatio
  fps?: number
  videoClips: VideoClip[]
  textClips: TextClip[]
  musicClip: MusicClip | null
  assets: Record<string, MediaAsset>
  videoTrackHidden?: boolean
  hiddenCaptionLayers?: number[]
  musicTrackMuted?: boolean
  alsoWithoutBgm?: boolean
  onProgress?: (progress: number, status: string) => void
  signal?: AbortSignal
}

export interface DualExportResult {
  primary: Blob
  withoutBgm: Blob | null
}

async function seekVideo(
  video: HTMLVideoElement,
  targetTime: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Export aborted', 'AbortError')
  }
  const maxTime =
    Number.isFinite(video.duration) && video.duration > 0.01
      ? video.duration - 0.005
      : targetTime
  const clamped = Math.max(0, Math.min(targetTime, maxTime))
  if (Math.abs(video.currentTime - clamped) < 0.002 && video.readyState >= 2) {
    return
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('비디오 프레임 탐색 시간이 초과되었습니다.'))
    }, 15000)

    const onSeeked = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const onError = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('비디오 프레임 탐색 중 오류가 발생했습니다.'))
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new DOMException('Export aborted', 'AbortError'))
    }
    const cleanup = () => {
      window.clearTimeout(timer)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('error', onError)
      signal?.removeEventListener('abort', onAbort)
    }
    video.addEventListener('seeked', onSeeked, { once: true })
    video.addEventListener('error', onError, { once: true })
    signal?.addEventListener('abort', onAbort, { once: true })
    video.currentTime = clamped
  })
}

async function createHiddenVideo(
  url: string,
  host?: HTMLElement,
  signal?: AbortSignal,
): Promise<HTMLVideoElement> {
  if (signal?.aborted) {
    throw new DOMException('Export aborted', 'AbortError')
  }
  const video = document.createElement('video')
  video.src = url
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  if (host) {
    host.appendChild(video)
  }
  video.load()

  await new Promise<void>((resolve, reject) => {
    if (video.readyState >= 2) {
      resolve()
      return
    }
    let settled = false
    let nudged = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('비디오 소스 로딩 시간이 초과되었습니다.'))
    }, 20000)

    const onReady = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const onMetadata = () => {
      if (settled) return
      if (video.readyState >= 2) {
        onReady()
        return
      }
      if (!nudged) {
        nudged = true
        try {
          video.currentTime = 0.001
        } catch {
          // Ignore seek errors before ready
        }
      }
    }
    const onError = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('비디오 소스를 로드할 수 없습니다.'))
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new DOMException('Export aborted', 'AbortError'))
    }
    const cleanup = () => {
      window.clearTimeout(timer)
      video.removeEventListener('loadeddata', onReady)
      video.removeEventListener('canplay', onReady)
      video.removeEventListener('loadedmetadata', onMetadata)
      video.removeEventListener('error', onError)
      signal?.removeEventListener('abort', onAbort)
    }
    video.addEventListener('loadeddata', onReady, { once: true })
    video.addEventListener('canplay', onReady, { once: true })
    video.addEventListener('loadedmetadata', onMetadata, { once: true })
    video.addEventListener('error', onError, { once: true })
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  return video
}

async function raceAbortAndTimeout<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  timeoutMs?: number,
  timeoutMessage = '작업 시간이 초과되었습니다.',
): Promise<T> {
  if (signal?.aborted) {
    throw new DOMException('Export aborted', 'AbortError')
  }
  return await new Promise<T>((resolve, reject) => {
    let settled = false
    const timer =
      timeoutMs !== undefined
        ? window.setTimeout(() => {
            if (settled) return
            settled = true
            cleanup()
            reject(new Error(timeoutMessage))
          }, timeoutMs)
        : undefined

    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new DOMException('Export aborted', 'AbortError'))
    }

    const cleanup = () => {
      if (timer !== undefined) window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }

    signal?.addEventListener('abort', onAbort, { once: true })

    promise.then(
      (value) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      },
      (err) => {
        if (settled) return
        settled = true
        cleanup()
        reject(err)
      },
    )
  })
}

async function decodeAssetAudio(
  url: string,
  sampleRate: number,
  file?: File,
  signal?: AbortSignal,
): Promise<AudioBuffer | null> {
  if (signal?.aborted) {
    throw new DOMException('Export aborted', 'AbortError')
  }
  try {
    const arrayBuffer = file
      ? await raceAbortAndTimeout(
          file.arrayBuffer(),
          signal,
          30000,
          '오디오 파일 읽기 시간이 초과되었습니다.',
        )
      : await raceAbortAndTimeout(
          fetch(url, { signal }).then((res) => res.arrayBuffer()),
          signal,
          30000,
          '오디오 다운로드 시간이 초과되었습니다.',
        )
    if (signal?.aborted) {
      throw new DOMException('Export aborted', 'AbortError')
    }
    const decodeCtx = new OfflineAudioContext(2, 128, sampleRate)
    return await raceAbortAndTimeout(
      decodeCtx.decodeAudioData(arrayBuffer),
      signal,
      30000,
      '오디오 디코딩 시간이 초과되었습니다.',
    )
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw err
    }
    return null
  }
}

async function renderMixedAudio(
  totalDuration: number,
  videoClips: VideoClip[],
  musicClip: MusicClip | null,
  assets: Record<string, MediaAsset>,
  signal?: AbortSignal,
  onProgress?: (progress: number, status: string) => void,
  sharedCache?: Map<string, AudioBuffer | null>,
): Promise<AudioBuffer | null> {
  if (signal?.aborted) {
    throw new DOMException('Export aborted', 'AbortError')
  }

  const hasUnmutedVideo = videoClips.some((c) => !c.muted && c.volume > 0)
  const hasActiveMusic = Boolean(
    musicClip && musicClip.enabled && musicClip.volume > 0,
  )
  if (!hasUnmutedVideo && !hasActiveMusic) {
    return null
  }

  const sampleRate = 48000
  const totalSamples = Math.max(1, Math.ceil(totalDuration * sampleRate))
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate)
  const decodedCache = sharedCache ?? new Map<string, AudioBuffer | null>()

  const uniqueAudioKeys = new Set<string>()
  for (const clip of videoClips) {
    if (clip.muted || clip.volume <= 0) continue
    uniqueAudioKeys.add(clip.assetId)
  }
  if (hasActiveMusic && musicClip) {
    uniqueAudioKeys.add(musicClip.assetId)
  }
  const totalDecodeCount = Math.max(1, uniqueAudioKeys.size)
  let decodedCount = 0

  const getDecoded = async (assetId: string) => {
    if (decodedCache.has(assetId)) return decodedCache.get(assetId) ?? null
    const asset = assets[assetId]
    if (!asset) return null
    decodedCount += 1
    onProgress?.(
      0.02 + (decodedCount / (totalDecodeCount + 1)) * 0.025,
      `오디오 디코딩 중 (${decodedCount}/${totalDecodeCount})...`,
    )
    const buf = await decodeAssetAudio(
      asset.url,
      sampleRate,
      asset.file,
      signal,
    )
    decodedCache.set(assetId, buf)
    return buf
  }

  let hasAnyAudio = false

  // Schedule unmuted video clips audio
  for (const clip of videoClips) {
    if (signal?.aborted) {
      throw new DOMException('Export aborted', 'AbortError')
    }
    if (clip.muted || clip.volume <= 0) continue
    const useAi = Boolean(clip.useAiCleanAudio && clip.aiCleanAudioUrl)
    let buf = useAi
      ? await decodeAssetAudio(
          clip.aiCleanAudioUrl!,
          sampleRate,
          undefined,
          signal,
        )
      : await getDecoded(clip.assetId)
    if (!buf && useAi) {
      buf = await getDecoded(clip.assetId)
    }
    if (!buf || buf.duration <= 0.01) continue
    const offset = Math.max(
      0,
      Math.min(clip.sourceStart, Math.max(0, buf.duration - 0.01)),
    )
    const dur = Math.max(0.01, Math.min(clip.duration, buf.duration - offset))
    if (dur <= 0.01) continue

    hasAnyAudio = true
    const src = offline.createBufferSource()
    src.buffer = buf
    const gain = offline.createGain()
    gain.gain.setValueAtTime(clip.volume, Math.max(0, clip.timelineStart))
    if (!useAi && clip.removeMusic) {
      createMusicRemovalChain(
        offline,
        src,
        gain,
        true,
        clip.removeMusicStrength ?? 0.75,
      )
    } else {
      src.connect(gain)
    }
    gain.connect(offline.destination)
    src.start(Math.max(0, clip.timelineStart), offset, dur)
  }

  // Schedule background music with global fade-in / fade-out
  if (musicClip && musicClip.enabled && musicClip.volume > 0) {
    const musicBuf = await getDecoded(musicClip.assetId)
    if (musicBuf) {
      hasAnyAudio = true
      const musicGain = offline.createGain()
      const maxVol = Math.max(0, Math.min(1, musicClip.volume))
      const fadeIn = Math.max(0, Math.min(musicClip.fadeInSec, totalDuration / 2))
      const fadeOut = Math.max(
        0,
        Math.min(musicClip.fadeOutSec, totalDuration / 2),
      )

      if (fadeIn > 0) {
        musicGain.gain.setValueAtTime(0, 0)
        musicGain.gain.linearRampToValueAtTime(maxVol, fadeIn)
      } else {
        musicGain.gain.setValueAtTime(maxVol, 0)
      }

      const fadeOutStart = Math.max(fadeIn, totalDuration - fadeOut)
      if (fadeOut > 0) {
        musicGain.gain.setValueAtTime(maxVol, fadeOutStart)
        musicGain.gain.linearRampToValueAtTime(0, totalDuration)
      }

      musicGain.connect(offline.destination)

      const src = offline.createBufferSource()
      src.buffer = musicBuf
      src.loop = musicClip.loop
      src.connect(musicGain)
      src.start(0, 0, totalDuration)
    }
  }

  if (!hasAnyAudio) return null
  onProgress?.(0.05, '오디오 트랙 믹싱 중...')
  return await raceAbortAndTimeout(
    offline.startRendering(),
    signal,
    60000,
    '오디오 믹싱 시간이 초과되었습니다.',
  )
}

export async function exportFhdMp4Dual(
  options: ExportOptions,
): Promise<DualExportResult> {
  const {
    aspectRatio,
    fps = DEFAULT_FPS,
    videoClips,
    textClips,
    musicClip,
    assets,
    videoTrackHidden = false,
    hiddenCaptionLayers = [],
    musicTrackMuted = false,
    alsoWithoutBgm = false,
    onProgress,
    signal,
  } = options

  if (typeof VideoEncoder === 'undefined') {
    throw new Error(
      '이 브라우저는 WebCodecs VideoEncoder를 지원하지 않습니다. 최신 Chrome 또는 Edge를 사용해 주세요.',
    )
  }

  const totalDuration = getVideoTimelineDuration(videoClips)
  if (totalDuration <= 0) {
    throw new Error('내보낼 비디오 클립이 없습니다.')
  }

  const { width, height } = CANVAS_PRESETS[aspectRatio]
  const totalFrames = Math.max(1, Math.ceil(totalDuration * fps))

  const hasActiveBgm = Boolean(
    !musicTrackMuted && musicClip && musicClip.enabled && musicClip.volume > 0,
  )
  const produceWithoutBgm = Boolean(alsoWithoutBgm && hasActiveBgm)
  const sharedAudioCache = new Map<string, AudioBuffer | null>()

  onProgress?.(0.02, '오디오 트랙 믹싱 중...')
  const mixedAudioPrimary = await renderMixedAudio(
    totalDuration,
    videoClips,
    musicTrackMuted ? null : musicClip,
    assets,
    signal,
    onProgress,
    sharedAudioCache,
  )
  const mixedAudioWithoutBgm = produceWithoutBgm
    ? await renderMixedAudio(
        totalDuration,
        videoClips,
        null,
        assets,
        signal,
        undefined,
        sharedAudioCache,
      )
    : null

  if (signal?.aborted) throw new DOMException('Export aborted', 'AbortError')

  if (textClips.length > 0) {
    onProgress?.(0.06, '텍스트 폰트 준비 중...')
    await ensureTextClipsFontsLoaded(textClips)
    if (signal?.aborted) throw new DOMException('Export aborted', 'AbortError')
  }

  const canEncodeAudio = typeof AudioEncoder !== 'undefined'
  const hasPrimaryAudio = mixedAudioPrimary !== null && canEncodeAudio
  const hasWithoutBgmAudio = mixedAudioWithoutBgm !== null && canEncodeAudio

  const createMp4Muxer = (withAudio: boolean) =>
    new Muxer({
      target: new ArrayBufferTarget(),
      video: {
        codec: 'avc',
        width,
        height,
      },
      audio: withAudio
        ? {
            codec: 'aac',
            numberOfChannels: 2,
            sampleRate: 48000,
          }
        : undefined,
      fastStart: 'in-memory',
    })

  const primaryMuxer = createMp4Muxer(hasPrimaryAudio)
  const withoutBgmMuxer = produceWithoutBgm
    ? createMp4Muxer(hasWithoutBgmAudio)
    : null

  let encoderError: Error | null = null
  let videoCodecReclaimed = false
  let videoReclaimCount = 0
  let notifyEncoderStateChange: (() => void) | null = null

  const isInactivityReclaimError = (err: unknown): boolean => {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase()
    return msg.includes('reclaimed') || msg.includes('inactivity')
  }

  const baseConfig: VideoEncoderConfig = {
    codec: 'avc1.64002a',
    width,
    height,
    bitrate: 14_000_000,
    framerate: fps,
  }
  const candidateConfigs: VideoEncoderConfig[] = [
    {
      ...baseConfig,
      hardwareAcceleration: 'prefer-hardware',
      latencyMode: 'quality',
    },
    {
      ...baseConfig,
      hardwareAcceleration: 'prefer-hardware',
    },
    {
      ...baseConfig,
      latencyMode: 'quality',
    },
    baseConfig,
    { ...baseConfig, codec: 'avc1.4d002a' },
    { ...baseConfig, codec: 'avc1.42002a' },
  ]

  onProgress?.(0.055, '비디오 인코더 준비 중...')
  let chosenConfig: VideoEncoderConfig = baseConfig
  for (const cfg of candidateConfigs) {
    if (signal?.aborted) {
      throw new DOMException('Export aborted', 'AbortError')
    }
    try {
      const support = await raceAbortAndTimeout(
        VideoEncoder.isConfigSupported(cfg),
        signal,
        5000,
        '비디오 인코더 확인 시간이 초과되었습니다.',
      )
      if (support.supported) {
        chosenConfig = cfg
        break
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err
      }
      // Try next candidate
    }
  }

  let videoEncoder: VideoEncoder | null = null
  let audioEncoder: AudioEncoder | null = null

  const closeIfOpen = (
    enc: { state: CodecState; close: () => void } | null,
  ) => {
    if (enc && enc.state !== 'closed') {
      enc.close()
    }
  }

  const createConfiguredVideoEncoder = (): VideoEncoder => {
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        primaryMuxer.addVideoChunk(chunk, meta)
        withoutBgmMuxer?.addVideoChunk(chunk, meta)
      },
      error: (err) => {
        if (isInactivityReclaimError(err) && videoReclaimCount < 5) {
          videoCodecReclaimed = true
        } else {
          encoderError = err instanceof Error ? err : new Error(String(err))
        }
        notifyEncoderStateChange?.()
      },
    })
    enc.configure(chosenConfig)
    return enc
  }

  const hiddenLayerSet = new Set(hiddenCaptionLayers)
  const visibleTextClips =
    hiddenLayerSet.size > 0
      ? textClips.filter((t) => !hiddenLayerSet.has(t.layer ?? 0))
      : textClips

  // Lazy LRU video decoder pool (mounted in viewport as 2px low-opacity host so Chromium won't throttle)
  onProgress?.(0.06, '비디오 소스 준비 중...')
  const POOL_SIZE = 3
  const MAX_CACHED_ASSETS = 2
  const hiddenHost = document.createElement('div')
  hiddenHost.style.cssText =
    'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;z-index:-1;overflow:hidden;'
  document.body.appendChild(hiddenHost)

  const videoPools = new Map<string, HTMLVideoElement[]>()
  const poolLastSourceTime = new Map<string, number>()
  const lastFrameMeta = new WeakMap<
    HTMLVideoElement,
    { lastTs: number; lastSourceTime: number }
  >()

  const disposePool = (pool: HTMLVideoElement[]) => {
    for (const v of pool) {
      v.pause()
      v.removeAttribute('src')
      v.load()
      v.remove()
    }
  }

  const resetAssetPool = (assetId: string) => {
    const existing = videoPools.get(assetId)
    if (existing) {
      videoPools.delete(assetId)
      disposePool(existing)
    }
    poolLastSourceTime.delete(assetId)
  }

  const getOrCreatePool = async (
    assetId: string,
  ): Promise<HTMLVideoElement[] | null> => {
    const existing = videoPools.get(assetId)
    if (existing) {
      videoPools.delete(assetId)
      videoPools.set(assetId, existing)
      return existing
    }
    const asset = assets[assetId]
    if (!asset || asset.kind !== 'video') return null

    if (videoPools.size >= MAX_CACHED_ASSETS) {
      const oldestKey = videoPools.keys().next().value
      if (oldestKey !== undefined) {
        resetAssetPool(oldestKey)
      }
    }

    const pool = await Promise.all(
      Array.from({ length: POOL_SIZE }, () =>
        createHiddenVideo(asset.url, hiddenHost, signal),
      ),
    )
    videoPools.set(assetId, pool)
    return pool
  }

  const canvas: HTMLCanvasElement | OffscreenCanvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d', {
    alpha: false,
  }) as CanvasRenderingContext2D | null
  if (!ctx) {
    hiddenHost.remove()
    throw new Error('Canvas 2D 컨텍스트를 생성할 수 없습니다.')
  }

  const waitForCodecDrain = (
    enc: {
      encodeQueueSize: number
      state: string
      addEventListener: (type: 'dequeue', listener: () => void) => void
      removeEventListener: (type: 'dequeue', listener: () => void) => void
    },
    targetQueueSize: number,
    isReclaimed: () => boolean,
  ) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Export aborted', 'AbortError'))
        return
      }
      if (encoderError) {
        reject(encoderError)
        return
      }
      if (
        enc.encodeQueueSize <= targetQueueSize ||
        enc.state === 'closed' ||
        isReclaimed()
      ) {
        resolve()
        return
      }
      const cleanup = () => {
        if (notifyEncoderStateChange === onStateChange) {
          notifyEncoderStateChange = null
        }
        enc.removeEventListener('dequeue', onDequeue)
        signal?.removeEventListener('abort', onAbort)
      }
      const onDequeue = () => {
        if (encoderError) {
          cleanup()
          reject(encoderError)
          return
        }
        if (
          enc.encodeQueueSize <= targetQueueSize ||
          enc.state === 'closed' ||
          isReclaimed()
        ) {
          cleanup()
          resolve()
        }
      }
      const onStateChange = () => {
        if (encoderError) {
          cleanup()
          reject(encoderError)
          return
        }
        if (enc.state === 'closed' || isReclaimed()) {
          cleanup()
          resolve()
        }
      }
      const onAbort = () => {
        cleanup()
        reject(new DOMException('Export aborted', 'AbortError'))
      }
      notifyEncoderStateChange = onStateChange
      enc.addEventListener('dequeue', onDequeue)
      signal?.addEventListener('abort', onAbort, { once: true })
    })

  type SeekResult = {
    frame: VideoFrame | ImageBitmap | null
    fallbackEl?: HTMLVideoElement | null
    error?: unknown
  }
  const seekQueue = new Map<number, Promise<SeekResult>>()

  const clearSeekQueue = () => {
    for (const p of seekQueue.values()) {
      void p.then((res) => res.frame?.close()).catch(() => {})
    }
    seekQueue.clear()
  }

  const waitDelayAbortable = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Export aborted', 'AbortError'))
        return
      }
      const timer = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      const onAbort = () => {
        window.clearTimeout(timer)
        reject(new DOMException('Export aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })

  const captureVerifiedFrame = async (
    el: HTMLVideoElement,
    sourceTime: number,
  ): Promise<SeekResult> => {
    await seekVideo(el, sourceTime, signal)
    if (signal?.aborted) {
      throw new DOMException('Export aborted', 'AbortError')
    }

    if (typeof VideoFrame === 'function') {
      const prev = lastFrameMeta.get(el)
      let vf = new VideoFrame(el)
      for (let retry = 0; retry < 4; retry++) {
        const isRepeatStale =
          prev !== undefined &&
          Math.abs(sourceTime - prev.lastSourceTime) >= 0.05 &&
          vf.timestamp === prev.lastTs
        const isInitialStale =
          prev === undefined &&
          sourceTime >= 1.0 &&
          vf.timestamp < 200_000 &&
          Math.abs(vf.timestamp / 1e6 - sourceTime) > 0.5

        if (!isRepeatStale && !isInitialStale) {
          break
        }
        vf.close()
        await waitDelayAbortable(25)
        if (retry >= 1) {
          await el.play().catch(() => {})
          el.pause()
        }
        const nudgeTime =
          sourceTime >= 0.005 ? sourceTime - 0.003 : sourceTime + 0.003
        el.currentTime = nudgeTime
        await seekVideo(el, sourceTime, signal)
        vf = new VideoFrame(el)
      }
      if (signal?.aborted) {
        vf.close()
        throw new DOMException('Export aborted', 'AbortError')
      }
      lastFrameMeta.set(el, { lastTs: vf.timestamp, lastSourceTime: sourceTime })
      return { frame: vf }
    }

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(el)
      if (signal?.aborted) {
        bitmap.close()
        throw new DOMException('Export aborted', 'AbortError')
      }
      return { frame: bitmap }
    }

    return { frame: null, fallbackEl: el }
  }

  const scheduleFrameSeek = (
    frameIndex: number,
    clipId: string,
    assetId: string,
    pool: HTMLVideoElement[],
  ) => {
    const t = frameIndex / fps
    const clip = findActiveVideoClip(videoClips, t)
    if (!clip || clip.id !== clipId || clip.assetId !== assetId) {
      return
    }
    const el = pool[frameIndex % POOL_SIZE]
    const sourceTime = clip.sourceStart + (t - clip.timelineStart)
    const promise = captureVerifiedFrame(el, sourceTime).catch(
      (error: unknown) => ({ frame: null, error }),
    )
    seekQueue.set(frameIndex, promise)
  }

  try {
    // Pre-capture clean-plate background snapshots only for clips that use clean-plate masks
    const cleanPlates = new Map<string, HTMLCanvasElement>()
    if (!videoTrackHidden) {
      for (const clip of videoClips) {
        for (const mask of clip.masks ?? []) {
          if (mask.mode !== 'clean-plate') continue
          const refTime = mask.refSourceTime ?? clip.sourceStart
          const key = `${clip.assetId}:${refTime.toFixed(2)}`
          if (cleanPlates.has(key)) continue
          const pool = await getOrCreatePool(clip.assetId)
          const v = pool?.[0]
          if (!v) continue
          await seekVideo(v, refTime, signal)
          const snap = document.createElement('canvas')
          snap.width = v.videoWidth || width
          snap.height = v.videoHeight || height
          const sCtx = snap.getContext('2d')
          if (sCtx) {
            sCtx.drawImage(v, 0, 0, snap.width, snap.height)
            cleanPlates.set(key, snap)
          }
        }
      }
      poolLastSourceTime.clear()
    }

    // Pre-capture outgoing end-frame snapshots for A->B video transitions
    const outgoingTransitionFrames = new Map<string, HTMLCanvasElement>()
    if (!videoTrackHidden) {
      const seams = findVideoTransitionSeams(videoClips)
      let capturedAnyOutgoing = false
      for (const seam of seams) {
        if (seam.transition === 'none' || seam.transition === 'fade') continue
        if (outgoingTransitionFrames.has(seam.prevClip.id)) continue
        const pool = await getOrCreatePool(seam.prevClip.assetId)
        const v = pool?.[0]
        if (!v) continue
        const endSourceTime = Math.max(
          0,
          Math.min(
            Math.max(0, seam.prevClip.sourceDuration - 0.02),
            seam.prevClip.sourceStart + seam.prevClip.duration - 0.02,
          ),
        )
        await seekVideo(v, endSourceTime, signal)
        const snap = document.createElement('canvas')
        snap.width = width
        snap.height = height
        const sCtx = snap.getContext('2d')
        if (sCtx) {
          sCtx.fillStyle = '#000000'
          sCtx.fillRect(0, 0, width, height)
          drawVideoFrame(sCtx, width, height, v, seam.prevClip)
          drawVideoOutOfFocus(sCtx, width, height, v, seam.prevClip)
          drawVideoMasks(sCtx, width, height, v, seam.prevClip, cleanPlates)
          outgoingTransitionFrames.set(seam.prevClip.id, snap)
          capturedAnyOutgoing = true
        }
      }
      if (capturedAnyOutgoing) {
        poolLastSourceTime.clear()
      }
    }

    const frameDurationUs = Math.round(1_000_000 / fps)
    let currentClipId: string | null = null
    videoEncoder = createConfiguredVideoEncoder()
    onProgress?.(0.08, `FHD ${aspectRatio} 인코딩 시작 (0/${totalFrames} 프레임)`)

    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) {
        throw new DOMException('Export aborted', 'AbortError')
      }
      if (encoderError) throw encoderError

      const time = f / fps
      const activeClip = videoTrackHidden
        ? null
        : findActiveVideoClip(videoClips, time)
      const activeTexts = findActiveTextClips(visibleTextClips, time)

      const isClipCut =
        activeClip !== null && currentClipId !== activeClip.id
      let capturedFrame: VideoFrame | ImageBitmap | null = null
      let fallbackVideoEl: HTMLVideoElement | null = null

      if (activeClip) {
        const targetSourceTime =
          activeClip.sourceStart + (time - activeClip.timelineStart)
        if (isClipCut) {
          clearSeekQueue()
          const prevSourceTime = poolLastSourceTime.get(activeClip.assetId)
          if (
            videoPools.has(activeClip.assetId) &&
            (prevSourceTime === undefined ||
              Math.abs(targetSourceTime - prevSourceTime) > 0.25)
          ) {
            resetAssetPool(activeClip.assetId)
          }
          currentClipId = activeClip.id
        }

        const pool = await getOrCreatePool(activeClip.assetId)
        if (pool && pool.length > 0) {
          if (!seekQueue.has(f)) {
            scheduleFrameSeek(f, activeClip.id, activeClip.assetId, pool)
          }
          for (let k = 1; k < POOL_SIZE; k++) {
            const nf = f + k
            if (nf < totalFrames && !seekQueue.has(nf)) {
              scheduleFrameSeek(nf, activeClip.id, activeClip.assetId, pool)
            }
          }
          const pendingSeek = seekQueue.get(f)
          seekQueue.delete(f)
          if (pendingSeek) {
            const seekRes = await pendingSeek
            if (seekRes.error) {
              seekRes.frame?.close()
              throw seekRes.error instanceof Error
                ? seekRes.error
                : new Error(String(seekRes.error))
            }
            capturedFrame = seekRes.frame
            fallbackVideoEl = seekRes.fallbackEl ?? null
          }
          poolLastSourceTime.set(activeClip.assetId, targetSourceTime)
        }
      } else if (currentClipId !== null) {
        clearSeekQueue()
        currentClipId = null
      }

      try {
        const activeTransition = videoTrackHidden
          ? null
          : resolveVideoTransitionAtTime(videoClips, time)
        renderFrame({
          ctx,
          width,
          height,
          aspectRatio,
          videoElement: capturedFrame ?? fallbackVideoEl,
          videoClip: activeClip,
          activeTexts,
          cleanPlates,
          currentTime: time,
          showSafeZone: false,
          videoTransition: activeTransition
            ? {
                type: activeTransition.type,
                progress: activeTransition.progress,
                outgoingFrame: activeTransition.outgoingClip
                  ? (outgoingTransitionFrames.get(
                      activeTransition.outgoingClip.id,
                    ) ?? null)
                  : null,
              }
            : null,
        })

        const frame = new VideoFrame(canvas, {
          timestamp: f * frameDurationUs,
          duration: frameDurationUs,
        })
        if (encoderError) {
          frame.close()
          throw encoderError
        }
        let forceKeyFrame = false
        if (
          !videoEncoder ||
          videoCodecReclaimed ||
          videoEncoder.state === 'closed'
        ) {
          if (videoCodecReclaimed && videoReclaimCount < 5) {
            videoReclaimCount += 1
            videoCodecReclaimed = false
            closeIfOpen(videoEncoder)
            videoEncoder = createConfiguredVideoEncoder()
            forceKeyFrame = true
          } else {
            frame.close()
            throw (
              encoderError ??
              new Error('VideoEncoder가 예기치 않게 종료되었습니다.')
            )
          }
        }
        videoEncoder.encode(frame, {
          keyFrame: forceKeyFrame || isClipCut || f % (fps * 2) === 0,
        })
        frame.close()
      } finally {
        capturedFrame?.close()
      }

      if (activeClip && currentClipId === activeClip.id) {
        const pool = videoPools.get(activeClip.assetId)
        const nextLookahead = f + POOL_SIZE
        if (pool && nextLookahead < totalFrames && !seekQueue.has(nextLookahead)) {
          scheduleFrameSeek(
            nextLookahead,
            activeClip.id,
            activeClip.assetId,
            pool,
          )
        }
      }

      // Event-driven backpressure with zero timer clamp overhead
      if (
        videoEncoder &&
        videoEncoder.encodeQueueSize > 24 &&
        !videoCodecReclaimed &&
        !encoderError
      ) {
        await waitForCodecDrain(videoEncoder, 20, () => videoCodecReclaimed)
      }

      if (f === 0 || f % 5 === 0 || f === totalFrames - 1) {
        const pct = 0.08 + ((f + 1) / totalFrames) * 0.8
        onProgress?.(
          pct,
          `FHD ${aspectRatio} 인코딩 중 (${f + 1}/${totalFrames} 프레임)`,
        )
      }
    }

    if (encoderError) throw encoderError
    if (videoEncoder && videoEncoder.state !== 'closed') {
      await videoEncoder.flush()
      closeIfOpen(videoEncoder)
    }
    videoEncoder = null

    clearSeekQueue()
    for (const pool of videoPools.values()) {
      disposePool(pool)
    }
    videoPools.clear()
    poolLastSourceTime.clear()

    const encodeAudioToMuxer = async (
      audioBuf: AudioBuffer,
      targetMuxer: Muxer<ArrayBufferTarget>,
      progressPct: number,
      statusLabel: string,
    ) => {
      onProgress?.(progressPct, statusLabel)
      const enc = new AudioEncoder({
        output: (chunk, meta) => targetMuxer.addAudioChunk(chunk, meta),
        error: (err) => {
          encoderError = err instanceof Error ? err : new Error(String(err))
          notifyEncoderStateChange?.()
        },
      })
      audioEncoder = enc
      enc.configure({
        codec: 'mp4a.40.2',
        numberOfChannels: 2,
        sampleRate: 48000,
        bitrate: 192_000,
      })

      const chunkSize = 1024
      const left = audioBuf.getChannelData(0)
      const right =
        audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : left
      const totalSamples = audioBuf.length

      for (let offset = 0; offset < totalSamples; offset += chunkSize) {
        if (signal?.aborted) {
          throw new DOMException('Export aborted', 'AbortError')
        }
        if (encoderError) throw encoderError
        if (enc.state === 'closed') {
          throw (
            encoderError ??
            new Error('AudioEncoder가 예기치 않게 종료되었습니다.')
          )
        }
        const frames = Math.min(chunkSize, totalSamples - offset)
        const planar = new Float32Array(frames * 2)
        planar.set(left.subarray(offset, offset + frames), 0)
        planar.set(right.subarray(offset, offset + frames), frames)

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: 48000,
          numberOfFrames: frames,
          numberOfChannels: 2,
          timestamp: Math.round((offset / 48000) * 1_000_000),
          data: planar,
        })
        enc.encode(audioData)
        audioData.close()
        if (enc.encodeQueueSize > 32 && !encoderError) {
          await waitForCodecDrain(enc, 24, () => false)
        }
      }

      if (encoderError) throw encoderError
      if (enc.state !== 'closed') {
        await enc.flush()
        closeIfOpen(enc)
      }
      audioEncoder = null
    }

    if (hasPrimaryAudio && mixedAudioPrimary) {
      await encodeAudioToMuxer(
        mixedAudioPrimary,
        primaryMuxer,
        0.9,
        withoutBgmMuxer ? '오디오 인코딩 중 (BGM 포함)...' : '오디오 인코딩 중...',
      )
    }

    if (withoutBgmMuxer && hasWithoutBgmAudio && mixedAudioWithoutBgm) {
      await encodeAudioToMuxer(
        mixedAudioWithoutBgm,
        withoutBgmMuxer,
        0.93,
        '오디오 인코딩 중 (BGM 제거 버전)...',
      )
    }

    onProgress?.(0.96, 'MP4 파일 마무리 중...')
    if (encoderError) throw encoderError
    primaryMuxer.finalize()
    withoutBgmMuxer?.finalize()

    onProgress?.(1, '완료!')
    return {
      primary: new Blob([primaryMuxer.target.buffer], { type: 'video/mp4' }),
      withoutBgm: withoutBgmMuxer
        ? new Blob([withoutBgmMuxer.target.buffer], { type: 'video/mp4' })
        : null,
    }
  } finally {
    notifyEncoderStateChange = null
    clearSeekQueue()
    closeIfOpen(videoEncoder)
    closeIfOpen(audioEncoder)
    for (const pool of videoPools.values()) {
      disposePool(pool)
    }
    videoPools.clear()
    poolLastSourceTime.clear()
    hiddenHost.remove()
  }
}

export async function exportFhdMp4(options: ExportOptions): Promise<Blob> {
  const res = await exportFhdMp4Dual({ ...options, alsoWithoutBgm: false })
  return res.primary
}
