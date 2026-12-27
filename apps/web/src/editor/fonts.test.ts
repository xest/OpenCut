import { describe, expect, it } from 'vitest'
import {
  buildCanvasFontString,
  DEFAULT_FONT_ID,
  EDITOR_FONTS,
  ensureFontLoaded,
  ensureTextClipsFontsLoaded,
  FONT_CATEGORY_LABELS,
  getEditorFont,
  resolveEffectiveFontWeight,
} from './fonts'

describe('editor/fonts', () => {
  it('contains a valid curated catalog of commercially free fonts', () => {
    expect(EDITOR_FONTS.length).toBeGreaterThanOrEqual(10)

    const seenIds = new Set<string>()
    for (const font of EDITOR_FONTS) {
      expect(font.id.trim().length).toBeGreaterThan(0)
      expect(seenIds.has(font.id)).toBe(false)
      seenIds.add(font.id)

      expect(Object.keys(FONT_CATEGORY_LABELS)).toContain(font.category)
      expect(font.label.trim().length).toBeGreaterThan(0)
      expect(font.cssFamily.trim().length).toBeGreaterThan(0)
      expect(font.description.trim().length).toBeGreaterThan(0)
      expect(font.license.trim().length).toBeGreaterThan(0)
    }

    expect(seenIds.has(DEFAULT_FONT_ID)).toBe(true)
  })

  it('resolves known, unknown, and undefined font IDs safely', () => {
    const def = getEditorFont()
    expect(def.id).toBe('pretendard')
    expect(DEFAULT_FONT_ID).toBe('pretendard')
    expect(getEditorFont('non-existent-font-id').id).toBe('pretendard')
    expect(getEditorFont('default').id).toBe('pretendard')
    expect(getEditorFont('inter-noto').id).toBe('inter-noto')
    expect(getEditorFont('pretendard').id).toBe('pretendard')
    expect(getEditorFont('black-han-sans').id).toBe('black-han-sans')
  })

  it('resolves effective font weights for fixed, discrete, and variable fonts', () => {
    const blackHanSans = getEditorFont('black-han-sans')
    expect(resolveEffectiveFontWeight(blackHanSans, 800)).toBe(400)
    expect(resolveEffectiveFontWeight(blackHanSans, 700)).toBe(400)

    const notoSerif = getEditorFont('noto-serif-kr')
    // availableWeights: [400, 600, 700, 900]
    expect(resolveEffectiveFontWeight(notoSerif, 500)).toBe(600) // tie prefers heavier
    expect(resolveEffectiveFontWeight(notoSerif, 800)).toBe(900) // tie prefers heavier
    expect(resolveEffectiveFontWeight(notoSerif, 300)).toBe(400)

    const pretendard = getEditorFont('pretendard')
    expect(resolveEffectiveFontWeight(pretendard, 750)).toBe(750)
    expect(resolveEffectiveFontWeight(pretendard, 50)).toBe(100)
    expect(resolveEffectiveFontWeight(pretendard, 1200)).toBe(900)
  })

  it('builds valid Canvas 2D font strings', () => {
    expect(buildCanvasFontString('black-han-sans', 800, 64)).toBe(
      '400 64px "Black Han Sans", "Noto Sans KR", sans-serif',
    )
    expect(buildCanvasFontString('noto-serif-kr', 800, 48)).toBe(
      '900 48px "Noto Serif KR", serif',
    )
    expect(buildCanvasFontString('pretendard', 700, 56)).toBe(
      '700 56px "Pretendard Variable", "Pretendard", "Noto Sans KR", sans-serif',
    )
    expect(buildCanvasFontString(undefined, 700, 60)).toBe(
      '700 60px "Pretendard Variable", "Pretendard", "Noto Sans KR", sans-serif',
    )
  })

  it('resolves font loading helpers cleanly in environments without document.fonts', async () => {
    await expect(
      ensureFontLoaded('pretendard', 700, '테스트'),
    ).resolves.toBeUndefined()

    await expect(
      ensureTextClipsFontsLoaded([
        { fontFamily: 'black-han-sans', fontWeight: 800, text: '타이틀' },
        { fontFamily: 'noto-serif-kr', fontWeight: 700, text: '감성 자막' },
        { fontFamily: undefined, fontWeight: 700, text: '00:00.00' },
      ]),
    ).resolves.toBeUndefined()
  })
})
