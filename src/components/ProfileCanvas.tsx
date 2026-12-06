import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../profilecanvas.css'
import { scopeCss } from '../lib/customCss'
import { CANVAS_CATALOG, CANVAS_DEFAULT_HEIGHT, CANVAS_FONTS, canvasStyleSheet, clampRotation, clampWidth, clampX, clampY, layerAnimation, type CanvasLayer, type ProfileCanvas } from '../lib/profileCanvas'
import { SandboxedHtml } from './SandboxedHtml'

/** Everything a canvas element can show. Built from the public profile in `ProfileView` and the designer. */
export type CanvasProfile = {
  handle: string; display_name: string; bio: string; avatar: string | null; cover: string | null; website: string
  about: string
  links: { label: string; url: string }[]
  articles: { title: string; excerpt: string; path?: string | null; published_at: string | null }[]
  posts: { id: number; body: string; created_at: string }[]
  moments: { id: number; media: string; media_type: 'image' | 'video'; caption: string; alt_text: string }[]
  /** Follower / following counts, and the follow / edit / menu buttons. Supplied by the profile page. */
  stats?: ReactNode
  actions?: ReactNode
}

export type CodeProfile = CanvasProfile & { title?: string; subtitle?: string; followers: number; following: number }
/** The parts of a Studio site (as the API returns it) that a canvas or template can show. */
export type SiteLike = {
  title?: string; subtitle?: string; about: string; links: { label: string; url: string }[]
  articles: { title: string; excerpt: string; path?: string | null; cover?: string | null; published_at: string | null }[]
  posts: CanvasProfile['posts']; moments: CanvasProfile['moments']
  owner: { handle: string; display_name: string; bio: string; avatar: string | null; cover: string | null; website: string }
}
export function profileFromSite(site: SiteLike, extra: { followers: number; following: number; stats?: ReactNode; actions?: ReactNode }): CodeProfile {
  return {
    handle: site.owner.handle, display_name: site.owner.display_name, bio: site.owner.bio, avatar: site.owner.avatar, cover: site.owner.cover, website: site.owner.website,
    about: site.about, title: site.title, subtitle: site.subtitle, links: site.links, articles: site.articles, posts: site.posts, moments: site.moments,
    followers: extra.followers, following: extra.following, stats: extra.stats, actions: extra.actions,
  }
}

type Command = 'delete' | 'duplicate' | 'forward' | 'back'
type Props = {
  canvas: ProfileCanvas
  profile: CanvasProfile
  /** The page's own CSS (Page CSS in the designer). `body` / `&` mean the page. */
  css?: string
  editable?: boolean
  selectedId?: string | null
  onSelect?: (id: string | null) => void
  onMove?: (id: string, x: number, y: number) => void
  onTransform?: (id: string, change: { w?: number; h?: number; rotation?: number }) => void
  onCommand?: (id: string, command: Command) => void
}

const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }
const shortDate = (value: string | null) => value ? new Date(value).toLocaleDateString() : ''
export const canvasLayerName = (layer: CanvasLayer) => {
  const base = CANVAS_CATALOG[layer.type]?.label ?? layer.type
  return ['text', 'heading', 'button', 'emoji'].includes(layer.type) && layer.text ? `${base}: ${layer.text.slice(0, 24)}` : base
}

function boxStyle(layer: CanvasLayer): CSSProperties {
  return {
    left: `${layer.x}%`, top: `${layer.y}cqw`, width: `${layer.w}cqw`, height: layer.h ? `${layer.h}cqw` : undefined,
    transform: `translate(-50%, -50%) rotate(${layer.rotation ?? 0}deg)`, opacity: layer.opacity ?? 1,
  }
}
function faceStyle(layer: CanvasLayer): CSSProperties {
  const style: CSSProperties & Record<string, string | undefined> = { animation: layerAnimation(layer), '--pcv-w': `${layer.w}cqw` }
  if (layer.size) style.fontSize = `${layer.size}cqw`
  if (layer.font) { const font = CANVAS_FONTS[layer.font]; style.fontFamily = font.family; style.fontWeight = font.weight }
  if (layer.align) style.textAlign = layer.align
  if (layer.color) style.color = layer.color
  if (layer.bg) style.background = layer.bg
  if (layer.radius !== undefined) style.borderRadius = `${layer.radius}cqw`
  if (layer.border_width) style.border = `${layer.border_width}px solid ${layer.border_color || 'currentColor'}`
  if (layer.shadow) style.boxShadow = '0 .6cqw 2.2cqw rgb(0 0 0 / 38%)'
  return style
}

function LayerBody({ layer, profile, editable }: { layer: CanvasLayer; profile: CanvasProfile; editable: boolean }) {
  const name = profile.display_name || `@${profile.handle}`
  switch (layer.type) {
    case 'avatar': return profile.avatar ? <img src={profile.avatar} alt={editable ? '' : name}/> : <span className="pcv-fallback" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
    case 'cover': return profile.cover ? <img src={profile.cover} alt=""/> : <span className="pcv-fallback pcv-cover-empty" aria-hidden="true"/>
    case 'name': return <h1>{name}</h1>
    case 'handle': return <>@{profile.handle}</>
    case 'bio': return <p>{profile.bio || (editable ? 'Your bio will appear here.' : '')}</p>
    case 'about': return <p>{profile.about || (editable ? 'The About text from your page settings appears here.' : '')}</p>
    case 'stats': return <>{profile.stats}</>
    case 'actions': return <>{profile.actions}</>
    case 'website': return profile.website ? <a href={profile.website} target="_blank" rel="noopener noreferrer nofollow">{hostOf(profile.website)}</a> : editable ? <span className="pcv-muted">Your website</span> : null
    case 'links': return profile.links.length ? <ul className="pcv-list">{profile.links.map((item, index) => <li key={`${item.url}-${index}`}><a href={item.url} target="_blank" rel="noopener noreferrer nofollow">{item.label}</a></li>)}</ul> : editable ? <span className="pcv-muted">Your links</span> : null
    case 'writing': return profile.articles.length ? <ul className="pcv-list">{profile.articles.map((item, index) => <li key={`${item.title}-${index}`}>{item.path ? <Link to={item.path}>{item.title}</Link> : <strong>{item.title}</strong>}{item.excerpt && <small>{item.excerpt}</small>}</li>)}</ul> : editable ? <span className="pcv-muted">Your latest articles</span> : null
    case 'posts': return profile.posts.length ? <ul className="pcv-list">{profile.posts.map(post => <li key={post.id}><Link to={`/posts/${post.id}`}>{post.body}</Link><small>{shortDate(post.created_at)}</small></li>)}</ul> : editable ? <span className="pcv-muted">Your latest posts</span> : null
    case 'moments': return profile.moments.length ? <div className="pcv-moments">{profile.moments.map(moment => moment.media_type === 'video' ? <video key={moment.id} src={moment.media} preload="metadata" muted aria-label={moment.alt_text || moment.caption || 'Shared video'}/> : <img key={moment.id} src={moment.media} alt={moment.alt_text || moment.caption || 'Shared photo'} loading="lazy"/>)}</div> : editable ? <span className="pcv-muted">Your latest Moments</span> : null
    case 'text': return <p>{layer.text}</p>
    case 'heading': return <h2>{layer.text}</h2>
    case 'emoji': return <>{layer.text}</>
    case 'image': return layer.url ? <img src={layer.url} alt={layer.alt || ''} loading="lazy"/> : <span className="pcv-fallback" aria-hidden="true">Add an image address</span>
    case 'button': return layer.url && !editable ? <a href={layer.url} target="_blank" rel="noopener noreferrer nofollow">{layer.text}</a> : <span>{layer.text}</span>
    case 'html': return <SandboxedHtml html={layer.text ?? ''} title="Custom HTML element"/>
    default: return null
  }
}

/** The free-form profile: elements placed by percentage and scaled with the page, like a Story. */
export function ProfileCanvasView({ canvas, profile, css = '', editable = false, selectedId = null, onSelect, onMove, onTransform, onCommand }: Props) {
  const root = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ mode: 'move' | 'resize' | 'rotate'; id: string; startX: number; startY: number; layer: CanvasLayer; center: { x: number; y: number } } | null>(null)
  const height = canvas.height ?? CANVAS_DEFAULT_HEIGHT
  const layers = canvas.layers ?? []

  const begin = (event: ReactPointerEvent<HTMLElement>, layer: CanvasLayer, mode: 'move' | 'resize' | 'rotate') => {
    if (!editable) return
    event.stopPropagation()
    onSelect?.(layer.id)
    const holder = (event.currentTarget.closest('[data-layer]') as HTMLElement | null) ?? event.currentTarget
    const box = holder.getBoundingClientRect()
    drag.current = { mode, id: layer.id, startX: event.clientX, startY: event.clientY, layer: { ...layer }, center: { x: box.left + box.width / 2, y: box.top + box.height / 2 } }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current
    const rect = root.current?.getBoundingClientRect()
    if (!current || !rect || !rect.width) return
    const dx = ((event.clientX - current.startX) / rect.width) * 100
    const dy = ((event.clientY - current.startY) / rect.width) * 100
    if (current.mode === 'move') onMove?.(current.id, clampX(current.layer.x + dx), clampY(current.layer.y + dy, height))
    else if (current.mode === 'rotate') {
      const angle = (Math.atan2(event.clientY - current.center.y, event.clientX - current.center.x) * 180) / Math.PI + 90
      onTransform?.(current.id, { rotation: clampRotation(event.shiftKey ? Math.round(angle / 15) * 15 : angle) })
    } else {
      // Resize in the element's own (rotated) axes, growing from its centre.
      const radians = ((current.layer.rotation ?? 0) * Math.PI) / 180
      const localX = dx * Math.cos(radians) + dy * Math.sin(radians)
      const localY = -dx * Math.sin(radians) + dy * Math.cos(radians)
      const change: { w?: number; h?: number } = { w: clampWidth(current.layer.w + localX * 2) }
      if (current.layer.h) change.h = clampWidth(current.layer.h + localY * 2)
      onTransform?.(current.id, change)
    }
  }
  const end = () => { drag.current = null }
  const key = (event: KeyboardEvent<HTMLElement>, layer: CanvasLayer) => {
    if (!editable || event.target !== event.currentTarget) return
    const step = event.shiftKey ? 2 : 0.5
    const nudge = (dx: number, dy: number) => { event.preventDefault(); onMove?.(layer.id, clampX(layer.x + dx), clampY(layer.y + dy, height)) }
    if (event.key === 'ArrowLeft') nudge(-step, 0)
    else if (event.key === 'ArrowRight') nudge(step, 0)
    else if (event.key === 'ArrowUp') nudge(0, -step)
    else if (event.key === 'ArrowDown') nudge(0, step)
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); onCommand?.(layer.id, 'delete') }
    else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); onCommand?.(layer.id, 'duplicate') }
    else if (event.key === ']') { event.preventDefault(); onCommand?.(layer.id, 'forward') }
    else if (event.key === '[') { event.preventDefault(); onCommand?.(layer.id, 'back') }
    else if (event.key === 'Escape') onSelect?.(null)
  }

  const sheet = `${css ? scopeCss(css, '.pcv-page') : ''}\n${canvasStyleSheet(canvas)}`.trim()
  const page: CSSProperties = { background: canvas.background }
  if (canvas.background_image) {
    page.backgroundImage = `url("${canvas.background_image}")`
    if (canvas.background_fit === 'tile') page.backgroundRepeat = 'repeat'
    else { page.backgroundSize = 'cover'; page.backgroundPosition = 'center'; page.backgroundRepeat = 'no-repeat'; if (canvas.background_fit === 'fixed') page.backgroundAttachment = 'fixed' }
  }
  return <div className={`pcv-page${editable ? ' pcv-editing' : ''}`} style={page}>
    {sheet && <style>{sheet}</style>}
    <div className="pcv-wrap">
      <div ref={root} className="pcv studio-frame" style={{ height: `${height}cqw` }} role={editable ? 'application' : undefined} aria-label={editable ? 'Profile canvas' : undefined} onPointerDown={event => { if (editable && event.target === event.currentTarget) onSelect?.(null) }}>
        {layers.map(layer => {
          if (layer.hidden && !editable) return null
          const selected = editable && selectedId === layer.id
          return <div key={layer.id} data-layer={layer.id} className={`pcv-pos${selected ? ' is-selected' : ''}${layer.hidden ? ' is-hidden' : ''}`} style={boxStyle(layer)}
            tabIndex={editable ? 0 : undefined} aria-label={editable ? canvasLayerName(layer) : undefined}
            onPointerDown={event => begin(event, layer, 'move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onKeyDown={event => key(event, layer)} onFocus={() => { if (editable && selectedId !== layer.id) onSelect?.(layer.id) }}>
            <div className={`pcv-l pcv-l-${layer.id} pcv-t-${layer.type}`} style={faceStyle(layer)}><LayerBody layer={layer} profile={profile} editable={editable}/></div>
            {selected && <>
              <span className="pcv-handle pcv-rotate" role="slider" aria-label="Rotate" aria-valuemin={-180} aria-valuemax={180} aria-valuenow={layer.rotation ?? 0} onPointerDown={event => begin(event, layer, 'rotate')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}/>
              <span className="pcv-handle pcv-resize" role="slider" aria-label="Resize" aria-valuemin={2} aria-valuemax={200} aria-valuenow={Math.round(layer.w)} onPointerDown={event => begin(event, layer, 'resize')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}/>
            </>}
          </div>
        })}
      </div>
    </div>
  </div>
}
