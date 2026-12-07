import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { MarkdownPreview } from './components/Markdown'
import { ArticleComments } from './components/ArticleComments'
import { SandboxedHtml } from './components/SandboxedHtml'
import { scopeCss } from './lib/customCss'
import { apiRequest, type CurrentUser } from './lib/api'
import { ArrowLeft, ArrowUpRight, Rss, ChevronRight, Compass, Feather, Globe2, Hash, Home, Image as ImageIcon, Layers3, MessageCircle, MessageSquareText, Moon, Plus, Search, Sun, Upload, WandSparkles, X } from './components/icons'
import { StoryCanvas } from './components/StoryCanvas'
import { STORY_FILTERS, STORY_FONTS, clampSize, layerSizeRange, normalizeRotation, type StoryDesign, type StoryFilter, type StoryFont, type StoryLayer } from './lib/story'
import { ElsewhereMark } from './components/ElsewhereMark'
import { confirmDialog } from './lib/confirm'
import './studio.css'
import './publicblog.css'

/* ------------------------------------------------------------------ types */

type Page<T> = { count: number; results: T[] }
type Kind = 'profile' | 'page' | 'blog' | 'article' | 'post' | 'moment' | 'story' | 'world' | 'discussion' | 'answer' | 'media'
type Visibility = 'public' | 'followers' | 'private'
type Article = { id: number; blog: number | null; title: string; slug: string; excerpt: string; body: string; cover: string | null; tags: string[]; custom_css: string; custom_html: string; status: 'draft' | 'scheduled' | 'published'; scheduled_at: string | null; published_at: string | null; updated_at: string; author?: { id: number }; comments_enabled?: boolean; comment_count?: number }
type Post = { id: number; body: string; visibility: Visibility; created_at: string; updated_at: string }
type Moment = { id: number; kind: 'post' | 'story'; story?: StoryDesign; like_count?: number; comment_count?: number; view_count?: number | null; caption: string; media: string; media_type: 'image' | 'video'; alt_text: string; visibility: Visibility; created_at: string; expires_at: string | null }
type World = { id: number; name: string; slug: string; description: string; category: string; rules: string; accent: string; cover: string | null; visibility: 'public' | 'unlisted' | 'private'; member_count: number; created_at: string }
type Discussion = { id: number; world: number; channel: number | null; title: string; body: string; reply_count: number; created_at: string; updated_at: string }
type Answer = { id: number; question: number; question_title: string; body: string; is_accepted: boolean; created_at: string }
type Asset = { id: number; name: string; url: string; media_type: 'image' | 'video' | 'audio' | 'document'; alt_text: string; size: number; created_at: string }
type BlogProfile = { id: number; slug: string; title: string; description: string; accent: string; cover: string | null; custom_css: string; custom_html: string; updated_at: string }
type StudioPageItem = { id: number; title: string; slug: string; description: string; content: { id: string; type: string; text: string }[]; custom_css: string; custom_html: string; status: 'draft' | 'published' | 'archived'; visibility: 'private' | 'unlisted' | 'public'; published_at: string | null; updated_at: string }

const KINDS: Record<Kind, { label: string; plural: string; icon: typeof Home; focus: boolean; creatable: boolean }> = {
  profile: { label: 'Profile', plural: 'Profile', icon: Home, focus: false, creatable: false },
  page: { label: 'Page', plural: 'Pages', icon: Layers3, focus: true, creatable: true },
  blog: { label: 'Blog', plural: 'Blogs', icon: Compass, focus: true, creatable: true },
  article: { label: 'Article', plural: 'Articles', icon: Feather, focus: true, creatable: true },
  post: { label: 'Post', plural: 'Posts', icon: MessageCircle, focus: false, creatable: true },
  moment: { label: 'Moment', plural: 'Moments', icon: ImageIcon, focus: false, creatable: true },
  story: { label: 'Story', plural: 'Stories', icon: WandSparkles, focus: true, creatable: true },
  world: { label: 'World', plural: 'Worlds', icon: Globe2, focus: false, creatable: true },
  discussion: { label: 'Discussion', plural: 'Discussions', icon: MessageSquareText, focus: false, creatable: true },
  answer: { label: 'Answer', plural: 'Answers', icon: Hash, focus: false, creatable: false },
  media: { label: 'Media', plural: 'Media', icon: Upload, focus: false, creatable: false },
}
const KIND_ORDER: Kind[] = ['profile', 'page', 'blog', 'article', 'post', 'moment', 'story', 'world', 'discussion', 'answer', 'media']
const LEGACY_SECTIONS: Record<string, Kind> = { page: 'profile', pages: 'page', blogs: 'blog', articles: 'article', moments: 'moment', stories: 'story', worlds: 'world', discussions: 'discussion', answers: 'answer', media: 'media' }
const ACCENTS = ['graphite', 'stone', 'olive', 'clay']
const VISIBILITY_LABEL: Record<Visibility, string> = { public: 'Everyone', followers: 'Followers', private: 'Only me' }

/* ---------------------------------------------------------------- helpers */

function useCollection<T extends { id: number }>(path: string) {
  const [items, setItems] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    apiRequest<Page<T> | T[]>(path).then(value => { if (active) { setItems(Array.isArray(value) ? value : value.results); setError('') } }).catch(() => { if (active) setError('Could not load this list.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [path, version])
  const upsert = useCallback((item: T) => setItems(current => current.some(entry => entry.id === item.id) ? current.map(entry => entry.id === item.id ? { ...entry, ...item } : entry) : [item, ...current]), [])
  const remove = useCallback((id: number) => setItems(current => current.filter(entry => entry.id !== id)), [])
  const refresh = useCallback(() => setVersion(value => value + 1), [])
  return { items, loading, error, upsert, remove, refresh }
}
type Collection<T extends { id: number }> = ReturnType<typeof useCollection<T>>

function body(values: Record<string, unknown>, file?: { field: string; file: File } | null): BodyInit {
  if (!file) return JSON.stringify(values)
  const data = new FormData()
  Object.entries(values).forEach(([key, value]) => { if (value !== null && value !== undefined) data.set(key, typeof value === 'string' ? value : JSON.stringify(value)) })
  data.set(file.field, file.file)
  return data
}

const parseTags = (value: string) => value.split(',').map(tag => tag.trim()).filter(Boolean)
const words = (value: string) => (value.trim() ? value.trim().split(/\s+/).length : 0)
const preview = (value: string, fallback: string) => (value.trim().replace(/\s+/g, ' ').slice(0, 60) || fallback)
const shortTime = (value: Date) => value.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/* --------------------------------------------------------------- autosave */

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'
type SaveInfo = { state: SaveState; savedAt: Date | null }
const SaveContext = createContext<(info: SaveInfo) => void>(() => undefined)

/** Saves `value` shortly after it stops changing. Saves are serialised, so a slow
 *  request never overlaps the next one, and anything pending is flushed on unmount. */
function useAutosave<T>(value: T, persist: (value: T) => Promise<void>, enabled: boolean, delay = 1000) {
  const [state, setState] = useState<SaveState>('idle')
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const latest = useRef(value)
  const baseline = useRef(JSON.stringify(value))
  const persistRef = useRef(persist)
  const enabledRef = useRef(enabled)
  const running = useRef(false)
  const again = useRef(false)
  const timer = useRef(0)
  const serial = JSON.stringify(value)

  useEffect(() => { persistRef.current = persist; enabledRef.current = enabled; latest.current = value })

  const run = useCallback(async function runner(): Promise<void> {
    if (!enabledRef.current) return
    if (running.current) { again.current = true; return }
    const snapshot = JSON.stringify(latest.current)
    if (snapshot === baseline.current) return
    running.current = true
    setState('saving')
    try {
      await persistRef.current(latest.current)
      baseline.current = snapshot
      setSavedAt(new Date())
      setState(JSON.stringify(latest.current) === snapshot ? 'saved' : 'dirty')
    } catch { setState('error') }
    finally {
      running.current = false
      if (again.current) { again.current = false; void runner() }
    }
  }, [])

  useEffect(() => {
    if (serial === baseline.current || !enabled) return
    setState(current => current === 'saving' ? current : 'dirty')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void run(), delay)
    return () => window.clearTimeout(timer.current)
  }, [serial, enabled, delay, run])

  useEffect(() => () => { window.clearTimeout(timer.current); void run() }, [run])

  useEffect(() => {
    if (state !== 'dirty' && state !== 'saving' && state !== 'error') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [state])

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    await run()
    while (running.current) await new Promise(resolve => window.setTimeout(resolve, 40))
  }, [run])
  const markSaved = useCallback(() => { baseline.current = JSON.stringify(latest.current); setSavedAt(new Date()); setState('saved') }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void flush() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flush])

  return { state, savedAt, flush, markSaved, retry: () => void run() }
}
type Autosave = ReturnType<typeof useAutosave>

function useReportSave(auto: { state: SaveState; savedAt: Date | null }) {
  const report = useContext(SaveContext)
  useEffect(() => { report({ state: auto.state, savedAt: auto.savedAt }) }, [auto.state, auto.savedAt, report])
  useEffect(() => () => report({ state: 'idle', savedAt: null }), [report])
}

function SaveStatus({ state, savedAt, onRetry, hint }: SaveInfo & { onRetry?: () => void; hint?: string }) {
  const text = state === 'saving' ? 'Saving…' : state === 'dirty' ? 'Unsaved changes' : state === 'saved' ? `Saved${savedAt ? ` ${shortTime(savedAt)}` : ''}` : state === 'error' ? 'Could not save' : hint || 'Autosave on'
  return <span className={`st-save st-save-${state}`} role="status" aria-live="polite"><i aria-hidden="true"/>{text}{state === 'error' && onRetry && <button type="button" onClick={onRetry}>Retry</button>}</span>
}

/* --------------------------------------------------------- small controls */

function Row({ label, children, stack = false }: { label: string; children: ReactNode; stack?: boolean }) {
  return <label className={`st-row${stack ? ' st-row-stack' : ''}`}><span>{label}</span><div>{children}</div></label>
}
function Group({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="st-group"><header><h3>{title}</h3>{action}</header>{children}</section>
}
function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  return <div className="st-segmented" role="radiogroup" aria-label={label}>{options.map(option => <button key={option.value} type="button" role="radio" aria-checked={value === option.value} className={value === option.value ? 'is-on' : ''} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>
}
function Swatches({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <div className="st-swatches" role="radiogroup" aria-label="Accent palette">{ACCENTS.map(accent => <button key={accent} type="button" role="radio" aria-checked={value === accent} aria-label={accent} title={accent} className={`st-swatch st-swatch-${accent}${value === accent ? ' is-on' : ''}`} onClick={() => onChange(accent)}/>)}</div>
}
function FilePick({ label, accept, onPick }: { label: string; accept: string; onPick: (file: File) => void }) {
  return <label className="st-file"><Upload size={14}/>{label}<input type="file" accept={accept} onChange={event => { const file = event.target.files?.[0]; if (file) onPick(file); event.target.value = '' }}/></label>
}
function CodeGroup({ css, html, onCss, onHtml, scopeHint }: { css: string; html: string; onCss: (value: string) => void; onHtml: (value: string) => void; scopeHint: string }) {
  return <Group title="Custom code">
    <Row label="CSS" stack><textarea className="st-code" rows={8} spellCheck={false} maxLength={30000} value={css} placeholder={`${scopeHint} { color: #444; }`} onChange={event => onCss(event.target.value)}/></Row>
    <Row label="HTML" stack><textarea className="st-code" rows={8} spellCheck={false} maxLength={30000} value={html} placeholder="<p>Your own markup</p>" onChange={event => onHtml(event.target.value)}/></Row>
    <p className="st-hint">CSS applies only to this page. HTML runs in a sandbox with no scripts or forms and is shown after the content.</p>
  </Group>
}
const isImageFile = (file: File) => /^image\/(jpeg|png|gif|webp)$/.test(file.type)
const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes('Files')
/** Drag files over an element. `bind` goes on the drop target; `over` is true while a file is dragged across it. */
function useFileDrop(accept: (file: File) => boolean, onFiles: (files: File[], event: React.DragEvent | React.ClipboardEvent) => void) {
  const [over, setOver] = useState(false)
  const bind = {
    onDragEnter: (event: React.DragEvent) => { if (hasFiles(event)) { event.preventDefault(); setOver(true) } },
    onDragOver: (event: React.DragEvent) => { if (hasFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } },
    onDragLeave: (event: React.DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) },
    onDrop: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault(); setOver(false)
      const files = Array.from(event.dataTransfer.files).filter(accept)
      if (files.length) onFiles(files, event)
    },
    onPaste: (event: React.ClipboardEvent) => {
      const files = Array.from(event.clipboardData.files).filter(accept)
      if (files.length) { event.preventDefault(); onFiles(files, event) }
    },
  }
  return { over, bind }
}
/** Drop or paste images into a markdown field: each is uploaded to the media library and inserted at the caret. */
function useInlineImages(field: React.RefObject<HTMLTextAreaElement | null>, value: string, onChange: (value: string) => void) {
  const latest = useRef(value)
  useEffect(() => { latest.current = value })
  const [busy, setBusy] = useState(0)
  const [message, setMessage] = useState('')
  const insertFiles = (files: File[]) => {
    setMessage('')
    for (const file of files) {
      setBusy(count => count + 1)
      const data = new FormData(); data.set('file', file); data.set('name', file.name || 'pasted-image.png'); data.set('alt_text', '')
      apiRequest<Asset>('/studio/assets/', { method: 'POST', body: data }).then(asset => {
        const text = latest.current
        const at = Math.min(field.current?.selectionStart ?? text.length, text.length)
        const alt = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[[\]]/g, '')
        const snippet = `${at > 0 && text[at - 1] !== '\n' ? '\n\n' : ''}![${alt}](${asset.url})\n\n`
        const next = `${text.slice(0, at)}${snippet}${text.slice(at)}`
        latest.current = next
        onChange(next)
      }).catch(() => setMessage('That image could not be uploaded. Images can be up to 15 MB.')).finally(() => setBusy(count => count - 1))
    }
  }
  const drop = useFileDrop(isImageFile, insertFiles)
  return { over: drop.over, bind: drop.bind, uploading: busy > 0, message, addFiles: insertFiles }
}
function CoverZone({ cover, onFile }: { cover: string | null; onFile: (file: File) => void }) {
  const drop = useFileDrop(isImageFile, files => onFile(files[0]))
  return <div className={`st-cover-zone${drop.over ? ' is-over' : ''}${cover ? ' has-cover' : ''}`} {...drop.bind}>
    {cover && <img className="st-cover" src={cover} alt=""/>}
    <label className="st-cover-pick">{cover ? 'Replace cover' : 'Add a cover'}<span> — drop an image here or choose a file</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { const file = event.target.files?.[0]; if (file) onFile(file); event.target.value = '' }}/></label>
  </div>
}
function DangerButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="st-danger" disabled={disabled} onClick={onClick}>{children}</button>
}
function AutoTextarea({ value, onChange, className, placeholder, label, minRows = 1, maxLength, autoFocus, inputRef }: { value: string; onChange: (value: string) => void; className?: string; placeholder?: string; label: string; minRows?: number; maxLength?: number; autoFocus?: boolean; inputRef?: React.RefObject<HTMLTextAreaElement | null> }) {
  const local = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => { const field = local.current; if (!field) return; field.style.height = 'auto'; field.style.height = `${field.scrollHeight}px` }, [value])
  return <textarea ref={node => { local.current = node; if (inputRef) inputRef.current = node }} aria-label={label} className={className} rows={minRows} value={value} placeholder={placeholder} maxLength={maxLength} autoFocus={autoFocus} onChange={event => onChange(event.target.value)}/>
}

function MarkdownToolbar({ field, value, onChange }: { field: React.RefObject<HTMLTextAreaElement | null>; value: string; onChange: (value: string) => void }) {
  const wrap = (before: string, after = '') => {
    const node = field.current
    if (!node) return
    const start = node.selectionStart
    const end = node.selectionEnd
    const selected = value.slice(start, end)
    onChange(`${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`)
    requestAnimationFrame(() => { node.focus(); node.setSelectionRange(start + before.length, start + before.length + selected.length) })
  }
  return <div className="st-format" role="toolbar" aria-label="Formatting">
    <button type="button" aria-label="Bold" onClick={() => wrap('**', '**')}><b>B</b></button>
    <button type="button" aria-label="Italic" onClick={() => wrap('*', '*')}><i>I</i></button>
    <button type="button" aria-label="Heading" onClick={() => wrap('## ')}>H</button>
    <button type="button" aria-label="Quote" onClick={() => wrap('> ')}>“</button>
    <button type="button" aria-label="List" onClick={() => wrap('- ')}>•</button>
    <button type="button" aria-label="Code" onClick={() => wrap('`', '`')}>{'</>'}</button>
    <button type="button" aria-label="Link" onClick={() => wrap('[', '](https://)')}>↗</button>
  </div>
}


const MARKDOWN_BLOCKS: { key: string; glyph: string; label: string; snippet: string; select?: [number, number] }[] = [
  { key: 'h2', glyph: 'H', label: 'Heading', snippet: '## Heading' },
  { key: 'h3', glyph: 'h', label: 'Subheading', snippet: '### Subheading' },
  { key: 'quote', glyph: '“', label: 'Quote', snippet: '> Quote' },
  { key: 'ul', glyph: '•', label: 'Bulleted list', snippet: '- First\n- Second\n- Third' },
  { key: 'ol', glyph: '1.', label: 'Numbered list', snippet: '1. First\n2. Second\n3. Third' },
  { key: 'code', glyph: '</>', label: 'Code block', snippet: '```\ncode\n```' },
  { key: 'link', glyph: '↗', label: 'Link', snippet: '[Link text](https://)' },
]
const BLOCK_MIME = 'application/x-elsewhere-block'
const splitBlocks = (value: string) => { const parts = value.split(/\n{2,}/); const starts: number[] = []; let at = 0; for (const part of parts) { const index = value.indexOf(part, at); starts.push(index); at = index + part.length } return { parts, starts } }
const blockKind = (block: string) => /^```/.test(block) ? 'Code' : /^#{1,3}\s/.test(block) ? 'Heading' : /^>\s/.test(block) ? 'Quote' : /^!\[/.test(block) ? 'Image' : /^(\d+\.|[-*])\s/.test(block) ? 'List' : 'Text'

/** Left sidebar for Markdown documents: drag a block onto the text to drop it in place, or reorder existing blocks. */
function BlockPalette({ field, value, onChange, onImages }: { field: React.RefObject<HTMLTextAreaElement | null>; value: string; onChange: (value: string) => void; onImages: (files: File[]) => void }) {
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const { parts, starts } = splitBlocks(value)
  const insert = (snippet: string) => {
    const node = field.current
    const at = Math.min(node?.selectionStart ?? value.length, value.length)
    const before = value.slice(0, at)
    const lead = before.length === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
    const next = `${before}${lead}${snippet}\n\n${value.slice(at)}`
    onChange(next)
    const caret = before.length + lead.length + snippet.length
    requestAnimationFrame(() => { node?.focus(); node?.setSelectionRange(caret, caret) })
  }
  const move = (from: number, to: number) => {
    if (from === to) return
    const next = [...parts]; const [item] = next.splice(from, 1); next.splice(to, 0, item)
    onChange(next.join('\n\n'))
  }
  const jump = (index: number) => { const node = field.current; if (!node) return; node.focus(); node.setSelectionRange(starts[index], starts[index] + parts[index].length) }
  return <>
    <Group title="Drag into the text">
      <ul className="st-palette-list">
        {MARKDOWN_BLOCKS.map(block => <li key={block.key}>
          <button type="button" className="st-palette-block" draggable onClick={() => insert(block.snippet)}
            onDragStart={event => { event.dataTransfer.setData('text/plain', `\n\n${block.snippet}\n\n`); event.dataTransfer.effectAllowed = 'copy' }}>
            <span aria-hidden="true">{block.glyph}</span>{block.label}
          </button>
        </li>)}
        <li><label className="st-palette-block"><span aria-hidden="true">▣</span>Image<input type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden onChange={event => { const files = Array.from(event.target.files ?? []); if (files.length) onImages(files); event.target.value = '' }}/></label></li>
      </ul>
      <p className="st-hint">Drag a block onto the text where you want it, or click to add it at the cursor. You can also drop images straight in.</p>
    </Group>
    {value.trim() && <Group title={`Blocks (${parts.length})`}>
      <ul className="st-palette-list st-outline" aria-label="Reorder blocks">
        {parts.map((part, index) => <li key={`${index}-${part.slice(0, 20)}`} draggable className={`${over === index && dragging !== index ? 'is-over' : ''}${dragging === index ? ' is-dragging' : ''}`}
          onDragStart={event => { setDragging(index); event.dataTransfer.setData(BLOCK_MIME, String(index)); event.dataTransfer.effectAllowed = 'move' }}
          onDragOver={event => { if (dragging !== null) { event.preventDefault(); setOver(index) } }}
          onDrop={event => { event.preventDefault(); if (dragging !== null) move(dragging, index); setDragging(null); setOver(null) }}
          onDragEnd={() => { setDragging(null); setOver(null) }}
          onClick={() => jump(index)}>
          <em>{blockKind(part)}</em><span>{part.replace(/^[#>\-*\d.\s`![]+/, '').split('\n')[0] || part.split('\n')[0]}</span>
          <button type="button" className="st-tool" aria-label="Move block up" disabled={index === 0} onClick={event => { event.stopPropagation(); move(index, index - 1) }}>↑</button>
          <button type="button" className="st-tool" aria-label="Move block down" disabled={index === parts.length - 1} onClick={event => { event.stopPropagation(); move(index, index + 1) }}>↓</button>
        </li>)}
      </ul>
    </Group>}
  </>
}

/* ----------------------------------------------- full-screen document shell */

type FocusProps = { kind: Kind; title: string; auto: Autosave; hint?: string; onClose: () => void; actions?: ReactNode; inspector: ReactNode; children: ReactNode; toolbar?: ReactNode; palette?: ReactNode; paletteLabel?: string }

function FocusShell({ kind, title, auto, hint, onClose, actions, inspector, children, toolbar, palette, paletteLabel = 'Elements' }: FocusProps) {
  const [inspectorOpen, setInspectorOpen] = useState(() => window.innerWidth > 900)
  const [paletteOpen, setPaletteOpen] = useState(() => window.innerWidth > 900)
  const close = useCallback(async () => { await auto.flush(); onClose() }, [auto, onClose])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !(event.target instanceof HTMLSelectElement)) void close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])
  return <div className="st-focus" role="dialog" aria-modal="true" aria-label={`${KINDS[kind].label} editor`}>
    <header className="st-focus-bar">
      <button type="button" className="st-tool" onClick={() => void close()}><ArrowLeft size={15}/><span>Studio</span></button>
      <div className="st-crumb"><span>{KINDS[kind].plural}</span><ChevronRight size={12}/><strong>{title || `Untitled ${KINDS[kind].label.toLowerCase()}`}</strong></div>
      <SaveStatus state={auto.state} savedAt={auto.savedAt} onRetry={auto.retry} hint={hint}/>
      <div className="st-focus-actions">{toolbar}{actions}{palette && <button type="button" className="st-tool" aria-pressed={paletteOpen} onClick={() => setPaletteOpen(open => !open)}>{paletteLabel}</button>}<button type="button" className="st-tool" aria-pressed={inspectorOpen} onClick={() => setInspectorOpen(open => !open)}>Details</button></div>
    </header>
    <div className={`st-focus-body${inspectorOpen ? ' has-inspector' : ''}${palette && paletteOpen ? ' has-palette' : ''}`}>
      {palette && paletteOpen && <aside className="st-palette" aria-label={paletteLabel}>{palette}</aside>}
      <main className="st-focus-main">{children}</main>
      {inspectorOpen && <aside className="st-inspector st-focus-inspector" aria-label="Details">{inspector}</aside>}
    </div>
  </div>
}

type EditorCommon<T extends { id: number }> = { item: T | null; onSaved: (item: T) => void; onCreated: (id: string) => void; onDeleted: (id: number) => void; onClose: () => void }

function confirmDelete(label: string) { return confirmDialog({ title: `Delete this ${label}?`, message: 'This can\u2019t be undone.', confirmLabel: `Delete ${label}`, danger: true }) }

/* -------------------------------------------------------- article editor */

function ArticleEditor({ item, blogs, defaultBlog, onSaved, onCreated, onDeleted, onClose, user }: EditorCommon<Article> & { blogs: BlogProfile[]; defaultBlog: number | null; user: CurrentUser }) {
  const server = useRef<Article | null>(item)
  const [blog, setBlog] = useState<number | null>(item?.blog ?? defaultBlog)
  const [title, setTitle] = useState(item?.title ?? '')
  const [excerpt, setExcerpt] = useState(item?.excerpt ?? '')
  const [text, setText] = useState(item?.body ?? '')
  const [customCss, setCustomCss] = useState(item?.custom_css ?? '')
  const [customHtml, setCustomHtml] = useState(item?.custom_html ?? '')
  const [tags, setTags] = useState(item?.tags.join(', ') ?? '')
  const [commentsEnabled, setCommentsEnabled] = useState(item?.comments_enabled ?? true)
  const [status, setStatus] = useState<Article['status']>(item?.status ?? 'draft')
  const [scheduledAt, setScheduledAt] = useState(item?.scheduled_at ? item.scheduled_at.slice(0, 16) : '')
  const [cover, setCover] = useState<string | null>(item?.cover ?? null)
  const [coverStamp, setCoverStamp] = useState(0)
  const coverFile = useRef<File | null>(null)
  const [view, setView] = useState<'write' | 'split' | 'preview'>('write')
  const [error, setError] = useState('')
  const bodyRef = useRef<HTMLTextAreaElement | null>(null)
  const images = useInlineImages(bodyRef, text, setText)
  const pickCover = (file: File) => { coverFile.current = file; setCover(URL.createObjectURL(file)); setCoverStamp(stamp => stamp + 1) }
  const valid = Boolean(title.trim() && text.trim())
  const draft = { blog, title, excerpt, text, tags, coverStamp, customCss, customHtml, commentsEnabled }

  const auto = useAutosave(draft, async value => {
    const file = coverFile.current
    const values = { blog: value.blog, title: value.title.trim(), excerpt: value.excerpt, body: value.text, tags: parseTags(value.tags), custom_css: value.customCss, custom_html: value.customHtml, comments_enabled: value.commentsEnabled }
    const wasNew = !server.current
    const saved = await apiRequest<Article>(server.current ? `/blogs/${server.current.slug}/` : '/blogs/', { method: server.current ? 'PATCH' : 'POST', body: body(values, file && { field: 'cover', file }) })
    if (coverFile.current === file) coverFile.current = null
    server.current = saved
    setCover(saved.cover)
    setError('')
    onSaved(saved)
    if (wasNew) onCreated(String(saved.id))
  }, valid)

  const commit = async (changes: { status: Article['status']; scheduled_at: string | null }) => {
    setError('')
    await auto.flush()
    if (!server.current) { setError('Add a title and some text first.'); return }
    try {
      const saved = await apiRequest<Article>(`/blogs/${server.current.slug}/`, { method: 'PATCH', body: JSON.stringify(changes) })
      server.current = saved; setStatus(saved.status); onSaved(saved)
    } catch { setError(changes.status === 'scheduled' ? 'Choose a time in the future.' : 'Status could not be changed.') }
  }
  const remove = async () => { if (!server.current || !(await confirmDelete('article'))) return; try { await apiRequest(`/blogs/${server.current.slug}/`, { method: 'DELETE' }); onDeleted(server.current.id); onClose() } catch { setError('Article could not be deleted.') } }
  const blogRecord = blogs.find(entry => entry.id === blog)
  const live = status === 'published'

  return <FocusShell kind="article" palette={<BlockPalette field={bodyRef} value={text} onChange={setText} onImages={images.addFiles}/>} paletteLabel="Blocks" title={title} auto={auto} hint={valid ? 'Autosave on' : 'Add a title and text to start saving'} onClose={onClose}
    toolbar={<Segmented label="View" value={view} onChange={setView} options={[{ value: 'write', label: 'Write' }, { value: 'split', label: 'Split' }, { value: 'preview', label: 'Preview' }]}/>}
    actions={live ? <><span className="st-live">Live</span><button type="button" className="st-tool" onClick={() => void commit({ status: 'draft', scheduled_at: null })}>Unpublish</button></> : <button type="button" className="st-primary" disabled={!valid || !blog || auto.state === 'saving'} title={!blog ? 'Choose a blog in Details first' : undefined} onClick={() => void commit({ status: 'published', scheduled_at: null })}>Publish</button>}
    inspector={<>
      <Group title="Article">
        <Row label="Blog"><select value={blog ?? ''} onChange={event => setBlog(event.target.value ? Number(event.target.value) : null)}><option value="">Choose a blog</option>{blogs.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}</select></Row>
        {blogs.length === 0 && <p className="st-hint">You need a blog to publish. Create one from the Blogs layer.</p>}
        <Row label="Tags"><input value={tags} placeholder="design, notes" onChange={event => setTags(event.target.value)}/></Row>
        <Row label="Comments"><label className="st-check"><input type="checkbox" checked={commentsEnabled} onChange={event => setCommentsEnabled(event.target.checked)}/> Allow readers to comment</label></Row>
        <Row label="Cover" stack>{cover && <img className="st-thumb" src={cover} alt="Article cover"/>}<FilePick label={cover ? 'Replace cover' : 'Add cover'} accept="image/jpeg,image/png,image/webp" onPick={file => { coverFile.current = file; setCover(URL.createObjectURL(file)); setCoverStamp(stamp => stamp + 1) }}/></Row>
      </Group>
      <Group title="Publishing">
        <Row label="Status"><span className={`st-badge st-badge-${status}`}>{status}</span></Row>
        {status !== 'published' && <><Row label="Schedule"><input type="datetime-local" value={scheduledAt} onChange={event => setScheduledAt(event.target.value)}/></Row><button type="button" className="st-tool st-wide" disabled={!valid || !scheduledAt || !blog} onClick={() => void commit({ status: 'scheduled', scheduled_at: new Date(scheduledAt).toISOString() })}>{status === 'scheduled' ? 'Reschedule' : 'Schedule'}</button></>}
        {live && <p className="st-hint">This article is live. Changes autosave straight to the published version.</p>}
        {blogRecord && <Link className="st-link" to={`/blogs/@${user.handle}/${blogRecord.slug}`}>View blog <ArrowUpRight size={12}/></Link>}
        {error && <p className="st-error" role="alert">{error}</p>}
      </Group>
      <CodeGroup css={customCss} html={customHtml} onCss={setCustomCss} onHtml={setCustomHtml} scopeHint=".st-prose p"/>
      <Group title="Stats"><dl className="st-stats"><div><dt>Words</dt><dd>{words(text)}</dd></div><div><dt>Read time</dt><dd>{Math.max(1, Math.round(words(text) / 220))} min</dd></div><div><dt>Characters</dt><dd>{text.length.toLocaleString()}</dd></div></dl></Group>
      {server.current && <Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete article</DangerButton></Group>}
    </>}>
    <div className={`st-paper st-view-${view}`}>
      <div className={`st-paper-col${images.over ? ' is-dropping' : ''}`} {...images.bind}>
        <CoverZone cover={cover} onFile={pickCover}/>
        <AutoTextarea label="Title" className="st-title" value={title} placeholder="Untitled article" maxLength={180} autoFocus={!item} onChange={setTitle}/>
        <AutoTextarea label="Excerpt" className="st-excerpt" value={excerpt} placeholder="A one-line summary readers see in lists" maxLength={300} onChange={setExcerpt}/>
        {view !== 'preview' && <MarkdownToolbar field={bodyRef} value={text} onChange={setText}/>}
        {view !== 'preview' && <AutoTextarea label="Article body" inputRef={bodyRef} className="st-body" value={text} minRows={14} placeholder="Start writing. Markdown works. Drop or paste images to add them." onChange={setText}/>}
        {images.uploading && <p className="st-hint" role="status">Uploading image…</p>}{images.message && <p className="st-error" role="alert">{images.message}</p>}
      </div>
      {view !== 'write' && <div className="st-paper-col st-paper-preview"><h1 className="st-preview-title">{title || 'Untitled article'}</h1>{excerpt && <p className="st-preview-excerpt">{excerpt}</p>}<MarkdownPreview value={text}/>{customCss && <style>{scopeCss(customCss, '.st-paper-preview')}</style>}{customHtml && <SandboxedHtml html={customHtml} title="Custom HTML preview"/>}</div>}
    </div>
  </FocusShell>
}

/* ------------------------------------------------------------ page editor */

function PageEditor({ item, onSaved, onCreated, onDeleted, onClose, user }: EditorCommon<StudioPageItem> & { user: CurrentUser }) {
  const server = useRef<StudioPageItem | null>(item)
  const [title, setTitle] = useState(item?.title ?? '')
  const [slug, setSlug] = useState(item?.slug ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [customCss, setCustomCss] = useState(item?.custom_css ?? '')
  const [customHtml, setCustomHtml] = useState(item?.custom_html ?? '')
  const [text, setText] = useState(item?.content.map(block => block.text).join('\n\n') ?? '')
  const [visibility, setVisibility] = useState<StudioPageItem['visibility']>(item?.visibility ?? 'private')
  const [status, setStatus] = useState<StudioPageItem['status']>(item?.status ?? 'draft')
  const [view, setView] = useState<'write' | 'split' | 'preview'>('write')
  const [error, setError] = useState('')
  const bodyRef = useRef<HTMLTextAreaElement | null>(null)
  const images = useInlineImages(bodyRef, text, setText)
  const valid = Boolean(title.trim())
  const auto = useAutosave({ title, slug, description, text, visibility, customCss, customHtml }, async value => {
    const values = { title: value.title.trim(), slug: value.slug.trim(), description: value.description, content: value.text.trim() ? [{ id: 'page-copy', type: 'paragraph', text: value.text.trim() }] : [], visibility: value.visibility, custom_css: value.customCss, custom_html: value.customHtml }
    const wasNew = !server.current
    const saved = await apiRequest<StudioPageItem>(server.current ? `/studio/pages/${server.current.slug}/` : '/studio/pages/', { method: server.current ? 'PATCH' : 'POST', body: JSON.stringify(values) })
    server.current = saved; setSlug(saved.slug); setError(''); onSaved(saved)
    if (wasNew) onCreated(String(saved.id))
  }, valid)
  const setPublication = async (next: StudioPageItem['status']) => {
    await auto.flush()
    if (!server.current) return
    try { const saved = await apiRequest<StudioPageItem>(`/studio/pages/${server.current.slug}/`, { method: 'PATCH', body: JSON.stringify({ status: next, ...(next === 'published' && visibility === 'private' ? { visibility: 'public' } : {}) }) }); server.current = saved; setStatus(saved.status); setVisibility(saved.visibility); onSaved(saved); setError('') } catch { setError('Status could not be changed.') }
  }
  const remove = async () => { if (!server.current || !(await confirmDelete('page'))) return; try { await apiRequest(`/studio/pages/${server.current.slug}/`, { method: 'DELETE' }); onDeleted(server.current.id); onClose() } catch { setError('Page could not be deleted.') } }
  const live = status === 'published'
  return <FocusShell kind="page" palette={<BlockPalette field={bodyRef} value={text} onChange={setText} onImages={images.addFiles}/>} paletteLabel="Blocks" title={title} auto={auto} hint={valid ? 'Autosave on' : 'Add a title to start saving'} onClose={onClose}
    toolbar={<Segmented label="View" value={view} onChange={setView} options={[{ value: 'write', label: 'Write' }, { value: 'split', label: 'Split' }, { value: 'preview', label: 'Preview' }]}/>}
    actions={live ? <><span className="st-live">Live</span><button type="button" className="st-tool" onClick={() => void setPublication('draft')}>Unpublish</button></> : <button type="button" className="st-primary" disabled={!valid || auto.state === 'saving'} onClick={() => void setPublication('published')}>Publish</button>}
    inspector={<>
      <Group title="Page">
        <Row label="URL"><input value={slug} placeholder="generated from title" maxLength={180} onChange={event => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}/></Row>
        <Row label="Visibility"><select value={visibility} onChange={event => setVisibility(event.target.value as StudioPageItem['visibility'])}><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option></select></Row>
        <Row label="Summary" stack><textarea rows={3} maxLength={300} value={description} placeholder="Shown in link previews" onChange={event => setDescription(event.target.value)}/></Row>
      </Group>
      <Group title="Publishing">
        <Row label="Status"><span className={`st-badge st-badge-${status}`}>{status}</span></Row>
        {live && visibility === 'public' && slug && <Link className="st-link" to={`/studio/pages/${user.handle}/${slug}`}>View live page <ArrowUpRight size={12}/></Link>}
        {live && <p className="st-hint">This page is live. Changes autosave straight to it.</p>}
        {error && <p className="st-error" role="alert">{error}</p>}
      </Group>
      <CodeGroup css={customCss} html={customHtml} onCss={setCustomCss} onHtml={setCustomHtml} scopeHint=".st-prose p"/>
      <Group title="Stats"><dl className="st-stats"><div><dt>Words</dt><dd>{words(text)}</dd></div><div><dt>Characters</dt><dd>{text.length.toLocaleString()}</dd></div></dl></Group>
      {server.current && <Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete page</DangerButton></Group>}
    </>}>
    <div className={`st-paper st-view-${view}`}>
      <div className={`st-paper-col${images.over ? ' is-dropping' : ''}`} {...images.bind}>
        <AutoTextarea label="Title" className="st-title" value={title} placeholder="Untitled page" maxLength={160} autoFocus={!item} onChange={setTitle}/>
        {view !== 'preview' && <MarkdownToolbar field={bodyRef} value={text} onChange={setText}/>}
        {view !== 'preview' && <AutoTextarea label="Page content" inputRef={bodyRef} className="st-body" value={text} minRows={14} placeholder="Write the page. Markdown works. Drop or paste images to add them." onChange={setText}/>}
        {images.uploading && <p className="st-hint" role="status">Uploading image…</p>}{images.message && <p className="st-error" role="alert">{images.message}</p>}
      </div>
      {view !== 'write' && <div className="st-paper-col st-paper-preview"><h1 className="st-preview-title">{title || 'Untitled page'}</h1><MarkdownPreview value={text}/>{customCss && <style>{scopeCss(customCss, '.st-paper-preview')}</style>}{customHtml && <SandboxedHtml html={customHtml} title="Custom HTML preview"/>}</div>}
    </div>
  </FocusShell>
}

/* ------------------------------------------------------------ blog editor */

function BlogEditor({ item, articles, onOpenArticle, onSaved, onCreated, onDeleted, onClose, user }: EditorCommon<BlogProfile> & { articles: Article[]; onOpenArticle: (id: number) => void; user: CurrentUser }) {
  const server = useRef<BlogProfile | null>(item)
  const [title, setTitle] = useState(item?.title ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [accent, setAccent] = useState(item?.accent ?? 'graphite')
  const [customCss, setCustomCss] = useState(item?.custom_css ?? '')
  const [customHtml, setCustomHtml] = useState(item?.custom_html ?? '')
  const [cover, setCover] = useState<string | null>(item?.cover ?? null)
  const [coverStamp, setCoverStamp] = useState(0)
  const coverFile = useRef<File | null>(null)
  const [error, setError] = useState('')
  const valid = Boolean(title.trim())
  const pickCover = (file: File) => { coverFile.current = file; setCover(URL.createObjectURL(file)); setCoverStamp(stamp => stamp + 1) }
  const auto = useAutosave({ title, description, accent, coverStamp, customCss, customHtml }, async value => {
    const file = coverFile.current
    const wasNew = !server.current
    const saved = await apiRequest<BlogProfile>(server.current ? `/studio/blogs/${server.current.slug}/` : '/studio/blogs/', { method: server.current ? 'PATCH' : 'POST', body: body({ title: value.title.trim(), description: value.description, accent: value.accent, custom_css: value.customCss, custom_html: value.customHtml }, file && { field: 'cover', file }) })
    if (coverFile.current === file) coverFile.current = null
    server.current = saved; setCover(saved.cover); setError(''); onSaved(saved)
    if (wasNew) onCreated(String(saved.id))
  }, valid)
  const remove = async () => { if (!server.current || !(await confirmDelete('blog'))) return; try { await apiRequest(`/studio/blogs/${server.current.slug}/`, { method: 'DELETE' }); onDeleted(server.current.id); onClose() } catch { setError('This blog still contains articles. Move or delete them first.') } }
  const mine = articles.filter(article => server.current && article.blog === server.current.id)
  return <FocusShell kind="blog" title={title} auto={auto} hint={valid ? 'Autosave on' : 'Add a title to start saving'} onClose={onClose}
    actions={server.current ? <Link className="st-tool" to={`/blogs/@${user.handle}/${server.current.slug}`}>View blog <ArrowUpRight size={12}/></Link> : null}
    inspector={<>
      <Group title="Look">
        <Row label="Palette"><Swatches value={accent} onChange={setAccent}/></Row>
        <Row label="Cover" stack>{cover && <img className="st-thumb" src={cover} alt="Blog cover"/>}<FilePick label={cover ? 'Replace cover' : 'Add cover'} accept="image/jpeg,image/png,image/webp" onPick={file => { coverFile.current = file; setCover(URL.createObjectURL(file)); setCoverStamp(stamp => stamp + 1) }}/></Row>
        {server.current && <p className="st-hint">Address: /{server.current.slug}</p>}
      </Group>
      <CodeGroup css={customCss} html={customHtml} onCss={setCustomCss} onHtml={setCustomHtml} scopeHint=".public-blog-article h2"/>
      <Group title={`Articles (${mine.length})`} action={server.current ? <Link className="st-link" to={`/studio?kind=article&id=new&blog=${server.current.id}`}>New <Plus size={12}/></Link> : undefined}>
        {mine.map(article => <button key={article.id} type="button" className="st-list-item" onClick={() => onOpenArticle(article.id)}><strong>{article.title}</strong><small>{article.status}</small></button>)}
        {server.current && mine.length === 0 && <p className="st-hint">No articles in this blog yet.</p>}
        {!server.current && <p className="st-hint">Name your blog to start adding articles.</p>}
      </Group>
      {error && <p className="st-error" role="alert">{error}</p>}
      {server.current && <Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete blog</DangerButton></Group>}
    </>}>
    <div className={`st-paper st-masthead public-blog-${accent}`}>
      <div className="st-paper-col">
        <CoverZone cover={cover} onFile={pickCover}/>
        <div className="st-masthead-owner">{user.avatar ? <img src={user.avatar} alt=""/> : <span>{(user.display_name || user.handle).slice(0, 1).toUpperCase()}</span>}<small>@{user.handle}</small></div>
        <AutoTextarea label="Blog title" className="st-title" value={title} placeholder="Name your blog" maxLength={120} autoFocus={!item} onChange={setTitle}/>
        <AutoTextarea label="About this blog" className="st-excerpt" value={description} placeholder="What is this blog about?" maxLength={1000} onChange={setDescription}/>
        <div className="st-masthead-list">{mine.slice(0, 5).map(article => <div key={article.id}><strong>{article.title}</strong><small>{article.status}</small></div>)}</div>
      </div>
    </div>
  </FocusShell>
}

/* -------------------------------------------------- canvas editor plumbing */

function Canvas({ label, status, children, width = 560, after }: { label: string; status?: string; children: ReactNode; width?: number; after?: { label: string; width: number; content: ReactNode } }) {
  return <section className="st-canvas" aria-label="Canvas"><div className="st-frame-wrap" style={{ width }}><div className="st-frame-label"><span>{label}</span>{status && <em>{status}</em>}</div><div className="st-frame">{children}</div></div>
    {after && <div className="st-frame-wrap st-frame-next" style={{ width: after.width }}><div className="st-frame-label"><span>{after.label}</span></div><div className="st-frame">{after.content}</div></div>}</section>
}

/* ----------------------------------------------------------- post editor */

function PostEditor({ item, onSaved, onCreated, onDeleted, onClose, user }: EditorCommon<Post> & { user: CurrentUser }) {
  const server = useRef<Post | null>(item)
  const [exists, setExists] = useState(Boolean(item))
  const [text, setText] = useState(item?.body ?? '')
  const [visibility, setVisibility] = useState<Visibility>(item?.visibility ?? 'public')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const auto = useAutosave({ text, visibility }, async value => {
    const saved = await apiRequest<Post>(`/posts/${server.current!.id}/`, { method: 'PATCH', body: JSON.stringify({ body: value.text.trim(), visibility: value.visibility }) })
    server.current = saved; onSaved(saved); setError('')
  }, exists && Boolean(text.trim()))
  useReportSave(auto)
  const publish = async () => {
    if (!text.trim() || busy) return
    setBusy(true); setError('')
    try { const saved = await apiRequest<Post>('/posts/', { method: 'POST', body: JSON.stringify({ body: text.trim(), visibility }) }); server.current = saved; setExists(true); auto.markSaved(); onSaved(saved); onCreated(String(saved.id)) }
    catch { setError('Your post could not be published.') } finally { setBusy(false) }
  }
  const remove = async () => { if (!server.current || !(await confirmDelete('post'))) return; try { await apiRequest(`/posts/${server.current.id}/`, { method: 'DELETE' }); onDeleted(server.current.id); onClose() } catch { setError('Post could not be deleted.') } }
  return <>
    <Canvas label="Post" status={exists ? VISIBILITY_LABEL[visibility] : 'Not published'}>
      <article className="st-post">
        <header><span className="st-avatar">{(user.display_name || user.handle).slice(0, 1).toUpperCase()}</span><div><strong>{user.display_name || user.handle}</strong><small>@{user.handle}</small></div></header>
        <AutoTextarea label="Post text" className="st-post-text" value={text} minRows={3} maxLength={5000} autoFocus={!item} placeholder="What would you like to share?" onChange={setText}/>
        <footer><span>{text.length}/5000</span>{!exists && <button type="button" className="st-primary" disabled={!text.trim() || busy} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish post'}</button>}</footer>
      </article>
    </Canvas>
    <aside className="st-inspector" aria-label="Details">
      <Group title="Post"><Row label="Who can see" stack><Segmented label="Visibility" value={visibility} onChange={setVisibility} options={(Object.keys(VISIBILITY_LABEL) as Visibility[]).map(value => ({ value, label: VISIBILITY_LABEL[value] }))}/></Row>
        {exists ? <p className="st-hint">Edits to published posts autosave and appear immediately.</p> : <p className="st-hint">Posts are public as soon as you publish. Autosave starts after that.</p>}
        {exists && server.current && <Link className="st-link" to={`/posts/${server.current.id}`}>Open in feed <ArrowUpRight size={12}/></Link>}
        {error && <p className="st-error" role="alert">{error}</p>}</Group>
      {exists && <Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete post</DangerButton></Group>}
    </aside>
  </>
}

/* --------------------------------------------------------- moment editor */

function MomentEditor({ item, onSaved, onCreated, onDeleted, onClose }: EditorCommon<Moment>) {
  const server = useRef<Moment | null>(item)
  const [exists, setExists] = useState(Boolean(item))
  const [file, setFile] = useState<File | null>(null)
  const [localUrl, setLocalUrl] = useState('')
  const [caption, setCaption] = useState(item?.caption ?? '')
  const [alt, setAlt] = useState(item?.alt_text ?? '')
  const [kind, setKind] = useState<'post' | 'story'>(item?.kind ?? 'post')
  const [visibility, setVisibility] = useState<Visibility>(item?.visibility ?? 'public')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const auto = useAutosave({ caption, alt, visibility }, async value => {
    const saved = await apiRequest<Moment>(`/moments/${server.current!.id}/`, { method: 'PATCH', body: JSON.stringify({ caption: value.caption, alt_text: value.alt, visibility: value.visibility }) })
    server.current = saved; onSaved(saved); setError('')
  }, exists)
  useReportSave(auto)
  useEffect(() => () => { if (localUrl) URL.revokeObjectURL(localUrl) }, [localUrl])
  const pick = (next: File) => { setFile(next); setLocalUrl(URL.createObjectURL(next)) }
  const share = async () => {
    if (!file || busy) return
    setBusy(true); setError('')
    const data = new FormData(); data.set('media', file); data.set('caption', caption); data.set('alt_text', alt); data.set('visibility', visibility); data.set('kind', kind)
    try { const saved = await apiRequest<Moment>('/moments/', { method: 'POST', body: data }); server.current = saved; setExists(true); auto.markSaved(); onSaved(saved); onCreated(String(saved.id)) }
    catch { setError('Moment could not be shared. Check the file type and size.') } finally { setBusy(false) }
  }
  const remove = async () => { if (!server.current || !(await confirmDelete('Moment'))) return; try { await apiRequest(`/moments/${server.current.id}/`, { method: 'DELETE' }); onDeleted(server.current.id); onClose() } catch { setError('Moment could not be deleted.') } }
  const source = exists ? server.current?.media : localUrl
  const isVideo = exists ? server.current?.media_type === 'video' : file?.type.startsWith('video/')
  return <>
    <Canvas label="Moment" status={exists ? VISIBILITY_LABEL[visibility] : 'Not shared'} width={440}>
      <div className="st-moment">
        {source ? (isVideo ? <video src={source} controls preload="metadata"/> : <img src={source} alt={alt || caption}/>) : <label className="st-drop"><Upload size={22}/><strong>Drop a photo or video</strong><small>JPEG, PNG, WebP, GIF, MP4. Images up to 15 MB, video up to 100 MB.</small><input type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime" onChange={event => { const next = event.target.files?.[0]; if (next) pick(next) }}/></label>}
        <div className="st-moment-caption"><AutoTextarea label="Caption" className="st-caption" value={caption} maxLength={500} placeholder="Add a caption" onChange={setCaption}/>{!exists && <button type="button" className="st-primary" disabled={!file || busy} onClick={() => void share()}>{busy ? 'Sharing…' : 'Share Moment'}</button>}</div>
      </div>
    </Canvas>
    <aside className="st-inspector" aria-label="Details">
      <Group title="Moment">
        <Row label="Type" stack>{exists ? <span className="st-badge">{server.current?.kind === 'story' ? 'Story' : 'Post'}</span> : <Segmented label="Moment type" value={kind} onChange={setKind} options={[{ value: 'post', label: 'Post' }, { value: 'story', label: 'Story' }]}/>}</Row>
        <Row label="Who can see" stack><Segmented label="Visibility" value={visibility} onChange={setVisibility} options={(Object.keys(VISIBILITY_LABEL) as Visibility[]).map(value => ({ value, label: VISIBILITY_LABEL[value] }))}/></Row>
        <Row label="Alt text" stack><textarea rows={3} maxLength={250} value={alt} placeholder="Describe the image for people who can't see it" onChange={event => setAlt(event.target.value)}/></Row>
        {exists && server.current && <p className="st-hint">{server.current.kind === 'story' ? `${server.current.view_count ?? 0} views` : `${server.current.like_count ?? 0} likes, ${server.current.comment_count ?? 0} comments`}.</p>}
        {exists && server.current?.expires_at && <p className="st-hint">Expires {new Date(server.current.expires_at).toLocaleString()}.</p>}
        {!exists && <p className="st-hint">Moments are shared as soon as you press Share. Autosave starts after that.</p>}
        {error && <p className="st-error" role="alert">{error}</p>}
      </Group>
      {exists && <Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete Moment</DangerButton></Group>}
    </aside>
  </>
}

/* ---------------------------------------------------------- story editor */

const STORY_GRADIENTS: { from: string; to: string }[] = [
  { from: '#1d2671', to: '#c33764' }, { from: '#f12711', to: '#f5af19' }, { from: '#0f2027', to: '#2c5364' }, { from: '#614385', to: '#516395' },
  { from: '#134e5e', to: '#71b280' }, { from: '#232526', to: '#6b6e73' }, { from: '#ee9ca7', to: '#ffdde1' }, { from: '#000000', to: '#434343' },
]
const STORY_SOLIDS = ['#000000', '#ffffff', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899']
const STORY_EMOJI = ['🔥', '❤️', '😂', '😍', '🙌', '✨', '🎉', '👀', '💯', '🌍', '☕', '🎧']
const newLayerId = () => `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
const validUrl = (value: string) => /^https?:\/\/[^\s"'<>\\]+$/.test(value) && value.length <= 500
const layerLabel = (layer: StoryLayer) => layer.type === 'text' ? (layer.text || 'Empty text') : layer.type === 'emoji' ? `${layer.char} Emoji` : layer.type === 'link' ? `Link: ${layer.label || layer.url}` : `@${layer.handle}`
type StoryElementSpec = { type: StoryLayer['type']; char?: string }
const STORY_ELEMENT_MIME = 'application/x-elsewhere-element'
const dragElement = (spec: StoryElementSpec) => (event: React.DragEvent) => { event.dataTransfer.setData(STORY_ELEMENT_MIME, JSON.stringify(spec)); event.dataTransfer.setData('text/plain', ''); event.dataTransfer.effectAllowed = 'copy' }
const layerValid = (layer: StoryLayer) => (layer.type !== 'link' || (validUrl(layer.url ?? '') && (layer.label ?? '').length <= 40)) && (layer.type !== 'mention' || /^[A-Za-z0-9_.-]{1,40}$/.test(layer.handle ?? ''))

/** Everything about the selected element that matters, without opening the Details panel. */
function SelectionBar({ layer, onEdit, onForward, onBack, onDuplicate, onRemove }: { layer: StoryLayer; onEdit: (next: Partial<StoryLayer>) => void; onForward: () => void; onBack: () => void; onDuplicate: () => void; onRemove: () => void }) {
  const [min, max] = layerSizeRange(layer.type)
  return <div className="sd-selbar" role="toolbar" aria-label="Selected element">
    {layer.type === 'text' && <>
      <input className="sd-quick" aria-label="Text" dir="auto" maxLength={280} value={layer.text ?? ''} onChange={event => onEdit({ text: event.target.value })}/>
      <input type="color" aria-label="Text colour" value={layer.color ?? '#ffffff'} onChange={event => onEdit({ color: event.target.value })}/>
      <select aria-label="Font" value={layer.font ?? 'sans'} onChange={event => onEdit({ font: event.target.value as StoryFont })}>{(Object.keys(STORY_FONTS) as StoryFont[]).map(key => <option key={key} value={key}>{STORY_FONTS[key].label}</option>)}</select>
      <select aria-label="Backing" value={layer.bg ?? 'none'} onChange={event => onEdit({ bg: event.target.value as StoryLayer['bg'] })}><option value="none">No backing</option><option value="soft">Shade</option><option value="solid">Solid</option></select>
    </>}
    {layer.type === 'link' && <>
      <input className="sd-quick" aria-label="Label" maxLength={40} value={layer.label ?? ''} onChange={event => onEdit({ label: event.target.value })}/>
      <input className="sd-quick" aria-label="Address" type="url" placeholder="https://example.com" value={layer.url ?? ''} onChange={event => onEdit({ url: event.target.value.trim() })}/>
    </>}
    {layer.type === 'mention' && <input className="sd-quick" aria-label="Handle" placeholder="their_handle" maxLength={40} value={layer.handle ?? ''} onChange={event => onEdit({ handle: event.target.value.replace(/^@/, '').replace(/[^A-Za-z0-9_.-]/g, '') })}/>}
    <button type="button" className="st-tool" aria-label="Smaller" onClick={() => onEdit({ size: clampSize(layer.type, layer.size - (max - min) / 12) })}>A−</button>
    <button type="button" className="st-tool" aria-label="Larger" onClick={() => onEdit({ size: clampSize(layer.type, layer.size + (max - min) / 12) })}>A+</button>
    <button type="button" className="st-tool" aria-label="Rotate left 15 degrees" onClick={() => onEdit({ rotation: normalizeRotation(layer.rotation - 15) })}>↺</button>
    <button type="button" className="st-tool" aria-label="Rotate right 15 degrees" onClick={() => onEdit({ rotation: normalizeRotation(layer.rotation + 15) })}>↻</button>
    <button type="button" className="st-tool" disabled={layer.rotation === 0} onClick={() => onEdit({ rotation: 0 })}>Reset</button>
    <button type="button" className="st-tool" onClick={onForward}>Forward</button>
    <button type="button" className="st-tool" onClick={onBack}>Back</button>
    <button type="button" className="st-tool" onClick={onDuplicate}>Duplicate</button>
    <button type="button" className="st-tool" onClick={onRemove}>Delete</button>
  </div>
}

function StoryEditor({ item, onSaved, onCreated, onDeleted, onClose }: EditorCommon<Moment>) {
  const server = useRef<Moment | null>(item)
  const [exists, setExists] = useState(Boolean(item))
  const [file, setFile] = useState<File | null>(null)
  const [localUrl, setLocalUrl] = useState('')
  const [design, setDesign] = useState<StoryDesign>(() => item?.story && Object.keys(item.story).length ? { filter: 'none', duration: 5, layers: [], ...item.story } : { background: { kind: 'gradient', ...STORY_GRADIENTS[0], angle: 160 }, filter: 'none', duration: 6, layers: [] })
  const [caption, setCaption] = useState(item?.caption ?? '')
  const [alt, setAlt] = useState(item?.alt_text ?? '')
  const [visibility, setVisibility] = useState<Visibility>(item?.visibility ?? 'public')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const layers = useMemo(() => design.layers ?? [], [design.layers])
  const selected = layers.find(layer => layer.id === selectedId) ?? null
  const hasMedia = Boolean(file || server.current?.media)
  const allValid = layers.every(layerValid)
  const canShare = (hasMedia || (design.background && layers.length > 0)) && allValid

  const auto = useAutosave({ design, caption, alt, visibility }, async value => {
    const saved = await apiRequest<Moment>(`/moments/${server.current!.id}/`, { method: 'PATCH', body: JSON.stringify({ story: value.design, caption: value.caption, alt_text: value.alt, visibility: value.visibility }) })
    server.current = saved; onSaved(saved); setError('')
  }, exists && allValid)
  useReportSave(auto)
  useEffect(() => () => { if (localUrl) URL.revokeObjectURL(localUrl) }, [localUrl])

  const patch = (next: Partial<StoryDesign>) => setDesign(current => ({ ...current, ...next }))
  const setLayers = (update: (current: StoryLayer[]) => StoryLayer[]) => setDesign(current => ({ ...current, layers: update(current.layers ?? []) }))
  const edit = (id: string, next: Partial<StoryLayer>) => setLayers(current => current.map(layer => layer.id === id ? { ...layer, ...next } : layer))
  const add = (layer: Omit<StoryLayer, 'id'>) => {
    if (layers.length >= 30) { setError('A Story can have up to 30 layers.'); return }
    const id = newLayerId()
    setLayers(current => [...current, { id, ...layer }]); setSelectedId(id); setError('')
  }
  const place = (at: { x: number; y: number } | undefined, fallbackX: number, fallbackY: number) => ({ x: at ? Math.round(Math.min(100, Math.max(0, at.x)) * 10) / 10 : fallbackX, y: at ? Math.round(Math.min(100, Math.max(0, at.y)) * 10) / 10 : fallbackY })
  const addText = (at?: { x: number; y: number }) => add({ type: 'text', ...place(at, 50, 45), size: 9, rotation: 0, text: 'Tap to edit', color: '#ffffff', font: 'display', bg: 'none', align: 'center' })
  const addEmoji = (char: string, at?: { x: number; y: number }) => add({ type: 'emoji', ...place(at, 50, 60), size: 18, rotation: 0, char })
  const addLink = (at?: { x: number; y: number }) => add({ type: 'link', ...place(at, 50, 82), size: 5, rotation: 0, label: 'Read more', url: 'https://', color: '#ffffff' })
  const addMention = (at?: { x: number; y: number }) => add({ type: 'mention', ...place(at, 50, 70), size: 5, rotation: 0, handle: '' })
  const createElement = (spec: StoryElementSpec, at?: { x: number; y: number }) => { if (spec.type === 'text') addText(at); else if (spec.type === 'link') addLink(at); else if (spec.type === 'mention') addMention(at); else addEmoji(spec.char ?? '✨', at) }
  const stageDrop = (event: React.DragEvent) => {
    const raw = event.dataTransfer.getData(STORY_ELEMENT_MIME)
    if (!raw) { dropFile(event); return }
    event.preventDefault()
    const canvas = (event.currentTarget as HTMLElement).querySelector('.sc')
    const rect = canvas?.getBoundingClientRect()
    try { createElement(JSON.parse(raw) as StoryElementSpec, rect && rect.width ? { x: ((event.clientX - rect.left) / rect.width) * 100, y: ((event.clientY - rect.top) / rect.height) * 100 } : undefined) } catch { /* ignore malformed drags */ }
  }
  const stageOver = (event: React.DragEvent) => { event.preventDefault(); if (event.dataTransfer.types.includes(STORY_ELEMENT_MIME)) event.dataTransfer.dropEffect = 'copy' }
  const transform = (id: string, change: { size?: number; rotation?: number }) => edit(id, change)
  const command = (id: string, name: 'delete' | 'duplicate') => {
    if (name === 'delete') { setLayers(current => current.filter(layer => layer.id !== id)); setSelectedId(null); return }
    const source = layers.find(layer => layer.id === id)
    if (source) { const { id: _id, ...rest } = source; void _id; add({ ...rest, x: Math.min(95, source.x + 6), y: Math.min(95, source.y + 6) }) }
  }
  const duplicate = () => { if (selected) { const { id: _id, ...rest } = selected; void _id; add({ ...rest, x: Math.min(95, selected.x + 6), y: Math.min(95, selected.y + 6) }) } }
  const removeLayer = () => { if (selected) { setLayers(current => current.filter(layer => layer.id !== selected.id)); setSelectedId(null) } }
  const reorder = (direction: 1 | -1) => {
    if (!selected) return
    setLayers(current => { const index = current.findIndex(layer => layer.id === selected.id); const target = index + direction; if (target < 0 || target >= current.length) return current; const next = [...current]; [next[index], next[target]] = [next[target], next[index]]; return next })
  }
  const pick = (next: File) => { setFile(next); setLocalUrl(URL.createObjectURL(next)); setError('') }
  const dropFile = (event: React.DragEvent) => { event.preventDefault(); const next = event.dataTransfer.files[0]; if (next && /^(image|video)\//.test(next.type) && !exists) pick(next) }

  const share = async () => {
    if (!canShare || busy) return
    setBusy(true); setError('')
    try {
      let saved: Moment
      if (file) {
        const data = new FormData()
        data.set('media', file); data.set('kind', 'story'); data.set('story', JSON.stringify(design)); data.set('caption', caption); data.set('alt_text', alt); data.set('visibility', visibility)
        saved = await apiRequest<Moment>('/moments/', { method: 'POST', body: data })
      } else {
        saved = await apiRequest<Moment>('/moments/', { method: 'POST', body: JSON.stringify({ kind: 'story', story: design, caption, alt_text: alt, visibility }) })
      }
      server.current = saved; setExists(true); auto.markSaved(); onSaved(saved); onCreated(String(saved.id))
    } catch { setError('Story could not be shared. Check the file type and size, and that every link is valid.') } finally { setBusy(false) }
  }
  const remove = async () => { if (!server.current || !(await confirmDelete('Story'))) return; try { await apiRequest(`/moments/${server.current.id}/`, { method: 'DELETE' }); onDeleted(server.current.id); onClose() } catch { setError('Story could not be deleted.') } }

  const source = server.current?.media || localUrl
  const isVideo = server.current?.media ? server.current.media_type === 'video' : file?.type.startsWith('video/')
  const [now] = useState(() => Date.now())
  const expired = Boolean(server.current?.expires_at && new Date(server.current.expires_at).getTime() < now)
  const background = design.background
  const title = caption || (layers.find(layer => layer.type === 'text')?.text ?? '')

  const palette = <>
    <Group title="Drag onto the Story">
      <div className="sd-tiles">
        {([['text', 'Aa', 'Text'], ['link', '↗', 'Link'], ['mention', '@', 'Mention']] as const).map(([type, glyph, name]) => <button key={type} type="button" className="sd-tile" draggable onDragStart={dragElement({ type })} onClick={() => createElement({ type })} aria-label={`Add ${name}`}><span aria-hidden="true">{glyph}</span>{name}</button>)}
      </div>
    </Group>
    <Group title="Stickers">
      <div className="sd-grid sd-grid-3" role="group" aria-label="Emoji stickers">{STORY_EMOJI.map(char => <button key={char} type="button" className="sd-emoji" draggable onDragStart={dragElement({ type: 'emoji', char })} onClick={() => addEmoji(char)} aria-label={`Add ${char}`}>{char}</button>)}</div>
    </Group>
    <p className="st-hint">Drag onto the canvas, or click to add. Select an element to drag it, pull the corner to resize and the round handle to rotate. Arrow keys nudge, [ and ] rotate, + and − resize, Delete removes.</p>
  </>
  return <FocusShell kind="story" palette={palette} title={title} auto={auto} hint={exists ? 'Autosave on' : 'Share to start saving'} onClose={onClose}
    actions={exists ? <span className={expired ? 'st-badge' : 'st-live'}>{expired ? 'Expired' : 'Live'}</span> : <button type="button" className="st-primary" disabled={!canShare || busy} title={canShare ? undefined : 'Add a photo, or a background and something on it'} onClick={() => void share()}>{busy ? 'Sharing…' : 'Share to Story'}</button>}
    inspector={<>
      <Group title="Background">
        {!exists && <Row label="Photo or video" stack><FilePick label={file ? 'Choose a different file' : 'Choose a file'} accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime" onPick={pick}/></Row>}
        <div className="sd-bg" role="group" aria-label="Background colour">
          {STORY_GRADIENTS.map(gradient => <button key={gradient.from + gradient.to} type="button" aria-label={`Gradient ${gradient.from} to ${gradient.to}`} aria-pressed={background?.kind === 'gradient' && background.from === gradient.from && background.to === gradient.to} style={{ background: `linear-gradient(160deg, ${gradient.from}, ${gradient.to})` }} onClick={() => patch({ background: { kind: 'gradient', ...gradient, angle: 160 } })}/>)}
          {STORY_SOLIDS.map(color => <button key={color} type="button" aria-label={`Colour ${color}`} aria-pressed={background?.kind === 'solid' && background.color === color} style={{ background: color, outline: color === '#000000' ? '1px solid var(--color-border)' : undefined }} onClick={() => patch({ background: { kind: 'solid', color } })}/>)}
        </div>
        {background?.kind === 'gradient' && <>
          <Row label="Colours"><div className="sd-colors"><input type="color" aria-label="Gradient start" value={background.from} onChange={event => patch({ background: { ...background, from: event.target.value } })}/><input type="color" aria-label="Gradient end" value={background.to} onChange={event => patch({ background: { ...background, to: event.target.value } })}/></div></Row>
          <Row label={`Angle ${background.angle}°`} stack><input className="sd-range" type="range" min={0} max={360} value={background.angle} onChange={event => patch({ background: { ...background, angle: Number(event.target.value) } })}/></Row>
        </>}
        {background?.kind === 'solid' && <Row label="Colour"><div className="sd-colors"><input type="color" aria-label="Background colour" value={background.color} onChange={event => patch({ background: { kind: 'solid', color: event.target.value } })}/></div></Row>}
        {hasMedia && <p className="st-hint">The colour shows behind photos that don't fill the screen.</p>}
      </Group>
      <Group title="Filter"><div className="sd-chips" role="radiogroup" aria-label="Filter">{(Object.keys(STORY_FILTERS) as StoryFilter[]).map(key => <button key={key} type="button" role="radio" aria-checked={(design.filter ?? 'none') === key} className="sd-chip" onClick={() => patch({ filter: key })}>{STORY_FILTERS[key].label}</button>)}</div>{!hasMedia && <p className="st-hint">Filters apply to photos and videos.</p>}</Group>
      <Group title="Add to your Story">
        <div className="sd-inline"><button type="button" className="st-tool" onClick={() => addText()}>Text</button><button type="button" className="st-tool" onClick={() => addLink()}>Link</button><button type="button" className="st-tool" onClick={() => addMention()}>Mention</button></div>
        <div className="sd-grid" role="group" aria-label="Emoji stickers">{STORY_EMOJI.map(char => <button key={char} type="button" className="sd-emoji" aria-label={`Add ${char}`} onClick={() => addEmoji(char)}>{char}</button>)}</div>
      </Group>
      {selected && <Group title={selected.type === 'text' ? 'Text' : selected.type === 'emoji' ? 'Emoji' : selected.type === 'link' ? 'Link sticker' : 'Mention'} action={<button type="button" className="st-tool" onClick={removeLayer}>Remove</button>}>
        {selected.type === 'text' && <>
          <Row label="Text" stack><textarea rows={3} maxLength={280} dir="auto" value={selected.text ?? ''} onChange={event => edit(selected.id, { text: event.target.value })}/></Row>
          <Row label="Colour"><div className="sd-colors"><input type="color" aria-label="Text colour" value={selected.color ?? '#ffffff'} onChange={event => edit(selected.id, { color: event.target.value })}/></div></Row>
          <Row label="Font" stack><div className="sd-chips" role="radiogroup" aria-label="Font">{(Object.keys(STORY_FONTS) as StoryFont[]).map(key => <button key={key} type="button" role="radio" aria-checked={(selected.font ?? 'sans') === key} className="sd-chip" style={{ fontFamily: STORY_FONTS[key].family, fontWeight: STORY_FONTS[key].weight }} onClick={() => edit(selected.id, { font: key })}>{STORY_FONTS[key].label}</button>)}</div></Row>
          <Row label="Backing" stack><Segmented label="Text background" value={selected.bg ?? 'none'} onChange={value => edit(selected.id, { bg: value })} options={[{ value: 'none', label: 'None' }, { value: 'soft', label: 'Shade' }, { value: 'solid', label: 'Solid' }]}/></Row>
          <Row label="Align" stack><Segmented label="Alignment" value={selected.align ?? 'center'} onChange={value => edit(selected.id, { align: value })} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]}/></Row>
        </>}
        {selected.type === 'link' && <>
          <Row label="Label" stack><input maxLength={40} value={selected.label ?? ''} onChange={event => edit(selected.id, { label: event.target.value })}/></Row>
          <Row label="Address" stack><input type="url" inputMode="url" value={selected.url ?? ''} placeholder="https://example.com" onChange={event => edit(selected.id, { url: event.target.value.trim() })} onBlur={event => { const value = event.target.value.trim(); if (value && !/^https?:\/\//i.test(value)) edit(selected.id, { url: `https://${value}` }) }}/></Row>
          {!validUrl(selected.url ?? '') && <p className="st-error" role="alert">Enter a full http:// or https:// address. Until then this Story can't be saved.</p>}
          <Row label="Colour"><div className="sd-colors"><input type="color" aria-label="Sticker colour" value={selected.color ?? '#ffffff'} onChange={event => edit(selected.id, { color: event.target.value })}/></div></Row>
        </>}
        {selected.type === 'mention' && <>
          <Row label="Handle" stack><input maxLength={40} value={selected.handle ?? ''} placeholder="their_handle" onChange={event => edit(selected.id, { handle: event.target.value.replace(/^@/, '').replace(/[^A-Za-z0-9_.-]/g, '') })}/></Row>
          {!selected.handle && <p className="st-error" role="alert">Enter a handle. Until then this Story can't be saved.</p>}
        </>}
        <Row label={`Size ${selected.size}`} stack><input className="sd-range" type="range" min={layerSizeRange(selected.type)[0]} max={layerSizeRange(selected.type)[1]} step={0.5} value={selected.size} onChange={event => edit(selected.id, { size: Number(event.target.value) })}/></Row>
        <Row label={`Rotation ${selected.rotation}°`} stack><input className="sd-range" type="range" min={-180} max={180} value={selected.rotation} onChange={event => edit(selected.id, { rotation: Number(event.target.value) })}/></Row>
        <div className="sd-inline"><button type="button" className="st-tool" onClick={() => reorder(1)}>Bring forward</button><button type="button" className="st-tool" onClick={() => reorder(-1)}>Send back</button><button type="button" className="st-tool" onClick={duplicate}>Duplicate</button></div>
      </Group>}
      <Group title={`Layers (${layers.length})`}>
        {layers.length === 0 ? <p className="st-hint">Nothing added yet. Add text, a sticker or a link above, then drag it on the Story.</p>
          : <ul className="sd-layer-list">{[...layers].reverse().map(layer => <li key={layer.id}><button type="button" aria-current={layer.id === selectedId} onClick={() => setSelectedId(layer.id)}><span>{layerLabel(layer)}</span></button></li>)}</ul>}
      </Group>
      <Group title="Timing">
        <Row label={`On screen for ${design.duration ?? 5}s`} stack><input className="sd-range" type="range" min={3} max={15} value={design.duration ?? 5} disabled={Boolean(isVideo)} onChange={event => patch({ duration: Number(event.target.value) })}/></Row>
        {isVideo && <p className="st-hint">Videos play for their full length.</p>}
      </Group>
      <Group title="Details">
        <Row label="Who can see" stack><Segmented label="Visibility" value={visibility} onChange={setVisibility} options={(Object.keys(VISIBILITY_LABEL) as Visibility[]).map(value => ({ value, label: VISIBILITY_LABEL[value] }))}/></Row>
        <Row label="Caption" stack><textarea rows={2} maxLength={500} value={caption} onChange={event => setCaption(event.target.value)} placeholder="Shown at the bottom of your Story"/></Row>
        <Row label="Alt text" stack><textarea rows={2} maxLength={250} value={alt} placeholder="Describe the photo for people who can't see it" onChange={event => setAlt(event.target.value)}/></Row>
        {exists && server.current && <p className="st-hint">{server.current.view_count ?? 0} views, {server.current.like_count ?? 0} likes.{server.current.expires_at ? ` ${expired ? 'Expired' : 'Expires'} ${new Date(server.current.expires_at).toLocaleString()}.` : ''}</p>}
        {!exists && <p className="st-hint">Stories are shared when you press Share to Story. They disappear after 24 hours. Autosave starts after that.</p>}
        {error && <p className="st-error" role="alert">{error}</p>}
      </Group>
      {exists && <Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete Story</DangerButton></Group>}
    </>}>
    <div className="sd-stage" onDragOver={stageOver} onDrop={stageDrop}>
      <div className="sd-stagecol">
      {selected && <SelectionBar layer={selected} onEdit={next => edit(selected.id, next)} onForward={() => reorder(1)} onBack={() => reorder(-1)} onDuplicate={duplicate} onRemove={removeLayer}/>}
      <div className="sd-phone">
        <StoryCanvas design={design} editable selectedId={selectedId} onSelect={setSelectedId} onMove={(id, x, y) => edit(id, { x, y })} onTransform={transform} onCommand={command} label="Story canvas">
          {source && (isVideo ? <video src={source} muted loop autoPlay playsInline/> : <img src={source} alt={alt || caption} draggable={false}/>)}
        </StoryCanvas>
      </div>
      </div>
    </div>
  </FocusShell>
}

/* ---------------------------------------------------------- world editor */

function WorldEditor({ item, onSaved, onCreated }: Pick<EditorCommon<World>, 'item' | 'onSaved' | 'onCreated'>) {
  const server = useRef<World | null>(item)
  const [name, setName] = useState(item?.name ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [category, setCategory] = useState(item?.category ?? '')
  const [rules, setRules] = useState(item?.rules ?? '')
  const [accent, setAccent] = useState(item?.accent ?? 'graphite')
  const [visibility, setVisibility] = useState<World['visibility']>(item?.visibility ?? 'private')
  const [cover, setCover] = useState<string | null>(item?.cover ?? null)
  const [coverStamp, setCoverStamp] = useState(0)
  const coverFile = useRef<File | null>(null)
  const [error, setError] = useState('')
  const auto = useAutosave({ name, description, category, rules, accent, visibility, coverStamp }, async value => {
    const file = coverFile.current
    const wasNew = !server.current
    const saved = await apiRequest<World>(server.current ? `/worlds/${server.current.slug}/` : '/worlds/', { method: server.current ? 'PATCH' : 'POST', body: body({ name: value.name.trim(), description: value.description, category: value.category, rules: value.rules, accent: value.accent, visibility: value.visibility }, file && { field: 'cover', file }) })
    if (coverFile.current === file) coverFile.current = null
    server.current = saved; setCover(saved.cover); setError(''); onSaved(saved)
    if (wasNew) onCreated(String(saved.id))
  }, Boolean(name.trim() && description.trim()))
  useReportSave(auto)
  return <>
    <Canvas label="World" status={visibility} width={640}>
      <div className={`st-world st-world-${accent}`}>
        <div className="st-world-cover" style={cover ? { backgroundImage: `url(${cover})` } : undefined}/>
        <div className="st-world-body">
          <AutoTextarea label="World name" className="st-title st-title-sm" value={name} placeholder="Name your World" maxLength={100} autoFocus={!item} onChange={setName}/>
          <AutoTextarea label="Description" className="st-excerpt" value={description} minRows={2} maxLength={500} placeholder="What is this community about?" onChange={setDescription}/>
          <h4>Rules</h4>
          <AutoTextarea label="Rules" className="st-rules" value={rules} minRows={3} maxLength={5000} placeholder="House rules members agree to" onChange={setRules}/>
        </div>
      </div>
    </Canvas>
    <aside className="st-inspector" aria-label="Details">
      <Group title="World">
        <Row label="Visibility"><select value={visibility} onChange={event => setVisibility(event.target.value as World['visibility'])}><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option></select></Row>
        {!server.current && <p className="st-hint">{name.trim() && description.trim() ? 'Saving…' : 'Add a name and a description to start saving.'} New Worlds start private so you can set them up first.</p>}
        <Row label="Category"><input maxLength={60} value={category} placeholder="Community" onChange={event => setCategory(event.target.value)}/></Row>
        <Row label="Palette"><Swatches value={accent} onChange={setAccent}/></Row>
        <Row label="Cover" stack><FilePick label={cover ? 'Replace cover' : 'Add cover'} accept="image/jpeg,image/png,image/webp" onPick={file => { coverFile.current = file; setCover(URL.createObjectURL(file)); setCoverStamp(stamp => stamp + 1) }}/></Row>
        {server.current && <><p className="st-hint">{server.current.member_count} members</p><Link className="st-link" to="/worlds">Open Worlds <ArrowUpRight size={12}/></Link></>}
        {error && <p className="st-error" role="alert">{error}</p>}
      </Group>
    </aside>
  </>
}

/* ----------------------------------------------------- discussion editor */

function DiscussionEditor({ item, worlds, onSaved, onCreated, onDeleted, onClose }: EditorCommon<Discussion> & { worlds: World[] }) {
  const server = useRef<Discussion | null>(item)
  const [exists, setExists] = useState(Boolean(item))
  const [world, setWorld] = useState(item ? String(item.world) : '')
  const [title, setTitle] = useState(item?.title ?? '')
  const [text, setText] = useState(item?.body ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = Boolean(world && title.trim() && text.trim())
  const auto = useAutosave({ world, title, text }, async value => {
    const saved = await apiRequest<Discussion>(`/discussions/${server.current!.id}/`, { method: 'PATCH', body: JSON.stringify({ world: Number(value.world), title: value.title.trim(), body: value.text }) })
    server.current = saved; onSaved(saved); setError('')
  }, exists && ready)
  useReportSave(auto)
  const publish = async () => {
    if (!ready || busy) return
    setBusy(true); setError('')
    try { const saved = await apiRequest<Discussion>('/discussions/', { method: 'POST', body: JSON.stringify({ world: Number(world), title: title.trim(), body: text }) }); server.current = saved; setExists(true); auto.markSaved(); onSaved(saved); onCreated(String(saved.id)) }
    catch { setError('Discussion could not be published. Choose a World you own.') } finally { setBusy(false) }
  }
  const remove = async () => { if (!server.current || !(await confirmDelete('discussion'))) return; try { await apiRequest(`/discussions/${server.current.id}/`, { method: 'DELETE' }); onDeleted(server.current.id); onClose() } catch { setError('Discussion could not be deleted.') } }
  return <>
    <Canvas label="Discussion" status={exists ? 'Published' : 'Not published'} width={640}>
      <article className="st-thread">
        <AutoTextarea label="Discussion title" className="st-title st-title-sm" value={title} placeholder="What do you want to discuss?" maxLength={180} autoFocus={!item} onChange={setTitle}/>
        <AutoTextarea label="Discussion" className="st-post-text" value={text} minRows={6} placeholder="Give people the context." onChange={setText}/>
        {!exists && <footer><button type="button" className="st-primary" disabled={!ready || busy} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish discussion'}</button></footer>}
      </article>
    </Canvas>
    <aside className="st-inspector" aria-label="Details">
      <Group title="Discussion">
        <Row label="World"><select value={world} onChange={event => setWorld(event.target.value)}><option value="">Choose a World</option>{worlds.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></Row>
        {worlds.length === 0 && <p className="st-hint">You need a World to start a discussion. Create one from the Worlds layer.</p>}
        {exists ? <p className="st-hint">Edits autosave and appear immediately. {server.current?.reply_count ?? 0} replies.</p> : <p className="st-hint">Discussions go live when you publish. Autosave starts after that.</p>}
        {error && <p className="st-error" role="alert">{error}</p>}
      </Group>
      {exists && <Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete discussion</DangerButton></Group>}
    </aside>
  </>
}

/* ---------------------------------------------------------- answer editor */

function AnswerEditor({ item, onSaved, onDeleted, onClose }: { item: Answer } & Pick<EditorCommon<Answer>, 'onSaved' | 'onDeleted' | 'onClose'>) {
  const [text, setText] = useState(item.body)
  const [error, setError] = useState('')
  const auto = useAutosave({ text }, async value => { const saved = await apiRequest<Answer>(`/answers/${item.id}/`, { method: 'PATCH', body: JSON.stringify({ body: value.text }) }); onSaved({ ...item, ...saved }); setError('') }, Boolean(text.trim()))
  useReportSave(auto)
  const remove = async () => { if (!(await confirmDelete('answer'))) return; try { await apiRequest(`/answers/${item.id}/`, { method: 'DELETE' }); onDeleted(item.id); onClose() } catch { setError('Answer could not be deleted.') } }
  return <>
    <Canvas label="Answer" status={item.is_accepted ? 'Accepted' : undefined} width={620}>
      <article className="st-thread"><h2 className="st-question">{item.question_title}</h2><AutoTextarea label="Answer" className="st-post-text" value={text} minRows={8} onChange={setText}/></article>
    </Canvas>
    <aside className="st-inspector" aria-label="Details"><Group title="Answer"><p className="st-hint">{item.is_accepted ? 'The asker accepted this answer.' : 'Community answer.'} Edits autosave.</p>{error && <p className="st-error" role="alert">{error}</p>}</Group><Group title="Danger zone"><DangerButton onClick={() => void remove()}>Delete answer</DangerButton></Group></aside>
  </>
}

/* -------------------------------------------------------- profile editor */

function ProfileEditor({ user, onUpdated }: { user: CurrentUser; onUpdated: (user: CurrentUser) => void }) {
  const [displayName, setDisplayName] = useState(user.display_name)
  const [bio, setBio] = useState(user.bio)
  const [website, setWebsite] = useState(user.website)
  const [avatar, setAvatar] = useState(user.avatar)
  const [cover, setCover] = useState(user.cover)
  const [error, setError] = useState('')
  const upload = async (field: 'avatar' | 'cover', file: File) => {
    const data = new FormData(); data.set(field, file)
    try { const updated = await apiRequest<CurrentUser>('/auth/me/', { method: 'PATCH', body: data }); onUpdated(updated); setAvatar(updated.avatar); setCover(updated.cover); setError('') } catch { setError('That image could not be saved. Use a JPEG, PNG or WebP.') }
  }
  const auto = useAutosave({ displayName, bio, website }, async value => { onUpdated(await apiRequest<CurrentUser>('/auth/me/', { method: 'PATCH', body: JSON.stringify({ display_name: value.displayName.trim(), bio: value.bio.trim(), website: value.website.trim() }) })); setError('') }, true)
  useReportSave(auto)
  return <>
    <Canvas label="Profile" width={640} after={{ label: 'Personal page', width: 520, content: <div className="st-profile-page"><div className="st-page-card"><h2>Your public page</h2><p>Arrange sections, add text, images and buttons, and pick a tone. The editor opens full screen so you can see the whole page while you work.</p><Link className="st-link" to="/studio/page">Open page editor <ArrowUpRight size={12}/></Link><Link className="st-link" to="/studio/designer">Canvas &amp; code designer <ArrowUpRight size={12}/></Link></div></div> }}>
      <div className="st-profile">
        <div className="st-profile-cover" style={cover ? { backgroundImage: `url(${cover})` } : undefined}/>
        <div className="st-profile-head"><span className="st-avatar st-avatar-lg">{avatar ? <img src={avatar} alt=""/> : (displayName || user.handle).slice(0, 1).toUpperCase()}</span><div><input aria-label="Display name" className="st-profile-name" value={displayName} maxLength={80} onChange={event => setDisplayName(event.target.value)}/><small>@{user.handle}</small></div></div>
        <AutoTextarea label="Biography" className="st-excerpt" value={bio} minRows={2} maxLength={280} placeholder="Say something about yourself" onChange={setBio}/>
      </div>
    </Canvas>
    <aside className="st-inspector" aria-label="Details"><Group title="Identity">
      <Row label="Website"><input type="url" value={website} maxLength={200} placeholder="https://" onChange={event => setWebsite(event.target.value)}/></Row>
      <Row label="Avatar" stack><FilePick label="Replace avatar" accept="image/jpeg,image/png,image/webp,image/gif" onPick={file => void upload('avatar', file)}/></Row>
      <Row label="Cover" stack><FilePick label="Replace cover" accept="image/jpeg,image/png,image/webp" onPick={file => void upload('cover', file)}/></Row>
      <Link className="st-link" to={`/profiles/${user.handle}`}>View public profile <ArrowUpRight size={12}/></Link>
      {error && <p className="st-error" role="alert">{error}</p>}
    </Group></aside>
  </>
}

/* ----------------------------------------------------------- media library */

type LibraryRecord = { key: string; name: string; url: string; media_type: Asset['media_type']; alt_text: string; size: number; created_at: string; source: string; deletePath?: string }

function MediaCanvas({ assets, moments, articles, worlds, blogs, user }: { assets: Collection<Asset>; moments: Collection<Moment>; articles: Collection<Article>; worlds: Collection<World>; blogs: Collection<BlogProfile>; user: CurrentUser }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const records = useMemo<LibraryRecord[]>(() => [
    ...assets.items.map(item => ({ key: `asset-${item.id}`, name: item.name, url: item.url, media_type: item.media_type, alt_text: item.alt_text, size: item.size, created_at: item.created_at, source: 'Upload', deletePath: `/studio/assets/${item.id}/` })),
    ...moments.items.map(item => ({ key: `moment-${item.id}`, name: item.caption || `Moment ${item.id}`, url: item.media, media_type: item.media_type, alt_text: item.alt_text, size: 0, created_at: item.created_at, source: 'Moment' })),
    ...articles.items.filter(item => item.cover).map(item => ({ key: `article-${item.id}`, name: item.title, url: item.cover!, media_type: 'image' as const, alt_text: '', size: 0, created_at: item.updated_at, source: 'Article cover' })),
    ...blogs.items.filter(item => item.cover).map(item => ({ key: `blog-${item.id}`, name: item.title, url: item.cover!, media_type: 'image' as const, alt_text: '', size: 0, created_at: item.updated_at, source: 'Blog cover' })),
    ...worlds.items.filter(item => item.cover).map(item => ({ key: `world-${item.id}`, name: item.name, url: item.cover!, media_type: 'image' as const, alt_text: '', size: 0, created_at: item.created_at, source: 'World cover' })),
    ...(user.avatar ? [{ key: 'avatar', name: 'Profile avatar', url: user.avatar, media_type: 'image' as const, alt_text: '', size: 0, created_at: '', source: 'Profile' }] : []),
    ...(user.cover ? [{ key: 'cover', name: 'Profile cover', url: user.cover, media_type: 'image' as const, alt_text: '', size: 0, created_at: '', source: 'Profile' }] : []),
  ], [assets.items, moments.items, articles.items, blogs.items, worlds.items, user.avatar, user.cover])
  const visible = records.filter(item => (filter === 'all' || item.media_type === filter) && `${item.name} ${item.source}`.toLowerCase().includes(query.toLowerCase()))
  const current = records.find(item => item.key === selected) ?? null
  const used = assets.items.reduce((total, item) => total + item.size, 0)
  const upload = async (file: File) => {
    setBusy(true); setMessage('')
    const data = new FormData(); data.set('file', file); data.set('name', file.name); data.set('alt_text', '')
    try { const created = await apiRequest<Asset>('/studio/assets/', { method: 'POST', body: data }); assets.upsert(created); setSelected(`asset-${created.id}`) } catch { setMessage('Upload failed. Images up to 15 MB, video up to 100 MB, audio and PDF up to 25 MB.') } finally { setBusy(false) }
  }
  const remove = async (item: LibraryRecord) => { if (!item.deletePath || !(await confirmDelete('file'))) return; try { await apiRequest(item.deletePath, { method: 'DELETE' }); assets.refresh(); setSelected('') } catch { setMessage('File could not be deleted.') } }
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); setMessage('URL copied.') } catch { setMessage('This browser blocked copying.') } }
  return <>
    <section className="st-canvas st-canvas-media" aria-label="Media library">
      <div className="st-media-bar"><label className="st-search"><Search size={14}/><input aria-label="Search media" placeholder="Search media" value={query} onChange={event => setQuery(event.target.value)}/></label>
        <Segmented label="Type" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'image', label: 'Images' }, { value: 'video', label: 'Video' }, { value: 'audio', label: 'Audio' }, { value: 'document', label: 'Files' }]}/>
        <label className={`st-primary st-upload${busy ? ' is-busy' : ''}`}><Upload size={14}/>{busy ? 'Uploading…' : 'Upload'}<input type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/ogg,audio/wav,audio/mp4,application/pdf" onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = '' }}/></label></div>
      <div className="st-media-grid">{visible.map(item => <button type="button" key={item.key} className={`st-tile${selected === item.key ? ' is-selected' : ''}`} onClick={() => setSelected(item.key)} aria-pressed={selected === item.key}>
        {item.media_type === 'image' ? <img src={item.url} alt={item.alt_text}/> : <span className="st-tile-kind">{item.media_type}</span>}<span className="st-tile-name">{item.name}</span></button>)}</div>
      {visible.length === 0 && <p className="st-empty">No media yet. Upload a file to start your library.</p>}
    </section>
    <aside className="st-inspector" aria-label="Details">
      {current ? <Group title="File">
        {current.media_type === 'image' ? <img className="st-thumb" src={current.url} alt={current.alt_text}/> : current.media_type === 'video' ? <video className="st-thumb" src={current.url} controls preload="metadata"/> : <a className="st-link" href={current.url} target="_blank" rel="noreferrer">Open file <ArrowUpRight size={12}/></a>}
        <Row label="Name"><span className="st-value">{current.name}</span></Row><Row label="Source"><span className="st-value">{current.source}</span></Row>{current.size > 0 && <Row label="Size"><span className="st-value">{(current.size / 1024 / 1024).toFixed(2)} MB</span></Row>}
        <button type="button" className="st-tool st-wide" onClick={() => void copy(current.url)}>Copy URL</button>
        {current.deletePath && <DangerButton onClick={() => void remove(current)}>Delete file</DangerButton>}
      </Group> : <Group title="Library"><p className="st-hint">Select a file to see its details.</p></Group>}
      <Group title="Storage"><p className="st-hint">{(used / 1024 / 1024).toFixed(1)} MB of 500 MB used by uploads.</p></Group>
      {message && <p className="st-hint" role="status">{message}</p>}
    </aside>
  </>
}

/* ------------------------------------------------------------- start page */

function StartCanvas({ user, recent, counts, onCreate, onOpen }: { user: CurrentUser; recent: { kind: Kind; id: number; title: string; date: string }[]; counts: Partial<Record<Kind, number>>; onCreate: (kind: Kind) => void; onOpen: (kind: Kind, id: number) => void }) {
  return <>
    <section className="st-canvas st-canvas-start" aria-label="Start">
      <div className="st-start">
        <h1>{user.display_name || user.handle}'s studio</h1>
        <p>Everything you make on Elsewhere lives here. Pick a layer on the left, or start something new.</p>
        <div className="st-create-grid">{(['article', 'page', 'blog', 'post', 'moment', 'story', 'world', 'discussion'] as Kind[]).map(kind => { const Icon = KINDS[kind].icon; return <button type="button" key={kind} onClick={() => onCreate(kind)}><Icon size={18}/><strong>New {KINDS[kind].label.toLowerCase()}</strong></button> })}</div>
        <h2>Recent</h2>
        {recent.length === 0 ? <p className="st-empty">Nothing yet. Your work will show up here.</p> : <ul className="st-recent">{recent.map(item => { const Icon = KINDS[item.kind].icon; return <li key={`${item.kind}-${item.id}`}><button type="button" onClick={() => onOpen(item.kind, item.id)}><Icon size={15}/><strong>{item.title}</strong><span>{KINDS[item.kind].label}</span><time>{new Date(item.date).toLocaleDateString()}</time></button></li> })}</ul>}
      </div>
    </section>
    <aside className="st-inspector" aria-label="Details"><Group title="Your Elsewhere"><dl className="st-stats st-stats-col">{KIND_ORDER.filter(kind => counts[kind] !== undefined && kind !== 'media').map(kind => <div key={kind}><dt>{KINDS[kind].plural}</dt><dd>{counts[kind]}</dd></div>)}</dl></Group>
      <Group title="Autosave"><p className="st-hint">Articles, pages, blogs and Worlds save as you type and start out as drafts or private. Posts, Moments and Discussions go live when you publish them, then autosave edits.</p></Group></aside>
  </>
}

/* ---------------------------------------------------------------- the app */

type Selection = { kind: Kind | null; id: string; key: number }

function Workspace({ user, theme, onThemeChange, onUserUpdated }: { user: CurrentUser; theme: 'light' | 'dark'; onThemeChange: (theme: 'light' | 'dark') => void; onUserUpdated: (user: CurrentUser) => void }) {
  const [params, setParams] = useSearchParams()
  const pages = useCollection<StudioPageItem>('/studio/pages/')
  const blogs = useCollection<BlogProfile>('/studio/blogs/')
  const articles = useCollection<Article>(`/blogs/?author=${user.id}`)
  const posts = useCollection<Post>(`/posts/?author=${user.id}`)
  const moments = useCollection<Moment>(`/moments/?author=${user.id}&kind=post`)
  const stories = useCollection<Moment>(`/moments/?author=${user.id}&kind=story`)
  const worlds = useCollection<World>(`/worlds/?owner=${user.id}`)
  const discussions = useCollection<Discussion>(`/discussions/?author=${user.id}`)
  const answers = useCollection<Answer>(`/answers/?author=${user.id}`)
  const assets = useCollection<Asset>('/studio/assets/')

  const readSelection = useCallback((): { kind: Kind | null; id: string } => {
    const kind = params.get('kind') as Kind | null
    if (kind && kind in KINDS) return { kind, id: params.get('id') || (kind === 'profile' ? 'me' : kind === 'media' ? 'library' : 'new') }
    return { kind: null, id: '' }
  }, [params])
  const [selection, setSelection] = useState<Selection>(() => ({ ...readSelection(), key: 0 }))
  const legacy = LEGACY_SECTIONS[params.get('section') || '']
  const [collapsed, setCollapsed] = useState<Set<Kind>>(() => new Set(['media', 'answer']))
  const [filter, setFilter] = useState('')
  const [layersOpen, setLayersOpen] = useState(false)
  const [dropBlog, setDropBlog] = useState<string | null>(null)
  const [layerNote, setLayerNote] = useState('')
  const [save, setSave] = useState<SaveInfo>({ state: 'idle', savedAt: null })
  const defaultBlog = useRef<number | null>(params.get('blog') ? Number(params.get('blog')) : null)

  useEffect(() => { // keep the address bar in step with what's open
    const next = new URLSearchParams()
    if (selection.kind) { next.set('kind', selection.kind); next.set('id', selection.id) }
    setParams(next, { replace: true })
  }, [selection.kind, selection.id, setParams])
  useEffect(() => { // follow links into the studio (e.g. from a blog)
    const now = readSelection()
    if (now.kind !== selection.kind || (now.id !== selection.id && now.kind)) setSelection(current => ({ ...now, key: current.key + 1 }))
    if (params.get('blog')) defaultBlog.current = Number(params.get('blog'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])
  useEffect(() => { if (legacy) setCollapsed(current => { const next = new Set(current); next.delete(legacy); return next }) }, [legacy])

  const open = useCallback((kind: Kind | null, id = '') => setSelection(current => ({ kind, id, key: current.key + 1 })), [])
  const created = (key: number) => (id: string) => setSelection(current => current.key === key ? { ...current, id } : current)
  const close = useCallback(() => open(null), [open])
  const moveArticle = async (articleId: string, blogId: string) => {
    const article = articles.items.find(entry => String(entry.id) === articleId)
    const blog = blogs.items.find(entry => String(entry.id) === blogId)
    setDropBlog(null)
    if (!article || !blog || article.blog === blog.id) return
    try {
      const saved = await apiRequest<Article>(`/blogs/${article.slug}/`, { method: 'PATCH', body: JSON.stringify({ blog: blog.id }) })
      articles.upsert(saved); setLayerNote(`Moved “${article.title}” to ${blog.title}.`)
    } catch { setLayerNote('That article could not be moved. Try again.') }
  }
  useEffect(() => { if (!layerNote) return; const timer = window.setTimeout(() => setLayerNote(''), 4000); return () => window.clearTimeout(timer) }, [layerNote])
  const create = (kind: Kind) => { if (kind === 'article' && !blogs.items.length) { open('blog', 'new'); return } open(kind, 'new') }
  const toggle = (kind: Kind) => setCollapsed(current => { const next = new Set(current); if (next.has(kind)) next.delete(kind); else next.add(kind); return next })

  const needle = filter.trim().toLowerCase()
  const layers: { kind: Kind; items: { id: string; label: string; state?: string }[] }[] = [
    { kind: 'profile', items: [{ id: 'me', label: user.display_name || user.handle }] },
    { kind: 'page', items: pages.items.map(item => ({ id: String(item.id), label: item.title, state: item.status })) },
    { kind: 'blog', items: blogs.items.map(item => ({ id: String(item.id), label: item.title })) },
    { kind: 'article', items: articles.items.map(item => ({ id: String(item.id), label: item.title, state: item.status })) },
    { kind: 'post', items: posts.items.map(item => ({ id: String(item.id), label: preview(item.body, 'Untitled post') })) },
    { kind: 'moment', items: moments.items.map(item => ({ id: String(item.id), label: item.caption || `Moment ${item.id}` })) },
    { kind: 'story', items: stories.items.map(item => ({ id: String(item.id), label: item.caption || item.story?.layers?.find(layer => layer.type === 'text')?.text || `Story ${item.id}` })) },
    { kind: 'world', items: worlds.items.map(item => ({ id: String(item.id), label: item.name, state: item.visibility })) },
    { kind: 'discussion', items: discussions.items.map(item => ({ id: String(item.id), label: item.title })) },
    { kind: 'answer', items: answers.items.map(item => ({ id: String(item.id), label: item.question_title })) },
    { kind: 'media', items: [{ id: 'library', label: 'Library' }] },
  ]
  const counts: Partial<Record<Kind, number>> = { page: pages.items.length, blog: blogs.items.length, article: articles.items.length, post: posts.items.length, moment: moments.items.length, story: stories.items.length, world: worlds.items.length, discussion: discussions.items.length, answer: answers.items.length }
  const recent = [
    ...articles.items.map(item => ({ kind: 'article' as Kind, id: item.id, title: item.title, date: item.updated_at })),
    ...pages.items.map(item => ({ kind: 'page' as Kind, id: item.id, title: item.title, date: item.updated_at })),
    ...posts.items.map(item => ({ kind: 'post' as Kind, id: item.id, title: preview(item.body, 'Untitled post'), date: item.updated_at || item.created_at })),
    ...moments.items.map(item => ({ kind: 'moment' as Kind, id: item.id, title: item.caption || 'Untitled Moment', date: item.created_at })),
    ...stories.items.map(item => ({ kind: 'story' as Kind, id: item.id, title: item.caption || 'Untitled Story', date: item.created_at })),
    ...worlds.items.map(item => ({ kind: 'world' as Kind, id: item.id, title: item.name, date: item.created_at })),
    ...discussions.items.map(item => ({ kind: 'discussion' as Kind, id: item.id, title: item.title, date: item.updated_at })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8)

  const { kind, id } = selection
  const find = <T extends { id: number }>(collection: Collection<T>): T | null => (id === 'new' ? null : collection.items.find(entry => String(entry.id) === id) ?? null)
  const loading = [pages, blogs, articles, posts, moments, stories, worlds, discussions, answers].some(collection => collection.loading)
  const itemReady = id === 'new' || !kind || kind === 'profile' || kind === 'media' || !loading
  const crumb = kind ? KINDS[kind].plural : 'Start'

  let editor: ReactNode = <StartCanvas user={user} recent={recent} counts={counts} onCreate={create} onOpen={(next, nextId) => open(next, String(nextId))}/>
  if (kind && !itemReady) editor = <section className="st-canvas"><p className="st-empty">Loading…</p></section>
  else if (kind === 'article') editor = <ArticleEditor key={selection.key} item={find(articles)} blogs={blogs.items} defaultBlog={defaultBlog.current ?? blogs.items[0]?.id ?? null} user={user} onSaved={articles.upsert} onCreated={created(selection.key)} onDeleted={articles.remove} onClose={close}/>
  else if (kind === 'page') editor = <PageEditor key={selection.key} item={find(pages)} user={user} onSaved={pages.upsert} onCreated={created(selection.key)} onDeleted={pages.remove} onClose={close}/>
  else if (kind === 'blog') editor = <BlogEditor key={selection.key} item={find(blogs)} articles={articles.items} user={user} onOpenArticle={articleId => open('article', String(articleId))} onSaved={blogs.upsert} onCreated={created(selection.key)} onDeleted={blogs.remove} onClose={close}/>
  else if (kind === 'post') editor = <PostEditor key={selection.key} item={find(posts)} user={user} onSaved={posts.upsert} onCreated={created(selection.key)} onDeleted={posts.remove} onClose={close}/>
  else if (kind === 'moment') editor = <MomentEditor key={selection.key} item={find(moments)} onSaved={moments.upsert} onCreated={created(selection.key)} onDeleted={moments.remove} onClose={close}/>
  else if (kind === 'story') editor = <StoryEditor key={selection.key} item={find(stories)} onSaved={stories.upsert} onCreated={created(selection.key)} onDeleted={stories.remove} onClose={close}/>
  else if (kind === 'world') editor = <WorldEditor key={selection.key} item={find(worlds)} onSaved={worlds.upsert} onCreated={created(selection.key)}/>
  else if (kind === 'discussion') editor = <DiscussionEditor key={selection.key} item={find(discussions)} worlds={worlds.items} onSaved={discussions.upsert} onCreated={created(selection.key)} onDeleted={discussions.remove} onClose={close}/>
  else if (kind === 'answer') { const answer = find(answers); editor = answer ? <AnswerEditor key={selection.key} item={answer} onSaved={answers.upsert} onDeleted={answers.remove} onClose={close}/> : <section className="st-canvas"><p className="st-empty">That answer is no longer available.</p></section> }
  else if (kind === 'profile') editor = <ProfileEditor key={selection.key} user={user} onUpdated={onUserUpdated}/>
  else if (kind === 'media') editor = <MediaCanvas key={selection.key} assets={assets} moments={moments} articles={articles} worlds={worlds} blogs={blogs} user={user}/>

  const focus = Boolean(kind && KINDS[kind].focus && itemReady)
  return <SaveContext.Provider value={setSave}>
    <div className={`st${layersOpen ? ' layers-open' : ''}`} data-theme={theme}>
      <header className="st-bar">
        <Link className="st-brand" to="/" aria-label="Back to Elsewhere"><ElsewhereMark/><span>Studio</span></Link>
        <button type="button" className="st-tool st-layers-toggle" aria-expanded={layersOpen} onClick={() => setLayersOpen(value => !value)}>Layers</button>
        <div className="st-crumb"><span>{crumb}</span>{kind && <><ChevronRight size={12}/><strong>{kind === 'profile' ? 'Your profile' : id === 'new' ? `New ${KINDS[kind].label.toLowerCase()}` : KINDS[kind].label}</strong></>}</div>
        <SaveStatus state={save.state} savedAt={save.savedAt}/>
        <div className="st-bar-actions"><button type="button" className="st-icon" aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={15}/> : <Moon size={15}/>}</button><Link className="st-tool" to="/"><X size={14}/>Exit</Link></div>
      </header>
      <div className="st-grid">
        <nav className="st-layers" aria-label="Your work">
          <label className="st-search"><Search size={14}/><input aria-label="Filter layers" placeholder="Filter" value={filter} onChange={event => setFilter(event.target.value)}/></label>
          {layerNote && <p className="st-layer-note" role="status">{layerNote}</p>}
          <div className="st-layer-scroll">{layers.map(group => {
            const Icon = KINDS[group.kind].icon
            const rows = group.items.filter(entry => !needle || entry.label.toLowerCase().includes(needle))
            if (needle && rows.length === 0) return null
            const isOpen = needle ? true : !collapsed.has(group.kind)
            const single = group.kind === 'profile' || group.kind === 'media'
            return <section key={group.kind} className="st-layer-group">
              <header><button type="button" className="st-layer-head" aria-expanded={isOpen} onClick={() => toggle(group.kind)}><ChevronRight size={12} className={isOpen ? 'is-open' : ''}/><Icon size={14}/><span>{KINDS[group.kind].plural}</span>{!single && <small>{group.items.length}</small>}</button>{KINDS[group.kind].creatable && <button type="button" className="st-icon" aria-label={`New ${KINDS[group.kind].label.toLowerCase()}`} onClick={() => create(group.kind)}><Plus size={14}/></button>}</header>
              {isOpen && <ul>{rows.map(entry => <li key={entry.id}><button type="button" draggable={group.kind === 'article'} title={group.kind === 'article' ? 'Drag onto a blog to move it' : undefined} onDragStart={group.kind === 'article' ? event => { event.dataTransfer.setData('application/x-studio-article', entry.id); event.dataTransfer.effectAllowed = 'move' } : undefined} onDragOver={group.kind === 'blog' ? event => { if (event.dataTransfer.types.includes('application/x-studio-article')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropBlog(entry.id) } } : undefined} onDragLeave={group.kind === 'blog' ? () => setDropBlog(null) : undefined} onDrop={group.kind === 'blog' ? event => { event.preventDefault(); void moveArticle(event.dataTransfer.getData('application/x-studio-article'), entry.id) } : undefined} className={`st-layer${kind === group.kind && id === entry.id ? ' is-selected' : ''}${group.kind === 'blog' && dropBlog === entry.id ? ' is-drop-target' : ''}`} onClick={() => { open(group.kind, entry.id); setLayersOpen(false) }}><span>{entry.label}</span>{entry.state && <i className={`st-dot st-dot-${entry.state}`} title={entry.state}/>}</button></li>)}{rows.length === 0 && <li className="st-layer-empty">Nothing yet</li>}</ul>}
            </section>
          })}</div>
        </nav>
        {!focus && editor}
        {focus && <><section className="st-canvas st-canvas-dim" aria-hidden="true"/><aside className="st-inspector" aria-hidden="true"/></>}
      </div>
      {focus && editor}
    </div>
  </SaveContext.Provider>
}

type PublicBlog = BlogProfile & { owner: { handle: string; display_name: string; avatar: string | null }; articles: Article[] }

function usePublicBlog(routeHandle: string, slug: string) {
  const handle = routeHandle.replace(/^@/, '')
  const key = `${handle}/${slug}`
  const [state, setState] = useState<{ key: string; blog: PublicBlog | null }>({ key: '', blog: null })
  useEffect(() => {
    let active = true
    apiRequest<PublicBlog>(`/blogs/by-handle/${encodeURIComponent(handle)}/${encodeURIComponent(slug)}/`)
      .then(blog => { if (active) setState({ key, blog }) })
      .catch(() => { if (active) setState({ key, blog: null }) })
    return () => { active = false }
  }, [handle, slug, key])
  const loading = state.key !== key
  return { blog: loading ? null : state.blog, loading }
}

const publishedOn = (iso: string | null) => iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''
const minutesToRead = (body: string) => Math.max(1, Math.round(body.split(/\s+/).filter(Boolean).length / 230))
const profilePath = (handle: string) => `/profiles/${encodeURIComponent(handle)}`
const articlePath = (blog: PublicBlog, article: Article) => `/blogs/@${blog.owner.handle}/${blog.slug}/${article.slug}`

function OwnerMark({ owner }: { owner: PublicBlog['owner'] }) {
  return owner.avatar ? <img className="public-blog-mark" src={owner.avatar} alt=""/> : <span className="public-blog-mark" aria-hidden="true">{(owner.display_name || owner.handle).slice(0, 1).toUpperCase()}</span>
}

/**
 * A blog or article in Elsewhere's reading layout. Owners customise it from Studio: the accent palette
 * (`public-blog-<accent>`), the cover, and CSS/HTML scoped to `.public-blog-page` (blog) and `.article-<id>` (article).
 */
function BlogFrame({ blog, children }: { blog: PublicBlog; children: ReactNode }) {
  return <div className={`page-content public-blog-root public-blog-${blog.accent}`}>
    <article className="public-blog-page studio-frame">
      {blog.custom_css && <style>{scopeCss(blog.custom_css, '.public-blog-page')}</style>}
      {children}
      {blog.custom_html && <SandboxedHtml html={blog.custom_html} title="Custom blog content"/>}
    </article>
  </div>
}

function BlogMessage({ children, alert = false }: { children: ReactNode; alert?: boolean }) {
  return <div className="page-content public-blog-root"><div className="public-blog-page public-blog-message" role={alert ? 'alert' : 'status'}>{children}</div></div>
}

function BlogUnavailable() {
  return <BlogMessage alert><h1>This blog isn't available</h1><p>It may have been unpublished, or the link may be wrong.</p><Link to="/blogs">Browse blogs</Link></BlogMessage>
}

/** One article in a blog's list. The title link covers the whole row, so each row is a single link. */
function ArticleRow({ blog, article }: { blog: PublicBlog; article: Article }) {
  return <li className={`public-blog-article article-${article.id}${article.cover ? ' has-cover' : ''}`}>
    {article.custom_css && <style>{scopeCss(article.custom_css, `.public-blog-page .article-${article.id}`)}</style>}
    <div className="public-blog-article-text">
      <h2><Link to={articlePath(blog, article)}>{article.title}</Link></h2>
      {article.excerpt && <p>{article.excerpt}</p>}
      <div className="public-blog-meta">{article.published_at && <time dateTime={article.published_at}>{publishedOn(article.published_at)}</time>}{article.tags.length > 0 && <span>{article.tags.join(', ')}</span>}</div>
    </div>
    {article.cover && <img src={article.cover} alt="" loading="lazy"/>}
  </li>
}

/** Readers subscribe with this; the server serves it at /api/v1/…/rss.xml. */
function blogFeedURL(blog: PublicBlog) {
  return `/api/v1/blogs/by-handle/${encodeURIComponent(blog.owner.handle)}/${encodeURIComponent(blog.slug)}/rss.xml`
}

/** Lets feed readers and browsers discover the blog's RSS feed from the page. */
function useFeedLink(blog: PublicBlog | null) {
  useEffect(() => {
    if (!blog) return
    const link = document.createElement('link')
    link.rel = 'alternate'
    link.type = 'application/rss+xml'
    link.title = blog.title
    link.href = blogFeedURL(blog)
    document.head.appendChild(link)
    return () => link.remove()
  }, [blog])
}

export function PublicBlogPage() {
  const { handle: routeHandle = '', slug = '' } = useParams()
  const { blog, loading } = usePublicBlog(routeHandle, slug)
  useFeedLink(blog)
  if (loading) return <BlogMessage><p>Loading blog…</p></BlogMessage>
  if (!blog) return <BlogUnavailable/>
  const count = blog.articles.length
  return <BlogFrame blog={blog}>
    <header className="public-blog-masthead">
      {blog.cover && <img className="public-blog-cover" src={blog.cover} alt=""/>}
      <Link className="public-blog-owner" to={profilePath(blog.owner.handle)}><OwnerMark owner={blog.owner}/><span>{blog.owner.display_name || blog.owner.handle}</span><small>@{blog.owner.handle}</small></Link>
      <h1>{blog.title}</h1>
      {blog.description && <p className="public-blog-description">{blog.description}</p>}
      <a className="public-blog-rss" href={blogFeedURL(blog)} type="application/rss+xml"><Rss size={14} aria-hidden="true"/>RSS feed</a>
    </header>
    <div className="public-blog-body">
      <p className="public-blog-count">{count === 0 ? 'No articles yet' : `${count} ${count === 1 ? 'article' : 'articles'}`}</p>
      {count > 0 && <ol className="public-blog-list">{blog.articles.map(article => <ArticleRow key={article.id} blog={blog} article={article}/>)}</ol>}
    </div>
  </BlogFrame>
}

export function PublicArticlePage({ viewer = null }: { viewer?: CurrentUser | null }) {
  const { handle: routeHandle = '', slug = '', article: articleSlug = '' } = useParams()
  const { blog, loading } = usePublicBlog(routeHandle, slug)
  useFeedLink(blog)
  if (loading) return <BlogMessage><p>Loading article…</p></BlogMessage>
  const article = blog?.articles.find(item => item.slug === articleSlug)
  if (!blog || !article) return <BlogUnavailable/>
  const more = blog.articles.filter(item => item.id !== article.id).slice(0, 3)
  return <BlogFrame blog={blog}>
    <nav className="public-blog-crumb" aria-label="Blog"><Link to={`/blogs/@${blog.owner.handle}/${blog.slug}`}><ArrowLeft size={15} aria-hidden="true"/><OwnerMark owner={blog.owner}/><span>{blog.title}</span></Link></nav>
    <div className={`public-article article-${article.id}`}>
      {article.custom_css && <style>{scopeCss(article.custom_css, `.public-blog-page .article-${article.id}`)}</style>}
      <header className="public-article-head">
        <h1>{article.title}</h1>
        {article.excerpt && <p className="public-article-dek">{article.excerpt}</p>}
        <div className="public-blog-meta"><Link to={profilePath(blog.owner.handle)}>{blog.owner.display_name || `@${blog.owner.handle}`}</Link>{article.published_at && <time dateTime={article.published_at}>{publishedOn(article.published_at)}</time>}<span>{minutesToRead(article.body)} min read</span></div>
      </header>
      {article.cover && <img className="public-article-cover" src={article.cover} alt=""/>}
      <MarkdownPreview value={article.body}/>
      {article.tags.length > 0 && <ul className="public-article-tags" aria-label="Tags">{article.tags.map(tag => <li key={tag}>{tag}</li>)}</ul>}
      {article.custom_html && <SandboxedHtml html={article.custom_html} title="Custom article content"/>}
    </div>
    <ArticleComments slug={article.slug} authorId={article.author?.id ?? null} enabled={article.comments_enabled ?? true} viewer={viewer}/>
    {more.length > 0 && <section className="public-blog-more" aria-labelledby="public-blog-more-title">
      <h2 id="public-blog-more-title">More from {blog.title}</h2>
      <ol className="public-blog-list">{more.map(item => <ArticleRow key={item.id} blog={blog} article={item}/>)}</ol>
    </section>}
  </BlogFrame>
}

export function StudioPage({ authenticated, user, theme, onThemeChange, onUserUpdated }: { authenticated: boolean; user: CurrentUser | null; theme: 'light' | 'dark'; onThemeChange: (theme: 'light' | 'dark') => void; animationsEnabled?: boolean; onAnimationsChange?: (enabled: boolean) => void; onUserUpdated: (user: CurrentUser) => void }) {
  if (!authenticated || !user) return <div className="st-signin"><h1>Studio</h1><p>Sign in to create and manage your work across Elsewhere.</p><Link to="/login">Sign in ↗</Link></div>
  return <Workspace user={user} theme={theme} onThemeChange={onThemeChange} onUserUpdated={onUserUpdated}/>
}

