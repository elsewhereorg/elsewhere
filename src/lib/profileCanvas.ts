/** Free-form profile canvas and "code" profile templates.
 *  Pure data + helpers: no React, so it can be unit tested. The server validates the same shapes. */
import { scopeCss } from './customCss'

export type ProfileMode = 'standard' | 'canvas' | 'code'
export type CanvasPart = 'avatar' | 'cover' | 'name' | 'handle' | 'bio' | 'stats' | 'actions' | 'website' | 'about' | 'links' | 'writing' | 'posts' | 'moments'
export type CanvasFreeType = 'text' | 'heading' | 'image' | 'button' | 'shape' | 'emoji' | 'html'
export type CanvasLayerType = CanvasPart | CanvasFreeType
export type CanvasAnimation = 'none' | 'float' | 'spin' | 'pulse' | 'wiggle' | 'bounce' | 'fade' | 'slide' | 'glow' | 'swing' | 'shake'
export type CanvasFont = 'sans' | 'serif' | 'mono' | 'rounded' | 'display'

export type CanvasLayer = {
  id: string; type: CanvasLayerType
  /** Centre of the element: x in % of the canvas width, y in canvas-width units (cqw), so the layout scales. */
  x: number; y: number
  /** Width, and optional fixed height, in canvas-width units (cqw). */
  w: number; h?: number
  rotation?: number; opacity?: number; hidden?: boolean
  text?: string; url?: string; alt?: string
  /** Font size in cqw. */
  size?: number; font?: CanvasFont; align?: 'left' | 'center' | 'right'
  color?: string; bg?: string; radius?: number; border_width?: number; border_color?: string; shadow?: boolean
  animation?: CanvasAnimation; duration?: number; delay?: number
  /** Rules for this element only. `&` means the element; @keyframes are allowed. */
  css?: string
}
export type ProfileCanvas = { height?: number; background?: string; background_image?: string; background_fit?: 'cover' | 'tile' | 'fixed'; layers?: CanvasLayer[] }

export const MAX_LAYERS = 60
export const CANVAS_DEFAULT_HEIGHT = 130

export const CANVAS_FONTS: Record<CanvasFont, { label: string; family: string; weight: number }> = {
  sans: { label: 'Sans', family: 'Geist, Vazirmatn, system-ui, sans-serif', weight: 500 },
  serif: { label: 'Serif', family: 'Newsreader, Vazirmatn, Georgia, serif', weight: 500 },
  mono: { label: 'Monospace', family: 'ui-monospace, SFMono-Regular, Menlo, monospace', weight: 500 },
  rounded: { label: 'Rounded', family: "'Nunito', ui-rounded, 'Hiragino Maru Gothic ProN', system-ui, sans-serif", weight: 600 },
  display: { label: 'Display', family: "'Space Grotesk', Geist, Vazirmatn, sans-serif", weight: 700 },
}

export const CANVAS_ANIMATIONS: Record<CanvasAnimation, { label: string; timing: string; iterations: string; duration: number }> = {
  none: { label: 'None', timing: 'ease', iterations: '1', duration: 0 },
  float: { label: 'Float', timing: 'ease-in-out', iterations: 'infinite', duration: 4 },
  spin: { label: 'Spin', timing: 'linear', iterations: 'infinite', duration: 8 },
  pulse: { label: 'Pulse', timing: 'ease-in-out', iterations: 'infinite', duration: 2 },
  wiggle: { label: 'Wiggle', timing: 'ease-in-out', iterations: 'infinite', duration: 1.2 },
  bounce: { label: 'Bounce', timing: 'ease-in-out', iterations: 'infinite', duration: 1.4 },
  fade: { label: 'Fade in', timing: 'ease-out', iterations: '1', duration: 1.2 },
  slide: { label: 'Slide in', timing: 'cubic-bezier(.2,.8,.2,1)', iterations: '1', duration: 0.9 },
  glow: { label: 'Glow', timing: 'ease-in-out', iterations: 'infinite', duration: 2.4 },
  swing: { label: 'Swing', timing: 'ease-in-out', iterations: 'infinite', duration: 3 },
  shake: { label: 'Shake', timing: 'linear', iterations: 'infinite', duration: 0.7 },
}

/** What each element is, and how it starts life when added. Profile parts show live data from the profile. */
export const CANVAS_CATALOG: Record<CanvasLayerType, { label: string; group: 'profile' | 'free'; hint: string; defaults: Partial<CanvasLayer> }> = {
  avatar: { label: 'Photo', group: 'profile', hint: 'Your profile picture', defaults: { w: 18, h: 18, radius: 50 } },
  cover: { label: 'Cover image', group: 'profile', hint: 'Your cover photo', defaults: { w: 100, h: 28, x: 50, y: 14 } },
  name: { label: 'Name', group: 'profile', hint: 'Your display name', defaults: { w: 50, size: 4.2, font: 'display' } },
  handle: { label: 'Handle', group: 'profile', hint: '@handle', defaults: { w: 30, size: 1.8 } },
  bio: { label: 'Bio', group: 'profile', hint: 'Your short bio', defaults: { w: 50, size: 1.8 } },
  stats: { label: 'Followers', group: 'profile', hint: 'Follower and following counts', defaults: { w: 40, size: 1.8 } },
  actions: { label: 'Follow & menu', group: 'profile', hint: 'Follow, edit and more actions', defaults: { w: 30 } },
  website: { label: 'Website', group: 'profile', hint: 'Your website link', defaults: { w: 30, size: 1.6 } },
  about: { label: 'About', group: 'profile', hint: 'The About text from your page', defaults: { w: 50, size: 1.7 } },
  links: { label: 'Links', group: 'profile', hint: 'Your page links', defaults: { w: 36, size: 1.7 } },
  writing: { label: 'Writing', group: 'profile', hint: 'Latest published articles', defaults: { w: 44, size: 1.7 } },
  posts: { label: 'Posts', group: 'profile', hint: 'Latest public posts', defaults: { w: 44, size: 1.7 } },
  moments: { label: 'Moments', group: 'profile', hint: 'Recent public photos and videos', defaults: { w: 60, h: 20 } },
  text: { label: 'Text', group: 'free', hint: 'A line or paragraph', defaults: { w: 40, size: 2.4, text: 'Write something' } },
  heading: { label: 'Heading', group: 'free', hint: 'Big, bold text', defaults: { w: 50, size: 5, font: 'display', text: 'A big idea' } },
  image: { label: 'Image', group: 'free', hint: 'A picture from a web address', defaults: { w: 30, h: 22, radius: 2 } },
  button: { label: 'Button', group: 'free', hint: 'A link that looks like a button', defaults: { w: 22, size: 1.8, text: 'Open', bg: '#4f46e5', color: '#ffffff', radius: 3, align: 'center' } },
  shape: { label: 'Shape', group: 'free', hint: 'A coloured box, circle or line', defaults: { w: 24, h: 16, bg: '#6366f1', radius: 2 } },
  emoji: { label: 'Emoji', group: 'free', hint: 'A big emoji or symbol', defaults: { w: 10, size: 8, text: '✨', align: 'center' } },
  html: { label: 'Custom HTML', group: 'free', hint: 'Your own markup, sandboxed', defaults: { w: 40, h: 20, text: '<p>Hello from my own HTML</p>' } },
}

const clampNumber = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
export const clampX = (x: number) => clampNumber(Math.round(x * 10) / 10, -20, 120)
export const clampY = (y: number, height: number) => clampNumber(Math.round(y * 10) / 10, -20, height + 20)
export const clampWidth = (w: number) => clampNumber(Math.round(w * 10) / 10, 2, 200)
export const clampRotation = (degrees: number) => { const wrapped = ((degrees + 180) % 360 + 360) % 360 - 180; return Math.round(wrapped) }

export function uniqueLayerId(type: string, taken: Iterable<string>) {
  const used = new Set(taken)
  for (let index = 1; ; index++) { const id = `${type}-${index}`; if (!used.has(id)) return id }
}

/** A new element dropped near the middle of what the owner can currently see. */
export function newLayer(type: CanvasLayerType, taken: Iterable<string>, height = CANVAS_DEFAULT_HEIGHT): CanvasLayer {
  const defaults = CANVAS_CATALOG[type].defaults
  return { id: uniqueLayerId(type, taken), type, x: 50, y: Math.round(Math.min(height / 2, 40)), rotation: 0, w: 30, ...defaults }
}

/** A sensible first canvas: the profile laid out like the standard page, ready to be pulled apart. */
export function starterCanvas(): ProfileCanvas {
  const layer = (type: CanvasLayerType, patch: Partial<CanvasLayer>): CanvasLayer => ({ id: `${type}-1`, type, x: 50, y: 20, rotation: 0, w: 30, ...CANVAS_CATALOG[type].defaults, ...patch })
  return {
    height: CANVAS_DEFAULT_HEIGHT,
    layers: [
      layer('cover', { x: 50, y: 14, w: 100, h: 28 }),
      layer('avatar', { x: 17, y: 30, w: 16, h: 16 }),
      layer('name', { x: 50, y: 31, w: 56, align: 'left' }),
      layer('handle', { x: 50, y: 37, w: 56, align: 'left' }),
      layer('stats', { x: 50, y: 43, w: 56, align: 'left' }),
      layer('actions', { x: 83, y: 37, w: 24 }),
      layer('bio', { x: 50, y: 52, w: 84, align: 'left' }),
      layer('writing', { x: 27, y: 72, w: 42 }),
      layer('posts', { x: 73, y: 72, w: 42 }),
      layer('moments', { x: 50, y: 104, w: 84, h: 22 }),
    ],
  }
}

export function layerAnimation(layer: CanvasLayer): string | undefined {
  const name = layer.animation
  if (!name || name === 'none') return undefined
  const preset = CANVAS_ANIMATIONS[name]
  if (!preset) return undefined
  const duration = layer.duration ?? preset.duration
  return `pcv-${name} ${duration}s ${preset.timing} ${layer.delay ?? 0}s ${preset.iterations} both`
}

/** Per-element CSS, scoped so `&` (or a bare selector) can only ever match inside that element. */
export function canvasStyleSheet(canvas: ProfileCanvas | undefined): string {
  return (canvas?.layers ?? []).filter(layer => layer.css).map(layer => scopeCss(layer.css ?? '', `.pcv-l-${layer.id}`)).join('\n')
}

/* --------------------------------------------------------------- code mode */

export type TemplateData = Record<string, unknown>

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string)

/** A small logic-less template: `{{name}}` (always HTML-escaped), `{{#list}}…{{/list}}` to repeat, `{{^list}}…{{/list}}` when empty.
 *  There is no way to output unescaped values, so profile data can never inject markup. */
export function renderProfileTemplate(template: string, data: TemplateData, depth = 0): string {
  if (depth > 6) return ''
  const section = /\{\{([#^])\s*([\w.]+)\s*\}\}/
  let output = ''
  let rest = template
  for (;;) {
    const match = section.exec(rest)
    if (!match) { output += fillValues(rest, data); break }
    const [open, kind, name] = match
    output += fillValues(rest.slice(0, match.index), data)
    const closeTag = new RegExp(`\\{\\{([#^/])\\s*${name.replace('.', '\\.')}\\s*\\}\\}`, 'g')
    const after = rest.slice(match.index + open.length)
    let level = 1
    let end = -1
    let close = 0
    for (let found = closeTag.exec(after); found; found = closeTag.exec(after)) {
      if (found[1] === '/') { level--; if (level === 0) { end = found.index; close = found[0].length; break } }
      else if (found[1] === '#' && kind === '#') level++
      else if (found[1] === '^' && kind === '^') level++
    }
    if (end === -1) { output += fillValues(rest.slice(match.index), data); break }
    const inner = after.slice(0, end)
    const value = lookup(data, name)
    if (kind === '#') {
      const items = Array.isArray(value) ? value : value ? [value] : []
      items.slice(0, 50).forEach(item => { output += renderProfileTemplate(inner, typeof item === 'object' && item ? { ...data, ...(item as TemplateData) } : { ...data, '.': item }, depth + 1) })
    } else if (!value || (Array.isArray(value) && value.length === 0)) output += renderProfileTemplate(inner, data, depth + 1)
    rest = after.slice(end + close)
  }
  return output
}

function lookup(data: TemplateData, path: string): unknown {
  let value: unknown = data
  for (const part of path.split('.')) { if (value && typeof value === 'object' && part in (value as TemplateData)) value = (value as TemplateData)[part]; else return undefined }
  return value
}
function fillValues(text: string, data: TemplateData) {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) => { const value = lookup(data, name); return Array.isArray(value) || (value && typeof value === 'object') ? '' : escapeHtml(value) })
}

/** Everything a template may use. Documented in the editor, so keep it in one place. */
export const TEMPLATE_FIELDS: { name: string; note: string }[] = [
  { name: 'display_name', note: 'Your name' }, { name: 'handle', note: 'Your handle, without @' }, { name: 'bio', note: 'Your bio' },
  { name: 'about', note: 'About text from your page' }, { name: 'title', note: 'Page title' }, { name: 'subtitle', note: 'Page subtitle' },
  { name: 'avatar', note: 'Photo address' }, { name: 'cover', note: 'Cover address' }, { name: 'website', note: 'Website address' },
  { name: 'followers', note: 'Follower count' }, { name: 'following', note: 'Following count' }, { name: 'profile_url', note: 'Link to this profile' },
]
export const TEMPLATE_LISTS: { name: string; fields: string }[] = [
  { name: 'articles', fields: 'title, excerpt, url, cover, date' },
  { name: 'posts', fields: 'body, date' },
  { name: 'moments', fields: 'media, caption, alt, is_video' },
  { name: 'links', fields: 'label, url' },
]

export const STARTER_HTML = `<main class="page">
  <header>
    {{#avatar}}<img class="photo" src="{{avatar}}" alt="">{{/avatar}}
    <h1>{{display_name}}</h1>
    <p class="handle">@{{handle}} · {{followers}} followers</p>
  </header>
  {{#bio}}<p class="bio">{{bio}}</p>{{/bio}}

  {{#articles}}
  <a class="card" href="{{url}}"><strong>{{title}}</strong><span>{{excerpt}}</span></a>
  {{/articles}}
  {{^articles}}<p class="empty">Nothing published yet.</p>{{/articles}}
</main>`
export const STARTER_CSS = `body { margin: 0; font: 16px/1.6 system-ui, sans-serif; color: #f4f4f5; background: radial-gradient(circle at 20% 0%, #3b2f6b, #14141a 60%); }
.page { max-width: 640px; margin: 0 auto; padding: 56px 20px; text-align: center; }
.photo { width: 120px; height: 120px; border-radius: 50%; object-fit: cover; animation: bob 4s ease-in-out infinite; }
h1 { margin: 16px 0 0; font-size: 40px; letter-spacing: -0.02em; }
.handle, .empty { color: #a1a1aa; }
.card { display: grid; gap: 4px; margin: 14px 0; padding: 16px; border: 1px solid #ffffff22; border-radius: 14px; color: inherit; text-decoration: none; }
.card:hover { background: #ffffff10; }
@keyframes bob { 50% { transform: translateY(-8px); } }`
