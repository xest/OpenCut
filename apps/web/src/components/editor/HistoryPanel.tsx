import { History, Redo2, Undo2 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import type { HistoryEntry } from '#/editor/historyOps'

interface HistoryPanelProps {
  entries: HistoryEntry[]
  currentIndex: number
  maxEntries: number
  onJump: (index: number) => void
  onUndo: () => void
  onRedo: () => void
}

function formatHistoryTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '-'
  const d = new Date(timestamp)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

export function HistoryPanel({
  entries,
  currentIndex,
  maxEntries,
  onJump,
  onUndo,
  onRedo,
}: HistoryPanelProps) {
  const canUndo = currentIndex > 0
  const canRedo = currentIndex < entries.length - 1
  const storedCount = Math.max(0, entries.length - 1)

  return (
    <div className="flex flex-col h-full min-h-0 gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!canUndo}
            onClick={onUndo}
            className="h-7 px-2 border-zinc-700 text-zinc-200 text-[11px]"
            title="실행 취소 (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5 mr-1" />
            실행 취소
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!canRedo}
            onClick={onRedo}
            className="h-7 px-2 border-zinc-700 text-zinc-200 text-[11px]"
            title="다시 실행 (Ctrl+Shift+Z)"
          >
            <Redo2 className="w-3.5 h-3.5 mr-1" />
            다시 실행
          </Button>
        </div>
        <span
          className="text-[10px] font-mono text-zinc-400 bg-zinc-900 border border-zinc-800 rounded px-1.5 py-0.5"
          title="Undo/Redo 합산 최대 보관 개수"
        >
          {storedCount}/{maxEntries}
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
        {entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-zinc-500 text-xs gap-2">
            <History className="w-5 h-5 opacity-60" />
            <span>기록된 작업 내역이 없습니다.</span>
          </div>
        ) : (
          entries.map((entry, idx) => {
            const isCurrent = idx === currentIndex
            const isFuture = idx > currentIndex
            return (
              <button
                key={`${entry.id}-${idx}`}
                type="button"
                onClick={() => {
                  if (!isCurrent) onJump(idx)
                }}
                className={`w-full text-left rounded-md border px-2.5 py-1.5 transition-colors flex items-center justify-between gap-2 ${
                  isCurrent
                    ? 'bg-sky-600/20 border-sky-500/50 text-sky-100 font-medium cursor-default'
                    : isFuture
                      ? 'bg-zinc-950/40 border-zinc-800/60 text-zinc-500 opacity-60 hover:opacity-100 hover:bg-zinc-800/50 hover:text-zinc-300'
                      : 'bg-zinc-900/60 border-zinc-800/80 text-zinc-200 hover:bg-zinc-800/80 hover:border-zinc-700'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                      #{idx}
                    </span>
                    <span className="text-xs truncate">{entry.label}</span>
                    {isCurrent && (
                      <span className="text-[10px] px-1 py-0.2 rounded bg-sky-500/30 text-sky-200 border border-sky-400/40 shrink-0">
                        현재
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10px] font-mono text-zinc-500">
                    <span>{entry.aspectRatio}</span>
                    <span>·</span>
                    <span>V{entry.videoClips.length}</span>
                    <span>T{entry.textClips.length}</span>
                    {entry.musicClip && <span>BGM</span>}
                  </div>
                </div>
                <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                  {formatHistoryTime(entry.timestamp)}
                </span>
              </button>
            )
          })
        )}
      </div>

      <p className="text-[11px] text-zinc-500 leading-relaxed pt-1 border-t border-zinc-800/80 shrink-0">
        항목을 클릭하면 해당 시점으로 즉시 복원됩니다. (프로젝트 저장 시 최대{' '}
        {maxEntries}개 보관)
      </p>
    </div>
  )
}
