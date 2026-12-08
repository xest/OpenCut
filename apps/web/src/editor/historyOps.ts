import type {
  AspectRatio,
  MusicClip,
  SelectionTarget,
  TextClip,
  VideoClip,
} from './types'

export const MAX_HISTORY_ENTRIES = 100

export interface HistoryState {
  aspectRatio: AspectRatio
  videoClips: VideoClip[]
  textClips: TextClip[]
  musicClip: MusicClip | null
  playhead: number
  selection: SelectionTarget
}

export interface HistoryMeta {
  id: string
  label: string
  timestamp: number
}

export interface HistoryEntry extends HistoryState, HistoryMeta {}

export interface HistoryStackState {
  undo: HistoryEntry[]
  redo: HistoryEntry[]
  currentMeta: HistoryMeta
}

export interface ProjectHistoryData {
  undo: HistoryEntry[]
  redo: HistoryEntry[]
  currentLabel?: string
  currentTimestamp?: number
}

export function stripRuntimeVideoClipFields(clips: VideoClip[]): VideoClip[] {
  return clips.map((c) => ({
    ...c,
    // Blob URLs cannot be serialized across sessions
    aiCleanAudioUrl: undefined,
    useAiCleanAudio: false,
  }))
}

export function sanitizeHistoryEntryForSave(entry: HistoryEntry): HistoryEntry {
  return {
    ...entry,
    videoClips: stripRuntimeVideoClipFields(entry.videoClips),
  }
}

/**
 * Enforce an upper bound across `undo.length + redo.length`.
 * Preserves the most recent undo entries first, then allocates any remaining
 * budget to the closest redo entries (at the tail of `redo`).
 */
export function trimHistoryForLimit(
  undo: HistoryEntry[],
  redo: HistoryEntry[],
  limit = MAX_HISTORY_ENTRIES,
): { undo: HistoryEntry[]; redo: HistoryEntry[] } {
  const safeLimit = Math.max(0, Math.floor(limit))
  if (safeLimit === 0) {
    return { undo: [], redo: [] }
  }
  const trimmedUndo = undo.slice(-safeLimit)
  const redoBudget = Math.max(0, safeLimit - trimmedUndo.length)
  const trimmedRedo = redoBudget > 0 ? redo.slice(-redoBudget) : []
  return { undo: trimmedUndo, redo: trimmedRedo }
}

/**
 * Produce chronological history entries from oldest (index 0) to newest,
 * inserting the live `currentState` at `currentIndex = stack.undo.length`.
 */
export function buildChronologicalHistory(
  stack: HistoryStackState,
  currentState: HistoryState,
): { entries: HistoryEntry[]; currentIndex: number } {
  const entries: HistoryEntry[] = [
    ...stack.undo,
    { ...stack.currentMeta, ...currentState },
    ...[...stack.redo].reverse(),
  ]
  return {
    entries,
    currentIndex: stack.undo.length,
  }
}

/**
 * Jump to an arbitrary chronological history index, splitting entries around
 * `targetIndex` into the resulting `undo` and `redo` stacks.
 */
export function jumpToHistoryIndex(
  stack: HistoryStackState,
  currentState: HistoryState,
  targetIndex: number,
): { nextStack: HistoryStackState; targetState: HistoryEntry } | null {
  const { entries, currentIndex } = buildChronologicalHistory(
    stack,
    currentState,
  )
  if (
    targetIndex < 0 ||
    targetIndex >= entries.length ||
    targetIndex === currentIndex
  ) {
    return null
  }
  const target = entries[targetIndex]
  const nextUndo = entries.slice(0, targetIndex)
  const nextRedo = entries.slice(targetIndex + 1).reverse()
  return {
    nextStack: {
      undo: nextUndo,
      redo: nextRedo,
      currentMeta: {
        id: target.id,
        label: target.label,
        timestamp: target.timestamp,
      },
    },
    targetState: target,
  }
}

function normalizeSelectionTarget(raw: unknown): SelectionTarget {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as { kind?: unknown; id?: unknown }
  if (
    (obj.kind === 'video' || obj.kind === 'text' || obj.kind === 'music') &&
    typeof obj.id === 'string'
  ) {
    return { kind: obj.kind, id: obj.id }
  }
  return null
}

function normalizeHistoryEntry(
  raw: unknown,
  fallbackId: string,
): HistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Partial<HistoryEntry>
  if (!Array.isArray(obj.videoClips)) return null
  return {
    id: typeof obj.id === 'string' && obj.id ? obj.id : fallbackId,
    label: typeof obj.label === 'string' && obj.label ? obj.label : '편집',
    timestamp:
      typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)
        ? obj.timestamp
        : 0,
    aspectRatio: obj.aspectRatio === '9:16' ? '9:16' : '16:9',
    videoClips: stripRuntimeVideoClipFields(obj.videoClips),
    textClips: Array.isArray(obj.textClips) ? obj.textClips : [],
    musicClip:
      obj.musicClip && typeof obj.musicClip === 'object' ? obj.musicClip : null,
    playhead:
      typeof obj.playhead === 'number' && Number.isFinite(obj.playhead)
        ? obj.playhead
        : 0,
    selection: normalizeSelectionTarget(obj.selection),
  }
}

export function parseHistoryData(
  raw: unknown,
  limit = MAX_HISTORY_ENTRIES,
): ProjectHistoryData | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as {
    undo?: unknown
    redo?: unknown
    currentLabel?: unknown
    currentTimestamp?: unknown
  }
  const rawUndo = Array.isArray(obj.undo) ? obj.undo : []
  const rawRedo = Array.isArray(obj.redo) ? obj.redo : []

  const parsedUndo = rawUndo
    .map((entry, idx) => normalizeHistoryEntry(entry, `hist-u-${idx}`))
    .filter((entry): entry is HistoryEntry => entry !== null)
  const parsedRedo = rawRedo
    .map((entry, idx) => normalizeHistoryEntry(entry, `hist-r-${idx}`))
    .filter((entry): entry is HistoryEntry => entry !== null)

  const trimmed = trimHistoryForLimit(parsedUndo, parsedRedo, limit)
  return {
    undo: trimmed.undo,
    redo: trimmed.redo,
    ...(typeof obj.currentLabel === 'string' && obj.currentLabel
      ? { currentLabel: obj.currentLabel }
      : {}),
    ...(typeof obj.currentTimestamp === 'number' &&
    Number.isFinite(obj.currentTimestamp)
      ? { currentTimestamp: obj.currentTimestamp }
      : {}),
  }
}

function filterEntryByValidAssets(
  entry: HistoryEntry,
  validAssetIds: Set<string>,
): HistoryEntry {
  const videoClips = entry.videoClips.filter((c) =>
    validAssetIds.has(c.assetId),
  )
  const musicClip =
    entry.musicClip && validAssetIds.has(entry.musicClip.assetId)
      ? entry.musicClip
      : null

  let selection = entry.selection
  if (selection?.kind === 'video') {
    if (!videoClips.some((c) => c.id === selection?.id)) selection = null
  } else if (selection?.kind === 'music') {
    if (!musicClip || musicClip.id !== selection.id) selection = null
  } else if (selection?.kind === 'text') {
    if (!entry.textClips.some((t) => t.id === selection?.id)) selection = null
  }

  return {
    ...entry,
    videoClips,
    musicClip,
    selection,
  }
}

export function filterHistoryByValidAssets(
  history: ProjectHistoryData,
  validAssetIds: Set<string>,
): ProjectHistoryData {
  return {
    ...history,
    undo: history.undo.map((e) => filterEntryByValidAssets(e, validAssetIds)),
    redo: history.redo.map((e) => filterEntryByValidAssets(e, validAssetIds)),
  }
}
