import {
  MAX_HISTORY_ENTRIES,
  parseHistoryData,
  sanitizeHistoryEntryForSave,
  stripRuntimeVideoClipFields,
  trimHistoryForLimit,
  type ProjectHistoryData,
} from './historyOps'
import type { AspectRatio, MediaAsset, MusicClip, TextClip, VideoClip } from './types'

export { MAX_HISTORY_ENTRIES, type ProjectHistoryData }

export interface ProjectAssetManifest {
  id: string
  name: string
  kind: 'video' | 'audio'
  size: number
  duration: number
  width: number
  height: number
  resolutionTag: string
  relativePath?: string
}

export interface ProjectFileV1 {
  version: 1
  savedAt: string
  aspectRatio: AspectRatio
  playhead: number
  assets: ProjectAssetManifest[]
  videoClips: VideoClip[]
  textClips: TextClip[]
  musicClip: MusicClip | null
  history?: ProjectHistoryData
}

const AUTOSAVE_DB_NAME = 'myopencut_db'
const AUTOSAVE_STORE = 'autosave'
const HANDLE_STORE = 'handles'
const AUTOSAVE_KEY = 'latest_project_v1'
const LAST_WORKSPACE_DIR_KEY = 'workspace-last'
const LAST_PROJECT_FILE_KEY = 'project-file-last'

/** Format local date as `YYMMDD_kremble` for default project filenames. */
export function formatDefaultProjectName(date = new Date()): string {
  const yy = String(date.getFullYear() % 100).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yy}${mm}${dd}_kremble`
}

export function computeProjectSignature(params: {
  aspectRatio: AspectRatio
  videoClips: VideoClip[]
  textClips: TextClip[]
  musicClip: MusicClip | null
}): string {
  return JSON.stringify({
    aspectRatio: params.aspectRatio,
    videoClips: params.videoClips.map(
      ({ aiCleanAudioUrl: _u, useAiCleanAudio: _use, ...rest }) => rest,
    ),
    textClips: params.textClips,
    musicClip: params.musicClip,
  })
}

export function serializeProject(params: {
  aspectRatio: AspectRatio
  playhead: number
  assets: Record<string, MediaAsset>
  videoClips: VideoClip[]
  textClips: TextClip[]
  musicClip: MusicClip | null
  history?: ProjectHistoryData
}): ProjectFileV1 {
  const manifestAssets: ProjectAssetManifest[] = Object.values(params.assets).map(
    (a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      size: a.file.size,
      duration: a.duration,
      width: a.width,
      height: a.height,
      resolutionTag: a.resolutionTag,
      ...(a.relativePath ? { relativePath: a.relativePath } : {}),
    }),
  )

  let serializedHistory: ProjectHistoryData | undefined
  if (params.history) {
    const trimmed = trimHistoryForLimit(
      params.history.undo,
      params.history.redo,
      MAX_HISTORY_ENTRIES,
    )
    serializedHistory = {
      undo: trimmed.undo.map(sanitizeHistoryEntryForSave),
      redo: trimmed.redo.map(sanitizeHistoryEntryForSave),
      ...(params.history.currentLabel
        ? { currentLabel: params.history.currentLabel }
        : {}),
      ...(typeof params.history.currentTimestamp === 'number'
        ? { currentTimestamp: params.history.currentTimestamp }
        : {}),
    }
  }

  return {
    version: 1,
    savedAt: new Date().toISOString(),
    aspectRatio: params.aspectRatio,
    playhead: params.playhead,
    assets: manifestAssets,
    videoClips: stripRuntimeVideoClipFields(params.videoClips),
    textClips: params.textClips,
    musicClip: params.musicClip,
    ...(serializedHistory ? { history: serializedHistory } : {}),
  }
}

export async function saveBlobWithPicker(
  blob: Blob,
  suggestedName: string,
  description: string,
  mime: string,
  extensions: string[],
  startIn?: FileSystemHandle | null,
): Promise<boolean> {
  const win = window as Window & {
    showSaveFilePicker?: (opts?: unknown) => Promise<{
      createWritable: () => Promise<{
        write: (data: Blob) => Promise<void>
        close: () => Promise<void>
      }>
    }>
  }
  if (typeof win.showSaveFilePicker === 'function') {
    const pickerTypes = [{ description, accept: { [mime]: extensions } }]
    try {
      let handle: {
        createWritable: () => Promise<{
          write: (data: Blob) => Promise<void>
          close: () => Promise<void>
        }>
      }
      try {
        handle = await win.showSaveFilePicker({
          suggestedName,
          ...(startIn ? { startIn } : {}),
          types: pickerTypes,
        })
      } catch (innerErr) {
        if ((innerErr as Error).name === 'AbortError') throw innerErr
        handle = await win.showSaveFilePicker({
          suggestedName,
          types: pickerTypes,
        })
      }
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      return true
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        return false
      }
      // Fall back to anchor download if picker fails
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  a.click()
  URL.revokeObjectURL(url)
  return true
}

export async function saveProjectWithHandle(
  project: ProjectFileV1,
  existingHandle: FileSystemFileHandle | null,
  forceSaveAs = false,
  startInDir?: FileSystemHandle | null,
  currentFileName?: string | null,
): Promise<{
  saved: boolean
  handle: FileSystemFileHandle | null
  cancelled?: boolean
}> {
  const json = JSON.stringify(project, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const suggestedName =
    currentFileName || existingHandle?.name || `${formatDefaultProjectName()}.json`

  const win = window as Window & {
    showSaveFilePicker?: (opts?: unknown) => Promise<FileSystemFileHandle>
  }

  if (!forceSaveAs && existingHandle) {
    try {
      const writable = await existingHandle.createWritable()
      await writable.write(blob)
      await writable.close()
      return { saved: true, handle: existingHandle }
    } catch {
      // Fall through to picker if handle permission expired
    }
  }

  if (typeof win.showSaveFilePicker === 'function') {
    const pickerTypes = [
      {
        description: 'KrembleCut 프로젝트 파일',
        accept: { 'application/json': ['.json'] },
      },
    ]
    const startInTarget = startInDir ?? existingHandle ?? undefined
    try {
      let handle: FileSystemFileHandle
      try {
        handle = await win.showSaveFilePicker({
          suggestedName,
          ...(startInTarget ? { startIn: startInTarget } : {}),
          types: pickerTypes,
        })
      } catch (innerErr) {
        if ((innerErr as Error).name === 'AbortError') throw innerErr
        handle = await win.showSaveFilePicker({
          suggestedName,
          types: pickerTypes,
        })
      }
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      return { saved: true, handle }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        return { saved: false, handle: existingHandle, cancelled: true }
      }
    }
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = suggestedName
  a.click()
  URL.revokeObjectURL(url)
  return { saved: true, handle: existingHandle }
}

export async function downloadProjectJson(
  project: ProjectFileV1,
  filename?: string,
): Promise<boolean> {
  const json = JSON.stringify(project, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  return saveBlobWithPicker(
    blob,
    filename ?? `${formatDefaultProjectName()}.json`,
    'KrembleCut 프로젝트 파일',
    'application/json',
    ['.json'],
  )
}

export function parseProjectJson(raw: string): ProjectFileV1 {
  const data = JSON.parse(raw) as Partial<ProjectFileV1>
  if (data.version !== 1 || !Array.isArray(data.videoClips)) {
    throw new Error('올바른 KrembleCut 프로젝트 파일(.json)이 아닙니다.')
  }
  const history = parseHistoryData(data.history, MAX_HISTORY_ENTRIES)
  return {
    version: 1,
    savedAt: data.savedAt ?? new Date().toISOString(),
    aspectRatio: data.aspectRatio === '9:16' ? '9:16' : '16:9',
    playhead: typeof data.playhead === 'number' ? data.playhead : 0,
    assets: Array.isArray(data.assets) ? data.assets : [],
    videoClips: data.videoClips,
    textClips: Array.isArray(data.textClips) ? data.textClips : [],
    musicClip: data.musicClip ?? null,
    ...(history ? { history } : {}),
  }
}

function openAutosaveDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(AUTOSAVE_DB_NAME, 2)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(AUTOSAVE_STORE)) {
        db.createObjectStore(AUTOSAVE_STORE)
      }
      if (!db.objectStoreNames.contains(HANDLE_STORE)) {
        db.createObjectStore(HANDLE_STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function saveAssetHandle(
  key: string,
  handle: FileSystemFileHandle,
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return
  try {
    const db = await openAutosaveDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite')
      tx.objectStore(HANDLE_STORE).put(handle, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore storage errors
  }
}

export async function computeRelativePath(
  dirHandle: FileSystemDirectoryHandle | null | undefined,
  fileHandle: FileSystemFileHandle | null | undefined,
): Promise<string | undefined> {
  if (!dirHandle || !fileHandle) return undefined
  try {
    const resolved = await (
      dirHandle as FileSystemDirectoryHandle & {
        resolve?: (descendant: FileSystemHandle) => Promise<string[] | null>
      }
    ).resolve?.(fileHandle)
    if (resolved && resolved.length > 0) {
      return resolved.join('/')
    }
  } catch {
    // Unrelated directory or cross-drive handle
  }
  return undefined
}

async function readHandleFileWithPermission(
  handle: FileSystemFileHandle,
): Promise<File | null> {
  const h = handle as FileSystemFileHandle & {
    queryPermission?: (opts: { mode: 'read' }) => Promise<string>
    requestPermission?: (opts: { mode: 'read' }) => Promise<string>
  }
  try {
    let perm = h.queryPermission
      ? await h.queryPermission({ mode: 'read' })
      : 'granted'
    if (perm !== 'granted' && h.requestPermission) {
      perm = await h.requestPermission({ mode: 'read' })
    }
    if (perm === 'granted') {
      return await h.getFile()
    }
  } catch {
    // Ignore inaccessible handle
  }
  return null
}

async function getFileFromRelativePath(
  dirHandle: FileSystemDirectoryHandle,
  relPath: string,
): Promise<FileSystemFileHandle | null> {
  const parts = relPath.split(/[\\/]+/).filter(Boolean)
  if (parts.length === 0) return null
  try {
    let cur: FileSystemDirectoryHandle = dirHandle
    for (let i = 0; i < parts.length - 1; i++) {
      cur = await cur.getDirectoryHandle(parts[i])
    }
    return await cur.getFileHandle(parts[parts.length - 1])
  } catch {
    return null
  }
}

export async function saveAssetHandlesForFile(
  assetId: string,
  file: Pick<File, 'name' | 'size'>,
  handle: FileSystemFileHandle,
): Promise<void> {
  await Promise.all([
    saveAssetHandle(assetId, handle),
    saveAssetHandle(`${file.name}::${file.size}`, handle),
    saveAssetHandle(`name:${file.name.toLowerCase()}`, handle),
  ])
}

export async function resolveSavedAssetFiles(
  manifest: ProjectAssetManifest[],
  workspaceDirHandle?: FileSystemDirectoryHandle | null,
): Promise<Map<string, File>> {
  const result = new Map<string, File>()
  if (typeof window === 'undefined' || manifest.length === 0) {
    return result
  }

  // 1. Check workspace directory first via relativePath or direct filename
  if (workspaceDirHandle) {
    for (const meta of manifest) {
      const candidates = [
        ...(meta.relativePath ? [meta.relativePath] : []),
        meta.name,
      ]
      for (const rel of candidates) {
        const fh = await getFileFromRelativePath(workspaceDirHandle, rel)
        if (!fh) continue
        const file = await readHandleFileWithPermission(fh)
        if (file) {
          result.set(meta.id, file)
          break
        }
      }
    }
  }

  if (!window.indexedDB || result.size === manifest.length) {
    return result
  }

  // 2. Check persisted FileSystemFileHandles in IndexedDB
  try {
    const db = await openAutosaveDb()
    const entries: { key: string; handle: FileSystemFileHandle }[] =
      await new Promise((resolve) => {
        const tx = db.transaction(HANDLE_STORE, 'readonly')
        const store = tx.objectStore(HANDLE_STORE)
        const out: { key: string; handle: FileSystemFileHandle }[] = []
        const req = store.openCursor()
        req.onsuccess = () => {
          const cursor = req.result
          if (cursor) {
            out.push({
              key: String(cursor.key),
              handle: cursor.value as FileSystemFileHandle,
            })
            cursor.continue()
          } else {
            resolve(out)
          }
        }
        req.onerror = () => resolve([])
      })
    db.close()

    for (const meta of manifest) {
      if (result.has(meta.id)) continue
      const byId = entries.find((e) => e.key === meta.id)
      const bySignature = entries.find(
        (e) => e.key === `${meta.name}::${meta.size}`,
      )
      const byName = entries.find(
        (e) => e.key === `name:${meta.name.toLowerCase()}`,
      )
      const entry = byId ?? bySignature ?? byName
      if (!entry) continue
      const file = await readHandleFileWithPermission(entry.handle)
      if (file) {
        result.set(meta.id, file)
      }
    }
  } catch {
    // Ignore DB errors
  }
  return result
}

export async function resolveAssetsFromDirectory(
  dirHandle: FileSystemDirectoryHandle,
  manifest: ProjectAssetManifest[],
): Promise<Map<string, File>> {
  const result = new Map<string, File>()
  if (manifest.length === 0) return result

  type IterableDirHandle = FileSystemDirectoryHandle & {
    values?: () => AsyncIterable<FileSystemHandle>
  }

  const collected: { handle: FileSystemFileHandle; file: File }[] = []

  const scanDir = async (dir: FileSystemDirectoryHandle, depth: number) => {
    const iter = (dir as IterableDirHandle).values?.()
    if (!iter) return
    for await (const entry of iter) {
      if (entry.kind === 'file') {
        try {
          const fh = entry as FileSystemFileHandle
          const file = await fh.getFile()
          collected.push({ handle: fh, file })
        } catch {
          // Skip unreadable file
        }
      } else if (entry.kind === 'directory' && depth < 2) {
        await scanDir(entry as FileSystemDirectoryHandle, depth + 1)
      }
    }
  }

  try {
    await scanDir(dirHandle, 0)
  } catch {
    return result
  }

  for (const meta of manifest) {
    const exact = collected.find(
      (item) =>
        item.file.name === meta.name &&
        (meta.size ? item.file.size === meta.size : true),
    )
    const byName =
      exact ??
      collected.find(
        (item) => item.file.name.toLowerCase() === meta.name.toLowerCase(),
      )
    if (byName) {
      result.set(meta.id, byName.file)
      void saveAssetHandlesForFile(meta.id, byName.file, byName.handle)
    }
  }

  return result
}

async function ensureDirReadWritePermission(
  dirHandle: FileSystemDirectoryHandle,
): Promise<boolean> {
  const h = dirHandle as FileSystemDirectoryHandle & {
    queryPermission?: (opts: { mode: 'readwrite' }) => Promise<string>
    requestPermission?: (opts: { mode: 'readwrite' }) => Promise<string>
  }
  try {
    let perm = h.queryPermission
      ? await h.queryPermission({ mode: 'readwrite' })
      : 'granted'
    if (perm !== 'granted' && h.requestPermission) {
      perm = await h.requestPermission({ mode: 'readwrite' })
    }
    return perm === 'granted'
  } catch {
    return false
  }
}

export async function saveWorkspaceDirHandle(
  projectFileName: string,
  dirHandle: FileSystemDirectoryHandle,
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return
  try {
    const db = await openAutosaveDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite')
      const store = tx.objectStore(HANDLE_STORE)
      if (projectFileName.trim()) {
        store.put(dirHandle, `workspace-file:${projectFileName.trim().toLowerCase()}`)
      }
      store.put(dirHandle, `workspace-dir:${dirHandle.name.toLowerCase()}`)
      store.put(dirHandle, LAST_WORKSPACE_DIR_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore storage errors
  }
}

export async function saveLastProjectFileHandle(
  handle: FileSystemFileHandle,
): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return
  try {
    const db = await openAutosaveDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite')
      tx.objectStore(HANDLE_STORE).put(handle, LAST_PROJECT_FILE_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore storage errors
  }
}

export async function loadLastWorkspaceStartIn(): Promise<FileSystemHandle | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return null
  try {
    const db = await openAutosaveDb()
    const entries: { key: string; handle: FileSystemHandle }[] =
      await new Promise((resolve) => {
        const tx = db.transaction(HANDLE_STORE, 'readonly')
        const store = tx.objectStore(HANDLE_STORE)
        const out: { key: string; handle: FileSystemHandle }[] = []
        const req = store.openCursor()
        req.onsuccess = () => {
          const cursor = req.result
          if (cursor) {
            const key = String(cursor.key)
            if (
              key === LAST_WORKSPACE_DIR_KEY ||
              key === LAST_PROJECT_FILE_KEY ||
              key.startsWith('workspace-dir:') ||
              key.startsWith('workspace-file:')
            ) {
              out.push({
                key,
                handle: cursor.value as FileSystemHandle,
              })
            }
            cursor.continue()
          } else {
            resolve(out)
          }
        }
        req.onerror = () => resolve([])
      })
    db.close()

    const byLastDir = entries.find((e) => e.key === LAST_WORKSPACE_DIR_KEY)
    if (byLastDir?.handle) return byLastDir.handle

    const byLastFile = entries.find((e) => e.key === LAST_PROJECT_FILE_KEY)
    if (byLastFile?.handle) return byLastFile.handle

    const fallbackDir = entries.find(
      (e) =>
        e.key.startsWith('workspace-dir:') || e.key.startsWith('workspace-file:'),
    )
    return fallbackDir?.handle ?? null
  } catch {
    return null
  }
}

export async function resolveWorkspaceDirHandle(
  projectFileName: string,
  projectFileHandle?: FileSystemFileHandle | null,
): Promise<FileSystemDirectoryHandle | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return null
  try {
    const db = await openAutosaveDb()
    const entries: { key: string; handle: FileSystemDirectoryHandle }[] =
      await new Promise((resolve) => {
        const tx = db.transaction(HANDLE_STORE, 'readonly')
        const store = tx.objectStore(HANDLE_STORE)
        const out: { key: string; handle: FileSystemDirectoryHandle }[] = []
        const req = store.openCursor()
        req.onsuccess = () => {
          const cursor = req.result
          if (cursor) {
            const key = String(cursor.key)
            if (
              key.startsWith('workspace-file:') ||
              key.startsWith('workspace-dir:')
            ) {
              out.push({
                key,
                handle: cursor.value as FileSystemDirectoryHandle,
              })
            }
            cursor.continue()
          } else {
            resolve(out)
          }
        }
        req.onerror = () => resolve([])
      })
    db.close()

    if (projectFileHandle) {
      for (const entry of entries) {
        try {
          const resolved = await (
            entry.handle as FileSystemDirectoryHandle & {
              resolve?: (descendant: FileSystemHandle) => Promise<string[] | null>
            }
          ).resolve?.(projectFileHandle)
          if (resolved && resolved.length > 0) {
            if (await ensureDirReadWritePermission(entry.handle)) {
              return entry.handle
            }
          }
        } catch {
          // Ignore inaccessible or unrelated directory handle
        }
      }
    }

    const byName = entries.find(
      (e) => e.key === `workspace-file:${projectFileName.trim().toLowerCase()}`,
    )
    if (byName && (await ensureDirReadWritePermission(byName.handle))) {
      return byName.handle
    }
  } catch {
    // Ignore DB errors
  }
  return null
}

export async function saveFileInDirectory(
  dirHandle: FileSystemDirectoryHandle,
  fileName: string,
  blob: Blob,
): Promise<boolean> {
  try {
    const granted = await ensureDirReadWritePermission(dirHandle)
    if (!granted) return false
    const fileHandle = await dirHandle.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(blob)
    await writable.close()
    return true
  } catch {
    return false
  }
}

export async function saveAutosaveProject(project: ProjectFileV1): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return
  try {
    const db = await openAutosaveDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUTOSAVE_STORE, 'readwrite')
      tx.objectStore(AUTOSAVE_STORE).put(project, AUTOSAVE_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore IndexedDB errors in private mode
  }
}

export async function loadAutosaveProject(): Promise<ProjectFileV1 | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return null
  try {
    const db = await openAutosaveDb()
    const result = await new Promise<ProjectFileV1 | null>((resolve, reject) => {
      const tx = db.transaction(AUTOSAVE_STORE, 'readonly')
      const req = tx.objectStore(AUTOSAVE_STORE).get(AUTOSAVE_KEY)
      req.onsuccess = () => resolve((req.result as ProjectFileV1) ?? null)
      req.onerror = () => reject(req.error)
    })
    db.close()
    return result
  } catch {
    return null
  }
}

export async function clearAutosaveProject(): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return
  try {
    const db = await openAutosaveDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUTOSAVE_STORE, 'readwrite')
      tx.objectStore(AUTOSAVE_STORE).delete(AUTOSAVE_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore
  }
}
