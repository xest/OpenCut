import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { createMusicRemovalChain } from './audioDsp'
import { renderFrame } from './render'
import {
  findActiveTextClips,
  findActiveVideoClip,
  getVideoTimelineDuration,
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
  onProgress?: (progress: number, status: string) => void
  signal?: AbortSignal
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
  if (Math.abs(video.currentTime - clamped) < 0.008 && video.readyState >= 2) {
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

async function decodeAssetAudio(
  url: string,
  audioCtx: BaseAudioContext,
  file?: File,
): Promise<AudioBuffer | null> {
  try {
    const arrayBuffer = file
      ? await file.arrayBuffer()
      : await (await fetch(url)).arrayBuffer()
    return await audioCtx.decodeAudioData(arrayBuffer)
  } catch {
    return null
  }
}

async function renderMixedAudio(
  totalDuration: number,
  videoClips: VideoClip[],
  musicClip: MusicClip | null,
  assets: Record<string, MediaAsset>,
): Promise<AudioBuffer | null> {
  const sampleRate = 48000
  const totalSamples = Math.max(1, Math.ceil(totalDuration * sampleRate))
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate)
  const decodedCache = new Map<string, AudioBuffer | null>()

  const getDecoded = async (assetId: string) => {
    if (decodedCache.has(assetId)) return decodedCache.get(assetId) ?? null
    const asset = assets[assetId]
    if (!asset) return null
    const buf = await decodeAssetAudio(asset.url, offline, asset.file)
    decodedCache.set(assetId, buf)
    return buf
  }

  let hasAnyAudio = false

  // Schedule unmuted video clips audio
  for (const clip of videoClips) {
    if (clip.muted || clip.volume <= 0) continue
    const useAi = Boolean(clip.useAiCleanAudio && clip.aiCleanAudioUrl)
    let buf = useAi
      ? await decodeAssetAudio(clip.aiCleanAudioUrl!, offline)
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
  return await offline.startRendering()
}

export async function exportFhdMp4(options: ExportOptions): Promise<Blob> {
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

  onProgress?.(0.02, '오디오 트랙 믹싱 중...')
  const mixedAudio = await renderMixedAudio(
    totalDuration,
    videoClips,
    musicTrackMuted ? null : musicClip,
    assets,
  )

  if (signal?.aborted) throw new DOMException('Export aborted', 'AbortError')

  const hasAudio = mixedAudio !== null && typeof AudioEncoder !== 'undefined'

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width,
      height,
    },
    audio: hasAudio
      ? {
          codec: 'aac',
          numberOfChannels: 2,
          sampleRate: 48000,
        }
      : undefined,
    fastStart: 'in-memory',
  })

  let encoderError: Error | null = null

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err))
    },
  })

  const baseConfig: VideoEncoderConfig = {
    codec: 'avc1.64002a',
    width,
    height,
    bitrate: 12_000_000,
    framerate: fps,
  }
  const candidateConfigs: VideoEncoderConfig[] = [
    {
      ...baseConfig,
      hardwareAcceleration: 'prefer-hardware',
      latencyMode: 'realtime',
    },
    {
      ...baseConfig,
      hardwareAcceleration: 'prefer-hardware',
    },
    baseConfig,
    { ...baseConfig, codec: 'avc1.4d002a' },
    { ...baseConfig, codec: 'avc1.42002a' },
  ]

  let chosenConfig: VideoEncoderConfig = baseConfig
  for (const cfg of candidateConfigs) {
    try {
      const support = await VideoEncoder.isConfigSupported(cfg)
      if (support.supported) {
        chosenConfig = cfg
        break
      }
    } catch {
      // Try next candidate
    }
  }

  videoEncoder.configure(chosenConfig)

  let audioEncoder: AudioEncoder | null = null
  if (hasAudio && mixedAudio) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err))
      },
    })
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      numberOfChannels: 2,
      sampleRate: 48000,
      bitrate: 192_000,
    })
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

  const disposePool = (pool: HTMLVideoElement[]) => {
    for (const v of pool) {
      v.pause()
      v.removeAttribute('src')
      v.load()
      v.remove()
    }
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
        const oldestPool = videoPools.get(oldestKey)
        videoPools.delete(oldestKey)
        if (oldestPool) disposePool(oldestPool)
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
    desynchronized: true,
  }) as CanvasRenderingContext2D | null
  if (!ctx) {
    hiddenHost.remove()
    throw new Error('Canvas 2D 컨텍스트를 생성할 수 없습니다.')
  }

  const waitForEncoderDrain = () =>
    new Promise<void>((resolve) => {
      if (videoEncoder.encodeQueueSize <= 20) {
        resolve()
        return
      }
      const onDequeue = () => {
        if (videoEncoder.encodeQueueSize <= 20) {
          videoEncoder.removeEventListener('dequeue', onDequeue)
          resolve()
        }
      }
      videoEncoder.addEventListener('dequeue', onDequeue)
    })

  type SeekResult = { el: HTMLVideoElement | null; error?: unknown }
  const seekQueue = new Map<number, Promise<SeekResult>>()

  const scheduleFrameSeek = (
    frameIndex: number,
    assetId: string,
    pool: HTMLVideoElement[],
  ) => {
    const t = frameIndex / fps
    const clip = findActiveVideoClip(videoClips, t)
    if (!clip || clip.assetId !== assetId) {
      return
    }
    const el = pool[frameIndex % POOL_SIZE]
    const sourceTime = clip.sourceStart + (t - clip.timelineStart)
    const promise = seekVideo(el, sourceTime, signal).then(
      () => ({ el }),
      (error: unknown) => ({ el: null, error }),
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
    }

    const frameDurationUs = Math.round(1_000_000 / fps)
    let currentAssetId: string | null = null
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

      let videoEl: HTMLVideoElement | null = null
      if (activeClip) {
        const pool = await getOrCreatePool(activeClip.assetId)
        if (pool && pool.length > 0) {
          if (currentAssetId !== activeClip.assetId) {
            seekQueue.clear()
            currentAssetId = activeClip.assetId
          }
          if (!seekQueue.has(f)) {
            scheduleFrameSeek(f, activeClip.assetId, pool)
          }
          for (let k = 1; k < POOL_SIZE; k++) {
            const nf = f + k
            if (nf < totalFrames && !seekQueue.has(nf)) {
              scheduleFrameSeek(nf, activeClip.assetId, pool)
            }
          }
          const pendingSeek = seekQueue.get(f)
          seekQueue.delete(f)
          if (pendingSeek) {
            const seekRes = await pendingSeek
            if (seekRes.error) {
              throw seekRes.error instanceof Error
                ? seekRes.error
                : new Error(String(seekRes.error))
            }
            videoEl = seekRes.el
          }
        }
      }

      renderFrame({
        ctx,
        width,
        height,
        aspectRatio,
        videoElement: videoEl,
        videoClip: activeClip,
        activeTexts,
        cleanPlates,
        currentTime: time,
        showSafeZone: false,
      })

      if (activeClip && currentAssetId === activeClip.assetId) {
        const pool = videoPools.get(activeClip.assetId)
        const nextLookahead = f + POOL_SIZE
        if (pool && nextLookahead < totalFrames && !seekQueue.has(nextLookahead)) {
          scheduleFrameSeek(nextLookahead, activeClip.assetId, pool)
        }
      }

      const frame = new VideoFrame(canvas, {
        timestamp: f * frameDurationUs,
        duration: frameDurationUs,
      })
      if (videoEncoder.state === 'closed') {
        frame.close()
        throw encoderError ?? new Error('VideoEncoder가 예기치 않게 종료되었습니다.')
      }
      videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 })
      frame.close()

      // Event-driven backpressure with zero timer clamp overhead
      if (videoEncoder.encodeQueueSize > 24) {
        await waitForEncoderDrain()
      }

      if (f === 0 || f % 5 === 0 || f === totalFrames - 1) {
        const pct = 0.08 + ((f + 1) / totalFrames) * 0.8
        onProgress?.(
          pct,
          `FHD ${aspectRatio} 인코딩 중 (${f + 1}/${totalFrames} 프레임)`,
        )
      }
    }

    if (audioEncoder && mixedAudio) {
      onProgress?.(0.9, '오디오 인코딩 중...')
      const chunkSize = 1024
      const left = mixedAudio.getChannelData(0)
      const right =
        mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : left
      const totalSamples = mixedAudio.length

      for (let offset = 0; offset < totalSamples; offset += chunkSize) {
        if (signal?.aborted) {
          throw new DOMException('Export aborted', 'AbortError')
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
        audioEncoder.encode(audioData)
        audioData.close()
        if (audioEncoder.encodeQueueSize > 32) {
          await new Promise((r) => setTimeout(r, 2))
        }
      }
    }

    onProgress?.(0.96, 'MP4 파일 마무리 중...')
    if (videoEncoder.state === 'closed') {
      throw encoderError ?? new Error('VideoEncoder가 예기치 않게 종료되었습니다.')
    }
    await videoEncoder.flush()
    if (audioEncoder && audioEncoder.state !== 'closed') {
      await audioEncoder.flush()
    }
    muxer.finalize()

    const { buffer } = muxer.target
    onProgress?.(1, '완료!')
    return new Blob([buffer], { type: 'video/mp4' })
  } finally {
    if (videoEncoder.state !== 'closed') {
      videoEncoder.close()
    }
    if (audioEncoder && audioEncoder.state !== 'closed') {
      audioEncoder.close()
    }
    for (const pool of videoPools.values()) {
      disposePool(pool)
    }
    hiddenHost.remove()
  }
}
