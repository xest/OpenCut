import { describe, expect, it } from 'vitest'
import {
  buildChronologicalHistory,
  filterHistoryByValidAssets,
  jumpToHistoryIndex,
  MAX_HISTORY_ENTRIES,
  trimHistoryForLimit,
  type HistoryEntry,
  type HistoryState,
} from './historyOps'
import { parseProjectJson, serializeProject } from './projectStorage'
import type { MediaAsset, TextClip, VideoClip } from './types'

function makeVideoClip(id: string, assetId = 'asset-1'): VideoClip {
  return {
    id,
    assetId,
    name: `${id}.mp4`,
    timelineStart: 0,
    duration: 5,
    sourceStart: 0,
    sourceDuration: 5,
    fitMode: 'contain',
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    volume: 0.5,
    muted: false,
  }
}

function makeTextClip(id: string, text = 'hello'): TextClip {
  return {
    id,
    text,
    defaultColor: '#FFFFFF',
    charColors: {},
    fontSize: 64,
    fontWeight: 700,
    strokeColor: '#000000',
    strokeWidth: 6.4,
    backgroundColor: '',
    timelineStart: 0,
    duration: 3,
    layer: 0,
    x: 0.5,
    y: 0.86,
    align: 'center',
  }
}

function makeEntry(
  id: string,
  label: string,
  timestamp: number,
  overrides: Partial<HistoryState> = {},
): HistoryEntry {
  return {
    id,
    label,
    timestamp,
    aspectRatio: '16:9',
    videoClips: [],
    textClips: [],
    musicClip: null,
    playhead: 0,
    selection: null,
    ...overrides,
  }
}

describe('historyOps', () => {
  it('enforces the 100-entry limit across undo and redo stacks', () => {
    const undo = Array.from({ length: 90 }, (_, i) =>
      makeEntry(`u-${i}`, `undo-${i}`, 1000 + i),
    )
    const redo = Array.from({ length: 30 }, (_, i) =>
      makeEntry(`r-${i}`, `redo-${i}`, 2000 + i),
    )

    const trimmed = trimHistoryForLimit(undo, redo, MAX_HISTORY_ENTRIES)
    expect(trimmed.undo).toHaveLength(90)
    expect(trimmed.redo).toHaveLength(10)
    expect(trimmed.redo[0]?.id).toBe('r-20')
    expect(trimmed.redo[9]?.id).toBe('r-29')
    expect(trimmed.undo.length + trimmed.redo.length).toBe(100)

    const manyUndo = Array.from({ length: 120 }, (_, i) =>
      makeEntry(`u-${i}`, `undo-${i}`, 1000 + i),
    )
    const trimmedUndoOnly = trimHistoryForLimit(
      manyUndo,
      redo,
      MAX_HISTORY_ENTRIES,
    )
    expect(trimmedUndoOnly.undo).toHaveLength(100)
    expect(trimmedUndoOnly.undo[0]?.id).toBe('u-20')
    expect(trimmedUndoOnly.redo).toHaveLength(0)
  })

  it('builds chronological timeline and jumps backward/forward including aspectRatio', () => {
    const step0 = makeEntry('h-0', '새 프로젝트', 1000, {
      aspectRatio: '16:9',
      videoClips: [],
    })
    const step1 = makeEntry('h-1', '비디오 추가', 2000, {
      aspectRatio: '16:9',
      videoClips: [makeVideoClip('v1')],
    })
    const step3 = makeEntry('h-3', '화면 비율 변경 (9:16)', 4000, {
      aspectRatio: '9:16',
      videoClips: [{ ...makeVideoClip('v1'), fitMode: 'cover' }],
      textClips: [makeTextClip('t1', 'updated')],
    })

    const currentState: HistoryState = {
      aspectRatio: '16:9',
      videoClips: [makeVideoClip('v1')],
      textClips: [makeTextClip('t1', 'initial')],
      musicClip: null,
      playhead: 1.5,
      selection: { kind: 'text', id: 't1' },
    }
    const stack = {
      undo: [step0, step1],
      redo: [step3],
      currentMeta: { id: 'h-2', label: '캡션 추가', timestamp: 3000 },
    }

    const chrono = buildChronologicalHistory(stack, currentState)
    expect(chrono.currentIndex).toBe(2)
    expect(chrono.entries.map((e) => e.label)).toEqual([
      '새 프로젝트',
      '비디오 추가',
      '캡션 추가',
      '화면 비율 변경 (9:16)',
    ])

    // Same index is a no-op
    expect(jumpToHistoryIndex(stack, currentState, 2)).toBeNull()
    expect(jumpToHistoryIndex(stack, currentState, -1)).toBeNull()
    expect(jumpToHistoryIndex(stack, currentState, 99)).toBeNull()

    // Jump backward to step 0
    const backRes = jumpToHistoryIndex(stack, currentState, 0)
    expect(backRes).not.toBeNull()
    expect(backRes?.targetState.id).toBe('h-0')
    expect(backRes?.nextStack.undo).toHaveLength(0)
    expect(backRes?.nextStack.redo.map((e) => e.id)).toEqual([
      'h-3',
      'h-2',
      'h-1',
    ])

    // Jump forward from step 0 to step 3 (9:16)
    const forwardRes = jumpToHistoryIndex(
      backRes!.nextStack,
      backRes!.targetState,
      3,
    )
    expect(forwardRes).not.toBeNull()
    expect(forwardRes?.targetState.aspectRatio).toBe('9:16')
    expect(forwardRes?.targetState.videoClips[0]?.fitMode).toBe('cover')
    expect(forwardRes?.nextStack.undo.map((e) => e.id)).toEqual([
      'h-0',
      'h-1',
      'h-2',
    ])
    expect(forwardRes?.nextStack.redo).toHaveLength(0)
  })

  it('round-trips history through serializeProject and parseProjectJson, capping at 100 and stripping Blob URLs', () => {
    const asset: MediaAsset = {
      id: 'asset-1',
      name: 'clip.mp4',
      kind: 'video',
      url: 'blob:http://localhost/1',
      file: new File(['abc'], 'clip.mp4', { type: 'video/mp4' }),
      duration: 5,
      width: 1920,
      height: 1080,
      resolutionTag: 'FHD',
    }
    const undo = Array.from({ length: 115 }, (_, i) =>
      makeEntry(`u-${i}`, `작업 ${i}`, 10000 + i, {
        videoClips: [
          {
            ...makeVideoClip('v1'),
            aiCleanAudioUrl: 'blob:http://localhost/audio',
            useAiCleanAudio: true,
          },
        ],
      }),
    )

    const serialized = serializeProject({
      aspectRatio: '16:9',
      playhead: 2.5,
      assets: { 'asset-1': asset },
      videoClips: [makeVideoClip('v1')],
      textClips: [makeTextClip('t1')],
      musicClip: null,
      history: {
        undo,
        redo: [],
        currentLabel: '캡션 추가',
        currentTimestamp: 99999,
      },
    })

    expect(serialized.history?.undo).toHaveLength(100)
    expect(serialized.history?.undo[0]?.id).toBe('u-15')
    expect(
      serialized.history?.undo[0]?.videoClips[0]?.aiCleanAudioUrl,
    ).toBeUndefined()
    expect(serialized.history?.undo[0]?.videoClips[0]?.useAiCleanAudio).toBe(
      false,
    )

    const parsed = parseProjectJson(JSON.stringify(serialized))
    expect(parsed.history?.undo).toHaveLength(100)
    expect(parsed.history?.currentLabel).toBe('캡션 추가')
    expect(parsed.history?.currentTimestamp).toBe(99999)

    // Backward compatibility: legacy v1 JSON without history field
    const legacyJson = JSON.stringify({
      version: 1,
      savedAt: '2026-01-01T00:00:00.000Z',
      aspectRatio: '9:16',
      playhead: 1,
      assets: [],
      videoClips: [],
      textClips: [],
      musicClip: null,
    })
    const parsedLegacy = parseProjectJson(legacyJson)
    expect(parsedLegacy.aspectRatio).toBe('9:16')
    expect(parsedLegacy.history).toBeUndefined()
  })

  it('filters history entries by valid asset IDs', () => {
    const filtered = filterHistoryByValidAssets(
      {
        undo: [
          makeEntry('u1', '편집', 1000, {
            videoClips: [
              makeVideoClip('v1', 'asset-ok'),
              makeVideoClip('v2', 'asset-missing'),
            ],
            musicClip: {
              id: 'm1',
              assetId: 'music-missing',
              name: 'bgm.mp3',
              sourceDuration: 60,
              volume: 0.5,
              fadeInSec: 1,
              fadeOutSec: 1,
              loop: true,
              enabled: true,
            },
            selection: { kind: 'video', id: 'v2' },
          }),
        ],
        redo: [],
      },
      new Set(['asset-ok']),
    )

    expect(filtered.undo[0]?.videoClips.map((c) => c.id)).toEqual(['v1'])
    expect(filtered.undo[0]?.musicClip).toBeNull()
    expect(filtered.undo[0]?.selection).toBeNull()
  })
})
