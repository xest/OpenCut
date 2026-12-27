export type FontCategory = 'sans' | 'display' | 'serif' | 'handwriting'

export const FONT_CATEGORY_ORDER: readonly FontCategory[] = [
  'sans',
  'display',
  'serif',
  'handwriting',
]

export const FONT_CATEGORY_LABELS: Record<FontCategory, string> = {
  sans: '고딕',
  display: '타이틀 · 임팩트',
  serif: '명조 · 감성',
  handwriting: '손글씨 · 포인트',
}

export interface EditorFontOption {
  id: string
  label: string
  category: FontCategory
  cssFamily: string
  description: string
  license: string
  fixedWeight?: number
  availableWeights?: readonly number[]
}

export const DEFAULT_FONT_ID = 'pretendard'

export const EDITOR_FONTS: readonly EditorFontOption[] = [
  // 고딕 (sans)
  {
    id: 'pretendard',
    label: '프리텐다드 (Pretendard)',
    category: 'sans',
    cssFamily: '"Pretendard Variable", "Pretendard", "Noto Sans KR", sans-serif',
    description: '기본 폰트 · 유튜브·쇼츠 자막 인기 1위 모던 고딕',
    license: 'SIL OFL 1.1',
  },
  {
    id: 'inter-noto',
    label: 'Inter + Noto Sans KR',
    category: 'sans',
    cssFamily: '"Inter Variable", "Noto Sans KR", sans-serif',
    description: '깔끔한 범용 고딕',
    license: 'SIL OFL 1.1',
    availableWeights: [400, 500, 600, 700, 800, 900],
  },
  {
    id: 'ibm-plex-sans-kr',
    label: 'IBM Plex Sans KR',
    category: 'sans',
    cssFamily: '"IBM Plex Sans KR", "Noto Sans KR", sans-serif',
    description: '테크·정보·리뷰용 세련된 고딕',
    license: 'SIL OFL 1.1',
    availableWeights: [400, 500, 600, 700],
  },
  {
    id: 'gowun-dodum',
    label: '고운돋움 (Gowun Dodum)',
    category: 'sans',
    cssFamily: '"Gowun Dodum", "Noto Sans KR", sans-serif',
    description: '부드럽고 단정한 브이로그 고딕',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },

  // 타이틀 · 임팩트 (display)
  {
    id: 'black-han-sans',
    label: '검은고딕 (Black Han Sans)',
    category: 'display',
    cssFamily: '"Black Han Sans", "Noto Sans KR", sans-serif',
    description: '썸네일·강조 타이틀용 극굵은 고딕',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },
  {
    id: 'gasoek-one',
    label: '가석원 (Gasoek One)',
    category: 'display',
    cssFamily: '"Gasoek One", "Noto Sans KR", sans-serif',
    description: '묵직하고 강렬한 숏폼·썸네일 타이틀',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },
  {
    id: 'do-hyeon',
    label: '배민 도현체 (Do Hyeon)',
    category: 'display',
    cssFamily: '"Do Hyeon", "Noto Sans KR", sans-serif',
    description: '예능·숏폼 단골 각진 헤드라인',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },
  {
    id: 'jua',
    label: '배민 주아체 (Jua)',
    category: 'display',
    cssFamily: '"Jua", "Noto Sans KR", sans-serif',
    description: '둥글고 친근한 예능·브이로그 자막',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },
  {
    id: 'bagel-fat-one',
    label: '베이글팻원 (Bagel Fat One)',
    category: 'display',
    cssFamily: '"Bagel Fat One", "Noto Sans KR", sans-serif',
    description: '통통하고 귀여운 팝 타이틀',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },

  // 명조 · 감성 (serif)
  {
    id: 'noto-serif-kr',
    label: '본명조 (Noto Serif KR)',
    category: 'serif',
    cssFamily: '"Noto Serif KR", serif',
    description: '영화·다큐·감성 나레이션 명조',
    license: 'SIL OFL 1.1',
    availableWeights: [400, 600, 700, 900],
  },
  {
    id: 'gowun-batang',
    label: '고운바탕 (Gowun Batang)',
    category: 'serif',
    cssFamily: '"Gowun Batang", "Noto Serif KR", serif',
    description: '따뜻한 감성 브이로그·에세이 명조',
    license: 'SIL OFL 1.1',
    availableWeights: [400, 700],
  },

  // 손글씨 · 포인트 (handwriting)
  {
    id: 'gaegu',
    label: '개구쟁이체 (Gaegu)',
    category: 'handwriting',
    cssFamily: '"Gaegu", cursive',
    description: '발랄하고 귀여운 손글씨 자막',
    license: 'SIL OFL 1.1',
    availableWeights: [400, 700],
  },
  {
    id: 'nanum-pen-script',
    label: '나눔손글씨 펜',
    category: 'handwriting',
    cssFamily: '"Nanum Pen Script", cursive',
    description: '자연스러운 필기체 감성 자막',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },
  {
    id: 'gugi',
    label: '구기체 (Gugi)',
    category: 'handwriting',
    cssFamily: '"Gugi", sans-serif',
    description: '레트로·게임·네온 포인트 타이틀',
    license: 'SIL OFL 1.1',
    fixedWeight: 400,
  },
]

export const EDITOR_GOOGLE_FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Bagel+Fat+One&family=Black+Han+Sans&family=Do+Hyeon&family=Gaegu:wght@400;700&family=Gasoek+One&family=Gowun+Batang:wght@400;700&family=Gowun+Dodum&family=Gugi&family=IBM+Plex+Sans+KR:wght@400;500;600;700&family=Jua&family=Nanum+Pen+Script&family=Noto+Sans+KR:wght@400;500;600;700;800;900&family=Noto+Serif+KR:wght@400;600;700;900&display=swap'

export const EDITOR_PRETENDARD_CSS_URL =
  'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css'

const FONT_MAP = new Map<string, EditorFontOption>(
  EDITOR_FONTS.map((f) => [f.id, f]),
)

export function getEditorFont(fontId?: string): EditorFontOption {
  if (!fontId || fontId === 'default') return EDITOR_FONTS[0]
  return FONT_MAP.get(fontId) ?? EDITOR_FONTS[0]
}

export function resolveEffectiveFontWeight(
  font: EditorFontOption,
  requestedWeight: number,
): number {
  if (typeof font.fixedWeight === 'number') {
    return font.fixedWeight
  }
  const safeRequested = Number.isFinite(requestedWeight)
    ? requestedWeight
    : 700
  if (font.availableWeights && font.availableWeights.length > 0) {
    let best = font.availableWeights[0]
    let bestDiff = Math.abs(safeRequested - best)
    for (let i = 1; i < font.availableWeights.length; i++) {
      const candidate = font.availableWeights[i]
      const diff = Math.abs(safeRequested - candidate)
      if (diff < bestDiff || (diff === bestDiff && candidate > best)) {
        best = candidate
        bestDiff = diff
      }
    }
    return best
  }
  return Math.max(100, Math.min(900, Math.round(safeRequested)))
}

export function buildCanvasFontString(
  fontId: string | undefined,
  requestedWeight: number,
  fontSizePx: number,
): string {
  const font = getEditorFont(fontId)
  const effectiveWeight = resolveEffectiveFontWeight(font, requestedWeight)
  return `${effectiveWeight} ${fontSizePx}px ${font.cssFamily}`
}

export async function ensureFontLoaded(
  fontId: string | undefined,
  requestedWeight = 700,
  text?: string,
  timeoutMs = 4000,
): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return
  }
  const fontSet = document.fonts
  if (!fontSet || typeof fontSet.load !== 'function') {
    return
  }

  const fontSpec = buildCanvasFontString(fontId, requestedWeight, 48)
  const sample = text && text.trim().length > 0 ? text : undefined

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const loadPromise = sample
      ? fontSet.load(fontSpec, sample)
      : fontSet.load(fontSpec)
    const timeoutPromise = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs)
    })
    await Promise.race([
      loadPromise.then(() => undefined).catch(() => undefined),
      timeoutPromise,
    ])
  } catch {
    // Ignore network / offline / unsupported font errors
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

export async function ensureTextClipsFontsLoaded(
  clips: ReadonlyArray<{
    fontFamily?: string
    fontWeight?: number
    text?: string
  }>,
  timeoutMs = 4000,
): Promise<void> {
  if (clips.length === 0) return

  const groups = new Map<
    string,
    { fontId: string; weight: number; chars: Set<string> }
  >()

  for (const clip of clips) {
    const font = getEditorFont(clip.fontFamily)
    const weight = resolveEffectiveFontWeight(font, clip.fontWeight ?? 700)
    const key = `${font.id}:${weight}`
    let group = groups.get(key)
    if (!group) {
      group = { fontId: font.id, weight, chars: new Set<string>() }
      groups.set(key, group)
    }
    if (clip.text) {
      for (const ch of clip.text) {
        if (ch !== '\n' && ch !== '\r') {
          group.chars.add(ch)
        }
      }
    }
    for (const ch of '0123456789:.') {
      group.chars.add(ch)
    }
  }

  await Promise.allSettled(
    Array.from(groups.values()).map((g) =>
      ensureFontLoaded(
        g.fontId,
        g.weight,
        Array.from(g.chars).join(''),
        timeoutMs,
      ),
    ),
  )
}
