import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowUpRight, Plus } from './components/icons'
import { ProfileCanvasView, canvasLayerName, profileFromSite, type SiteLike } from './components/ProfileCanvas'
import { ProfileCodeView } from './components/ProfileCode'
import { apiRequest } from './lib/api'
import { confirmDialog } from './lib/confirm'
import {
  CANVAS_ANIMATIONS, CANVAS_CATALOG, CANVAS_DEFAULT_HEIGHT, CANVAS_FONTS, MAX_LAYERS, STARTER_CSS, STARTER_HTML, TEMPLATE_FIELDS, TEMPLATE_LISTS,
  clampRotation, clampWidth, clampX, clampY, newLayer, starterCanvas, type CanvasAnimation, type CanvasFont, type CanvasLayer, type CanvasLayerType, type ProfileCanvas, type ProfileMode,
} from './lib/profileCanvas'
import './designer.css'

type SiteData = SiteLike & { mode: ProfileMode; canvas: ProfileCanvas; custom_html: string; custom_css: string; visibility: 'public' | 'private' }
type Draft = { mode: ProfileMode; canvas: ProfileCanvas; html: string; css: string; visibility: 'public' | 'private' }

const snapshot = (draft: Draft) => JSON.stringify(draft)
function errorText(caught: unknown, fallback: string) {
  const details = (caught as { details?: Record<string, unknown> }).details
  const first = details && Object.values(details).flat(2).find(value => typeof value === 'string')
  return typeof first === 'string' ? first : fallback
}
function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(value), ms); return () => window.clearTimeout(timer) }, [value, ms])
  return debounced
}

/* ----------------------------------------------------------------- fields */
function Field({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={`pd-field${wide ? ' is-wide' : ''}`}><span>{label}</span>{children}</label>
}
function NumberField({ label, value, onChange, min, max, step = 1, suffix }: { label: string; value: number | undefined; onChange: (value: number | undefined) => void; min: number; max: number; step?: number; suffix?: string }) {
  return <Field label={label}><span className="pd-number"><input type="number" min={min} max={max} step={step} value={value ?? ''} onChange={event => { const raw = event.target.value; onChange(raw === '' ? undefined : Math.min(max, Math.max(min, Number(raw)))) }}/>{suffix && <em>{suffix}</em>}</span></Field>
}
function ColorField({ label, value, onChange }: { label: string; value: string | undefined; onChange: (value: string | undefined) => void }) {
  return <Field label={label}><span className="pd-color"><input type="color" value={value || '#ffffff'} onChange={event => onChange(event.target.value)}/><button type="button" onClick={() => onChange(undefined)} disabled={!value} aria-label={`Clear ${label.toLowerCase()}`}>{value ? value : 'Default'} ×</button></span></Field>
}
function Group({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return <details className="pd-group" open={open}><summary>{title}</summary><div className="pd-grid">{children}</div></details>
}

/* --------------------------------------------------------------- inspector */
const TEXT_TYPES: CanvasLayerType[] = ['text', 'heading', 'button', 'emoji', 'html']

function Inspector({ layer, height, onChange, onCommand }: { layer: CanvasLayer; height: number; onChange: (patch: Partial<CanvasLayer>) => void; onCommand: (command: 'delete' | 'duplicate' | 'forward' | 'back') => void }) {
  const catalog = CANVAS_CATALOG[layer.type]
  const set = <K extends keyof CanvasLayer>(key: K) => (value: CanvasLayer[K] | undefined) => onChange({ [key]: value } as Partial<CanvasLayer>)
  return <div className="pd-inspector">
    <header><div><strong>{catalog.label}</strong><small>{catalog.hint}</small></div></header>
    <div className="pd-actions">
      <button type="button" onClick={() => onCommand('duplicate')}>Duplicate</button>
      <button type="button" onClick={() => onChange({ hidden: !layer.hidden })}>{layer.hidden ? 'Show' : 'Hide'}</button>
      <button type="button" onClick={() => onCommand('forward')}>Forward</button>
      <button type="button" onClick={() => onCommand('back')}>Back</button>
      <button type="button" className="is-danger" onClick={() => onCommand('delete')}>Delete</button>
    </div>
    {TEXT_TYPES.includes(layer.type) && <Group title={layer.type === 'html' ? 'HTML' : 'Content'}>
      <Field label={layer.type === 'html' ? 'Markup (sandboxed: no scripts or forms)' : 'Text'} wide><textarea className={layer.type === 'html' ? 'pd-code' : ''} rows={layer.type === 'html' ? 7 : 3} maxLength={layer.type === 'html' ? 30000 : 3000} value={layer.text ?? ''} onChange={event => onChange({ text: event.target.value })}/></Field>
      {layer.type === 'button' && <Field label="Link address" wide><input type="url" placeholder="https://" maxLength={1000} value={layer.url ?? ''} onChange={event => onChange({ url: event.target.value })}/></Field>}
    </Group>}
    {layer.type === 'image' && <Group title="Image">
      <Field label="Image address" wide><input type="url" placeholder="https://" maxLength={1000} value={layer.url ?? ''} onChange={event => onChange({ url: event.target.value })}/></Field>
      <Field label="Description for screen readers" wide><input maxLength={250} value={layer.alt ?? ''} onChange={event => onChange({ alt: event.target.value })}/></Field>
    </Group>}
    <Group title="Position & size">
      <NumberField label="X" value={layer.x} onChange={value => onChange({ x: clampX(value ?? 50) })} min={-20} max={120} step={0.5} suffix="%"/>
      <NumberField label="Y" value={layer.y} onChange={value => onChange({ y: clampY(value ?? 0, height) })} min={-20} max={height + 20} step={0.5}/>
      <NumberField label="Width" value={layer.w} onChange={value => onChange({ w: clampWidth(value ?? 20) })} min={2} max={200} step={0.5}/>
      <NumberField label="Height" value={layer.h} onChange={value => onChange({ h: value === undefined ? undefined : clampWidth(value) })} min={2} max={200} step={0.5} suffix={layer.h ? '' : 'auto'}/>
      <Field label={`Rotation ${layer.rotation ?? 0}°`} wide><input type="range" min={-180} max={180} value={layer.rotation ?? 0} onChange={event => onChange({ rotation: clampRotation(Number(event.target.value)) })}/></Field>
      <Field label={`Opacity ${Math.round((layer.opacity ?? 1) * 100)}%`} wide><input type="range" min={0} max={100} value={Math.round((layer.opacity ?? 1) * 100)} onChange={event => onChange({ opacity: Number(event.target.value) / 100 })}/></Field>
    </Group>
    <Group title="Look">
      <Field label="Font"><select value={layer.font ?? ''} onChange={event => onChange({ font: (event.target.value || undefined) as CanvasFont | undefined })}><option value="">Default</option>{Object.entries(CANVAS_FONTS).map(([key, font]) => <option key={key} value={key}>{font.label}</option>)}</select></Field>
      <NumberField label="Text size" value={layer.size} onChange={set('size')} min={0.5} max={40} step={0.1}/>
      <Field label="Align"><select value={layer.align ?? ''} onChange={event => onChange({ align: (event.target.value || undefined) as CanvasLayer['align'] })}><option value="">Default</option><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></Field>
      <NumberField label="Corner radius" value={layer.radius} onChange={set('radius')} min={0} max={100} step={0.5}/>
      <ColorField label="Text colour" value={layer.color} onChange={set('color')}/>
      <ColorField label="Background" value={layer.bg} onChange={set('bg')}/>
      <NumberField label="Border" value={layer.border_width} onChange={set('border_width')} min={0} max={5} step={1} suffix="px"/>
      <ColorField label="Border colour" value={layer.border_color} onChange={set('border_color')}/>
      <label className="pd-check is-wide"><input type="checkbox" checked={!!layer.shadow} onChange={event => onChange({ shadow: event.target.checked })}/> Drop shadow</label>
    </Group>
    <Group title="Animation">
      <Field label="Effect" wide><select value={layer.animation ?? 'none'} onChange={event => { const next = event.target.value as CanvasAnimation; onChange({ animation: next === 'none' ? undefined : next, duration: undefined }) }}>{Object.entries(CANVAS_ANIMATIONS).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select></Field>
      {layer.animation && layer.animation !== 'none' && <>
        <NumberField label="Seconds" value={layer.duration ?? CANVAS_ANIMATIONS[layer.animation].duration} onChange={value => onChange({ duration: value })} min={0.2} max={30} step={0.1} suffix="s"/>
        <NumberField label="Delay" value={layer.delay ?? 0} onChange={value => onChange({ delay: value })} min={0} max={30} step={0.1} suffix="s"/>
      </>}
    </Group>
    <Group title="Custom CSS" open={!!layer.css}>
      <Field label="Rules for this element only" wide><textarea className="pd-code" rows={8} maxLength={30000} spellCheck={false} placeholder={'& { filter: drop-shadow(0 0 8px gold); }\n& a:hover { color: hotpink; }\n\n@keyframes my-move {\n  to { transform: translateX(20px); }\n}\n& { animation: my-move 2s infinite alternate; }'} value={layer.css ?? ''} onChange={event => onChange({ css: event.target.value })}/></Field>
      <p className="pd-help is-wide"><code>&amp;</code> is this element. You can use <code>@keyframes</code>, <code>@media</code> and <code>@supports</code>; scripts and outside stylesheets are not allowed.</p>
    </Group>
  </div>
}

/* ------------------------------------------------------------ canvas editor */
function CanvasSettings({ canvas, css, onCanvas, onCss, onStarter, onClear }: { canvas: ProfileCanvas; css: string; onCanvas: (patch: Partial<ProfileCanvas>) => void; onCss: (css: string) => void; onStarter: () => void; onClear: () => void }) {
  return <div className="pd-inspector">
    <header><div><strong>Canvas</strong><small>Select an element to edit it, or change the whole page here.</small></div></header>
    <Group title="Page">
      <NumberField label="Page length" value={canvas.height ?? CANVAS_DEFAULT_HEIGHT} onChange={value => onCanvas({ height: value ?? CANVAS_DEFAULT_HEIGHT })} min={20} max={800} step={5}/>
      <ColorField label="Background" value={canvas.background} onChange={value => onCanvas({ background: value })}/>
      <Field label="Background image address" wide><input type="url" placeholder="https://" maxLength={500} value={canvas.background_image ?? ''} onChange={event => onCanvas({ background_image: event.target.value || undefined })}/></Field>
      {canvas.background_image && <Field label="Image fit" wide><select value={canvas.background_fit ?? 'cover'} onChange={event => onCanvas({ background_fit: event.target.value as ProfileCanvas['background_fit'] })}><option value="cover">Cover</option><option value="tile">Tile</option><option value="fixed">Cover, fixed</option></select></Field>}
      <div className="pd-actions is-wide"><button type="button" onClick={onStarter}>Start from the standard layout</button><button type="button" className="is-danger" onClick={onClear} disabled={!(canvas.layers?.length)}>Clear canvas</button></div>
    </Group>
    <Group title="Page CSS" open>
      <Field label="CSS for the whole page" wide><textarea className="pd-code" rows={12} maxLength={30000} spellCheck={false} placeholder={'body { background: linear-gradient(#1b1030, #0b0b12); }\n.pcv-l-avatar-1 { animation: spin 6s linear infinite; }\n@keyframes spin { to { transform: rotate(360deg); } }'} value={css} onChange={event => onCss(event.target.value)}/></Field>
      <p className="pd-help is-wide"><code>body</code> is the page. Every element has the class <code>.pcv-l-ID</code> (the ID is shown in the layer list) and its type, like <code>.pcv-t-heading</code>.</p>
    </Group>
  </div>
}

function CanvasEditor({ draft, setDraft, profile }: { draft: Draft; setDraft: (update: (current: Draft) => Draft) => void; profile: ReturnType<typeof profileFromSite> }) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const layers = useMemo(() => draft.canvas.layers ?? [], [draft.canvas.layers])
  const height = draft.canvas.height ?? CANVAS_DEFAULT_HEIGHT
  const selected = layers.find(layer => layer.id === selectedId) ?? null
  const setLayers = useCallback((update: (layers: CanvasLayer[]) => CanvasLayer[]) => setDraft(current => ({ ...current, canvas: { ...current.canvas, layers: update(current.canvas.layers ?? []) } })), [setDraft])
  const patch = useCallback((id: string, change: Partial<CanvasLayer>) => setLayers(items => items.map(layer => {
    if (layer.id !== id) return layer
    const next = { ...layer, ...change } as Record<string, unknown>
    for (const key of Object.keys(next)) if (next[key] === undefined || next[key] === '') delete next[key]
    return next as CanvasLayer
  })), [setLayers])
  const add = (type: CanvasLayerType) => {
    if (layers.length >= MAX_LAYERS) return
    const layer = newLayer(type, layers.map(item => item.id), height)
    setLayers(items => [...items, layer]); setSelectedId(layer.id)
  }
  const command = (id: string, kind: 'delete' | 'duplicate' | 'forward' | 'back') => {
    if (kind === 'delete') { setLayers(items => items.filter(layer => layer.id !== id)); setSelectedId(null); return }
    if (kind === 'duplicate') {
      const source = layers.find(layer => layer.id === id)
      if (!source || layers.length >= MAX_LAYERS) return
      const copyId = newLayer(source.type, layers.map(item => item.id)).id
      setLayers(items => [...items, { ...source, id: copyId, x: clampX(source.x + 3), y: clampY(source.y + 3, height) }]); setSelectedId(copyId); return
    }
    setLayers(items => {
      const index = items.findIndex(layer => layer.id === id)
      const target = kind === 'forward' ? index + 1 : index - 1
      if (index < 0 || target < 0 || target >= items.length) return items
      const next = [...items]; [next[index], next[target]] = [next[target], next[index]]; return next
    })
  }
  const profileKinds = (Object.keys(CANVAS_CATALOG) as CanvasLayerType[]).filter(type => CANVAS_CATALOG[type].group === 'profile')
  const freeKinds = (Object.keys(CANVAS_CATALOG) as CanvasLayerType[]).filter(type => CANVAS_CATALOG[type].group === 'free')
  const full = layers.length >= MAX_LAYERS
  return <div className="pd-body">
    <aside className="pd-panel pd-left" aria-label="Elements">
      <section><h2>Add a profile part</h2><div className="pd-tools">{profileKinds.map(type => <button key={type} type="button" title={CANVAS_CATALOG[type].hint} disabled={full} onClick={() => add(type)}><Plus size={12}/> {CANVAS_CATALOG[type].label}</button>)}</div></section>
      <section><h2>Add your own</h2><div className="pd-tools">{freeKinds.map(type => <button key={type} type="button" title={CANVAS_CATALOG[type].hint} disabled={full} onClick={() => add(type)}><Plus size={12}/> {CANVAS_CATALOG[type].label}</button>)}</div></section>
      <section><h2>Layers <small>{layers.length} of {MAX_LAYERS}</small></h2>
        {layers.length === 0 && <p className="pd-help">Nothing here yet. Add an element, or start from the standard layout.</p>}
        <ol className="pd-layers">{[...layers].reverse().map(layer => <li key={layer.id}><button type="button" className={layer.id === selectedId ? 'is-on' : ''} aria-pressed={layer.id === selectedId} onClick={() => setSelectedId(layer.id)}><span>{canvasLayerName(layer)}</span><code>{layer.id}</code></button><button type="button" className="pd-eye" aria-label={layer.hidden ? `Show ${layer.id}` : `Hide ${layer.id}`} aria-pressed={!!layer.hidden} onClick={() => patch(layer.id, { hidden: !layer.hidden })}>{layer.hidden ? '◌' : '●'}</button></li>)}</ol>
      </section>
    </aside>
    <section className="pd-stage" aria-label="Preview">
      <ProfileCanvasView canvas={draft.canvas} profile={profile} css={draft.css} editable selectedId={selectedId} onSelect={setSelectedId}
        onMove={(id, x, y) => patch(id, { x, y })} onTransform={(id, change) => patch(id, change)} onCommand={command}/>
      <p className="pd-help pd-stage-help">Drag to move. Use the corner dot to resize and the top dot to rotate (hold Shift to snap). Arrow keys nudge, <kbd>[</kbd> <kbd>]</kbd> change layer order, <kbd>Ctrl/⌘ D</kbd> duplicates, <kbd>Delete</kbd> removes.</p>
    </section>
    <aside className="pd-panel pd-right" aria-label="Settings">
      {selected
        ? <Inspector key={selected.id} layer={selected} height={height} onChange={change => patch(selected.id, change)} onCommand={kind => command(selected.id, kind)}/>
        : <CanvasSettings canvas={draft.canvas} css={draft.css} onCanvas={change => setDraft(current => ({ ...current, canvas: { ...current.canvas, ...change } }))} onCss={css => setDraft(current => ({ ...current, css }))}
          onStarter={async () => { if (layers.length === 0 || await confirmDialog({ title: 'Use the standard layout?', message: 'Everything on the canvas will be replaced.', confirmLabel: 'Replace', danger: true })) { setDraft(current => ({ ...current, canvas: { ...current.canvas, ...starterCanvas() } })); setSelectedId(null) } }}
          onClear={async () => { if (await confirmDialog({ title: 'Clear the canvas?', message: 'Every element will be removed.', confirmLabel: 'Clear canvas', danger: true })) { setLayers(() => []); setSelectedId(null) } }}/>}
    </aside>
  </div>
}

/* --------------------------------------------------------------- code editor */
function CodeEditor({ draft, setDraft, profile }: { draft: Draft; setDraft: (update: (current: Draft) => Draft) => void; profile: ReturnType<typeof profileFromSite> }) {
  const [tab, setTab] = useState<'html' | 'css'>('html')
  const html = useDebounced(draft.html, 350)
  const css = useDebounced(draft.css, 350)
  const empty = !draft.html.trim()
  return <div className="pd-body pd-code-body">
    <aside className="pd-panel pd-left pd-code-panel" aria-label="Code">
      <div className="pd-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === 'html'} onClick={() => setTab('html')}>HTML</button><button type="button" role="tab" aria-selected={tab === 'css'} onClick={() => setTab('css')}>CSS</button></div>
      {empty && <div className="pd-starter"><p>Start from a blank page, or from a small working example you can change.</p><button type="button" onClick={() => setDraft(current => ({ ...current, html: STARTER_HTML, css: current.css.trim() ? current.css : STARTER_CSS }))}>Use the example</button></div>}
      {tab === 'html'
        ? <textarea className="pd-code pd-editor" aria-label="Profile HTML" spellCheck={false} maxLength={30000} value={draft.html} placeholder="<h1>{{display_name}}</h1>" onChange={event => { const value = event.target.value; setDraft(current => ({ ...current, html: value })) }}/>
        : <textarea className="pd-code pd-editor" aria-label="Profile CSS" spellCheck={false} maxLength={30000} value={draft.css} placeholder="body { background: #111; color: white; }" onChange={event => { const value = event.target.value; setDraft(current => ({ ...current, css: value })) }}/>}
      <details className="pd-reference"><summary>What can I write?</summary>
        <p>You write the whole page. It runs in a sandbox: no scripts, forms or access to the rest of Elsewhere. <code>body</code> is the page, and <code>@keyframes</code> animations work.</p>
        <h3>Your details</h3>
        <ul>{TEMPLATE_FIELDS.map(field => <li key={field.name}><code>{`{{${field.name}}}`}</code> {field.note}</li>)}</ul>
        <h3>Lists</h3>
        <p>Repeat a block for each item: <code>{'{{#articles}} … {{title}} … {{/articles}}'}</code>. Show something only when a list is empty with <code>{'{{^articles}} … {{/articles}}'}</code>.</p>
        <ul>{TEMPLATE_LISTS.map(list => <li key={list.name}><code>{list.name}</code>: {list.fields}</li>)}</ul>
        <p>Values are always escaped, so a name or bio can never break your markup.</p>
      </details>
    </aside>
    <section className="pd-stage pd-code-stage" aria-label="Preview"><div className="pd-preview-frame"><ProfileCodeView html={html} css={css} profile={profile} minHeight={420}/></div></section>
  </div>
}

/* -------------------------------------------------------------------- page */
export function ProfileDesignerPage({ handle }: { handle: string }) {
  const navigate = useNavigate()
  const [site, setSite] = useState<SiteData | null>(null)
  const [counts, setCounts] = useState({ followers: 0, following: 0 })
  const [draft, setDraftState] = useState<Draft | null>(null)
  const [saved, setSaved] = useState('')
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const draftRef = useRef<Draft | null>(null)

  const load = useCallback(() => {
    setLoadError('')
    apiRequest<SiteData>('/studio/site/').then(data => {
      const initial: Draft = { mode: data.mode ?? 'standard', canvas: data.canvas ?? {}, html: data.custom_html ?? '', css: data.custom_css ?? '', visibility: data.visibility }
      setSite(data); setDraftState(initial); draftRef.current = initial; setSaved(snapshot(initial))
    }).catch(() => setLoadError('Your profile design could not be loaded.'))
    apiRequest<{ follower_count: number; following_count: number }>(`/profiles/${encodeURIComponent(handle)}/`).then(data => setCounts({ followers: data.follower_count, following: data.following_count })).catch(() => undefined)
  }, [handle])
  useEffect(() => { load() }, [load])

  const setDraft = useCallback((update: (current: Draft) => Draft) => setDraftState(current => { if (!current) return current; const next = update(current); draftRef.current = next; return next }), [])
  const dirty = draft !== null && snapshot(draft) !== saved
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const preview = useMemo(() => site ? profileFromSite(site, {
    followers: counts.followers, following: counts.following,
    stats: <ul className="pf-counts" aria-label="Followers"><li><strong>{counts.followers}</strong> {counts.followers === 1 ? 'follower' : 'followers'}</li><li><strong>{counts.following}</strong> following</li></ul>,
    actions: <div className="pf-actions"><div className="pf-buttons"><span className="pf-btn pf-btn-primary">Follow</span></div></div>,
  }) : null, [site, counts])

  const save = async () => {
    const current = draftRef.current
    if (!current || saving) return
    setSaving(true); setError('')
    try {
      const result = await apiRequest<SiteData>('/studio/site/', { method: 'PATCH', body: JSON.stringify({ mode: current.mode, canvas: current.canvas, custom_html: current.html, custom_css: current.css, visibility: current.visibility }) })
      const next: Draft = { mode: result.mode, canvas: result.canvas ?? {}, html: result.custom_html, css: result.custom_css, visibility: result.visibility }
      setSite(result); setSaved(snapshot(next))
      // Keep what the owner is typing if they kept typing while the request was in flight.
      if (snapshot(draftRef.current ?? next) === snapshot(current)) { setDraftState(next); draftRef.current = next }
    } catch (caught) { setError(errorText(caught, 'Your design could not be saved. Check your CSS and addresses, then try again.')) }
    finally { setSaving(false) }
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (loadError) return <div className="pd-root"><p className="pd-notice is-error" role="alert">{loadError} <button type="button" onClick={load}>Retry</button></p></div>
  if (!draft || !preview) return <div className="pd-root"><p className="pd-notice" role="status">Loading your design…</p></div>
  const modes: { key: ProfileMode; label: string; hint: string }[] = [
    { key: 'standard', label: 'Page builder', hint: 'Blocks in a flowing page' },
    { key: 'canvas', label: 'Canvas', hint: 'Place, rotate and animate anything' },
    { key: 'code', label: 'Code', hint: 'Write your own HTML and CSS' },
  ]
  return <div className="pd-root">
    <header className="pd-bar">
      <div className="pd-bar-group">
        <Link className="pd-back" to="/studio" onClick={event => { if (!dirty) return; event.preventDefault(); void confirmDialog({ title: 'Leave without saving?', message: 'Your changes will be lost.', confirmLabel: 'Leave', danger: true }).then(leave => { if (leave) navigate('/studio') }) }}><ArrowLeft size={14}/> Studio</Link>
        <h1>Profile designer</h1>
        <span className={`pd-status${dirty ? ' is-dirty' : ''}`} role="status">{saving ? 'Saving…' : dirty ? 'Unsaved changes' : 'All changes saved'}</span>
      </div>
      <div className="pd-modes" role="radiogroup" aria-label="How your profile is built">{modes.map(mode => <button key={mode.key} type="button" role="radio" aria-checked={draft.mode === mode.key} title={mode.hint} onClick={() => setDraft(current => ({ ...current, mode: mode.key }))}>{mode.label}</button>)}</div>
      <div className="pd-bar-group pd-bar-end">
        <button type="button" className="pd-switch" role="switch" aria-checked={draft.visibility === 'public'} onClick={() => setDraft(current => ({ ...current, visibility: current.visibility === 'public' ? 'private' : 'public' }))}><span aria-hidden="true"/> {draft.visibility === 'public' ? 'Public' : 'Private'}</button>
        <Link className="pd-ghost" to={`/profiles/${encodeURIComponent(handle)}`} target="_blank">View profile <ArrowUpRight size={13}/></Link>
        <button type="button" className="pd-save" onClick={() => void save()} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </header>
    {error && <p className="pd-notice is-error" role="alert">{error}</p>}
    {draft.visibility !== 'public' && draft.mode !== 'standard' && <p className="pd-notice" role="status">Your page is private, so visitors still see the automatic profile. Switch to <strong>Public</strong> to show this design.</p>}
    {draft.mode === 'canvas' && <CanvasEditor draft={draft} setDraft={setDraft} profile={preview}/>}
    {draft.mode === 'code' && <CodeEditor draft={draft} setDraft={setDraft} profile={preview}/>}
    {draft.mode === 'standard' && <div className="pd-standard"><h2>Your profile uses the Page builder</h2><p>Sections, blocks and design settings in a flowing page. Pick <strong>Canvas</strong> to place and animate every part freely, or <strong>Code</strong> to write your own HTML and CSS, then save.</p><Link className="pd-save" to="/studio/page">Open the Page builder</Link></div>}
  </div>
}
