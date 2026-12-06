export type StoryFilter = 'none' | 'warm' | 'cool' | 'mono' | 'fade' | 'vivid' | 'noir'
export type StoryFont = 'sans' | 'serif' | 'mono' | 'display' | 'bold'
export type StoryBackground = { kind: 'solid'; color: string } | { kind: 'gradient'; from: string; to: string; angle: number }
export type StoryLayer = {
  id: string; type: 'text' | 'emoji' | 'link' | 'mention'; x: number; y: number; size: number; rotation: number
  text?: string; color?: string; font?: StoryFont; bg?: 'none' | 'solid' | 'soft'; align?: 'left' | 'center' | 'right'
  char?: string; label?: string; url?: string; handle?: string
}
export type StoryDesign = { background?: StoryBackground; filter?: StoryFilter; duration?: number; layers?: StoryLayer[] }

export const STORY_FILTERS: Record<StoryFilter, { label: string; css: string }> = {
  none: { label: 'Original', css: 'none' },
  warm: { label: 'Warm', css: 'sepia(.25) saturate(1.25) hue-rotate(-10deg)' },
  cool: { label: 'Cool', css: 'saturate(1.1) hue-rotate(15deg) brightness(1.03)' },
  vivid: { label: 'Vivid', css: 'saturate(1.55) contrast(1.1)' },
  fade: { label: 'Fade', css: 'contrast(.85) brightness(1.1) saturate(.8)' },
  mono: { label: 'Mono', css: 'grayscale(1)' },
  noir: { label: 'Noir', css: 'grayscale(1) contrast(1.35) brightness(.9)' },
}
export const STORY_FONTS: Record<StoryFont, { label: string; family: string; weight: number }> = {
  sans: { label: 'Sans', family: 'Geist, Vazirmatn, system-ui, sans-serif', weight: 600 },
  serif: { label: 'Serif', family: 'Newsreader, Vazirmatn, Georgia, serif', weight: 500 },
  mono: { label: 'Mono', family: 'ui-monospace, SFMono-Regular, Menlo, monospace', weight: 500 },
  display: { label: 'Display', family: "'Space Grotesk', Geist, Vazirmatn, sans-serif", weight: 700 },
  bold: { label: 'Poster', family: "'Space Grotesk', Geist, Vazirmatn, sans-serif", weight: 800 },
}

/** Black or white, whichever reads better on `hex`. */
export function readableOn(hex: string) {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#000000'
  const [r, g, b] = [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? '#111111' : '#ffffff'
}

export function backgroundCss(background: StoryBackground | undefined) {
  if (!background) return '#000'
  return background.kind === 'solid' ? background.color : `linear-gradient(${background.angle}deg, ${background.from}, ${background.to})`
}

/** Allowed size (in cqw) per layer type, shared by the inspector slider and the on-canvas resize handle. */
export const layerSizeRange = (type: StoryLayer['type']): [number, number] => type === 'emoji' ? [6, 50] : type === 'text' ? [3, 24] : [3, 9]
export const clampSize = (type: StoryLayer['type'], size: number) => { const [min, max] = layerSizeRange(type); return Math.round(Math.min(max, Math.max(min, size)) * 10) / 10 }
/** Wrap any angle into -180..180. */
export const normalizeRotation = (degrees: number) => { const wrapped = ((degrees + 180) % 360 + 360) % 360 - 180; return Math.round(wrapped) }
