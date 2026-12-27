import { Fragment } from 'react'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
} from '#/components/ui/select'
import {
  DEFAULT_FONT_ID,
  EDITOR_FONTS,
  ensureFontLoaded,
  FONT_CATEGORY_LABELS,
  FONT_CATEGORY_ORDER,
  getEditorFont,
} from '#/editor/fonts'
import { cn } from '#/lib/utils'

interface FontSelectProps {
  value?: string
  onChange: (fontId: string) => void
  mixed?: boolean
  className?: string
}

export function FontSelect({
  value,
  onChange,
  mixed = false,
  className,
}: FontSelectProps) {
  const selectedFont = getEditorFont(value ?? DEFAULT_FONT_ID)
  const triggerWeight = selectedFont.fixedWeight ?? 700

  const handleOpenChange = (open: boolean) => {
    if (!open) return
    for (const font of EDITOR_FONTS) {
      void ensureFontLoaded(font.id, font.fixedWeight ?? 700, font.label)
    }
  }

  return (
    <Select
      value={mixed ? null : selectedFont.id}
      onValueChange={(nextValue) => {
        if (typeof nextValue === 'string') {
          onChange(nextValue)
        }
      }}
      onOpenChange={handleOpenChange}
    >
      <SelectTrigger
        className={cn(
          'h-8 w-full bg-zinc-900 border-zinc-700 text-zinc-100 hover:bg-zinc-800/80',
          className,
        )}
      >
        {mixed ? (
          <span className="truncate text-xs text-zinc-400">여러 폰트 혼합</span>
        ) : (
          <span
            className="truncate text-xs text-zinc-100"
            style={{
              fontFamily: selectedFont.cssFamily,
              fontWeight: triggerWeight,
            }}
          >
            {selectedFont.label}
          </span>
        )}
      </SelectTrigger>

      <SelectContent
        align="start"
        alignItemWithTrigger={false}
        className="max-h-80 w-72 bg-zinc-900 border border-zinc-700 text-zinc-100 shadow-xl"
      >
        {FONT_CATEGORY_ORDER.map((category, categoryIdx) => {
          const groupFonts = EDITOR_FONTS.filter((f) => f.category === category)
          if (groupFonts.length === 0) return null
          return (
            <Fragment key={category}>
              {categoryIdx > 0 && (
                <SelectSeparator className="bg-zinc-800" />
              )}
              <SelectGroup>
                <SelectLabel className="text-[10px] font-semibold tracking-wider text-zinc-400">
                  {FONT_CATEGORY_LABELS[category]}
                </SelectLabel>
                {groupFonts.map((font) => {
                  const sampleWeight = font.fixedWeight ?? 700
                  return (
                    <SelectItem
                      key={font.id}
                      value={font.id}
                      className="cursor-pointer py-1.5 pr-7 text-zinc-100 focus:bg-zinc-800 focus:text-white"
                    >
                      <div className="flex flex-col items-start gap-0.5 min-w-0">
                        <span
                          className="text-sm leading-tight truncate max-w-[230px]"
                          style={{
                            fontFamily: font.cssFamily,
                            fontWeight: sampleWeight,
                          }}
                        >
                          {font.label}
                        </span>
                        <span className="text-[10px] leading-tight text-zinc-400 font-sans truncate max-w-[230px]">
                          {font.description}
                        </span>
                      </div>
                    </SelectItem>
                  )
                })}
              </SelectGroup>
            </Fragment>
          )
        })}
      </SelectContent>
    </Select>
  )
}
