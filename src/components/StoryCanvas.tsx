import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../stories.css'
import { STORY_FILTERS, STORY_FONTS, backgroundCss, clampSize, normalizeRotation, readableOn, type StoryDesign, type StoryLayer } from '../lib/story'

function layerStyle(layer: StoryLayer): CSSProperties {
  const style: CSSProperties = { left: `${layer.x}%`, top: `${layer.y}%`, fontSize: `${layer.size}cqw`, transform: `translate(-50%, -50%) rotate(${layer.rotation}deg)` }
  if (layer.type === 'text') {
    const font = STORY_FONTS[layer.font ?? 'sans']
    const color = layer.color ?? '#ffffff'
    style.fontFamily = font.family; style.fontWeight = font.weight; style.textAlign = layer.align ?? 'center'
    if (layer.bg === 'solid') { style.background = color; style.color = readableOn(color) }
    else { style.color = color; if (layer.bg === 'soft') style.background = 'rgb(0 0 0 / 46%)' }
  }
  if (layer.type === 'link') { const color = layer.color ?? '#ffffff'; style.background = color; style.color = readableOn(color) }
  return style
}

function LayerContent({ layer }: { layer: StoryLayer }) {
  if (layer.type === 'text') return <>{layer.text || 'Your text'}</>
  if (layer.type === 'emoji') return <>{layer.char}</>
  if (layer.type === 'link') return <><span aria-hidden="true">↗</span> {layer.label || layer.url}</>
  return <>@{layer.handle}</>
}
const layerName = (layer: StoryLayer) => layer.type === 'text' ? `Text: ${layer.text}` : layer.type === 'emoji' ? `Emoji ${layer.char}` : layer.type === 'link' ? `Link: ${layer.label}` : `Mention @${layer.handle}`

type Props = {
  design: StoryDesign
  /** The photo or video. Rendered under the layers with the chosen filter. */
  children?: ReactNode
  editable?: boolean
  selectedId?: string | null
  onSelect?: (id: string | null) => void
  onMove?: (id: string, x: number, y: number) => void
  /** Resize / rotate from the on-canvas handles or the keyboard. */
  onTransform?: (id: string, change: { size?: number; rotation?: number }) => void
  /** Delete / duplicate from the keyboard. */
  onCommand?: (id: string, command: 'delete' | 'duplicate') => void
  /** Called when a viewer taps a link or mention (to pause, close, etc.). */
  onNavigate?: () => void
  label?: string
}

export function StoryCanvas({ design, children, editable = false, selectedId = null, onSelect, onMove, onTransform, onCommand, onNavigate, label = 'Story' }: Props) {
  const root = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ id: string; startX: number; startY: number; x: number; y: number } | null>(null)
  const layers = design.layers ?? []

  const begin = (event: ReactPointerEvent<HTMLElement>, layer: StoryLayer) => {
    event.stopPropagation()
    onSelect?.(layer.id)
    drag.current = { id: layer.id, startX: event.clientX, startY: event.clientY, x: layer.x, y: layer.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current
    const rect = root.current?.getBoundingClientRect()
    if (!current || !rect) return
    const x = Math.min(100, Math.max(0, current.x + ((event.clientX - current.startX) / rect.width) * 100))
    const y = Math.min(100, Math.max(0, current.y + ((event.clientY - current.startY) / rect.height) * 100))
    onMove?.(current.id, Math.round(x * 10) / 10, Math.round(y * 10) / 10)
  }
  const end = () => { drag.current = null }
  const handle = useRef<{ kind: 'resize' | 'rotate'; layer: StoryLayer; startDistance: number } | null>(null)
  const centre = (layer: StoryLayer) => { const rect = root.current?.getBoundingClientRect(); return rect ? { x: rect.left + (layer.x / 100) * rect.width, y: rect.top + (layer.y / 100) * rect.height } : null }
  const beginHandle = (event: ReactPointerEvent<HTMLElement>, layer: StoryLayer, kind: 'resize' | 'rotate') => {
    event.stopPropagation(); event.preventDefault()
    const c = centre(layer)
    if (!c) return
    handle.current = { kind, layer, startDistance: Math.max(8, Math.hypot(event.clientX - c.x, event.clientY - c.y)) }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const moveHandle = (event: ReactPointerEvent<HTMLElement>) => {
    const current = handle.current
    const c = current && centre(current.layer)
    if (!current || !c) return
    if (current.kind === 'resize') {
      const distance = Math.hypot(event.clientX - c.x, event.clientY - c.y)
      onTransform?.(current.layer.id, { size: clampSize(current.layer.type, current.layer.size * (distance / current.startDistance)) })
    } else {
      // The rotate handle sits straight above the layer, so "up" is 0°.
      let angle = (Math.atan2(event.clientY - c.y, event.clientX - c.x) * 180) / Math.PI + 90
      if (event.shiftKey) angle = Math.round(angle / 15) * 15
      angle = normalizeRotation(angle)
      if (Math.abs(angle) < 4) angle = 0
      onTransform?.(current.layer.id, { rotation: angle })
    }
  }
  const endHandle = () => { handle.current = null }
  const nudge = (event: KeyboardEvent<HTMLElement>, layer: StoryLayer) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); onCommand?.(layer.id, 'delete'); return }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); onCommand?.(layer.id, 'duplicate'); return }
    if (event.key === '[' || event.key === ']') { event.preventDefault(); onTransform?.(layer.id, { rotation: normalizeRotation(layer.rotation + (event.key === ']' ? 1 : -1) * (event.shiftKey ? 15 : 5)) }); return }
    if (event.key === '+' || event.key === '=' || event.key === '-') { event.preventDefault(); onTransform?.(layer.id, { size: clampSize(layer.type, layer.size + (event.key === '-' ? -1 : 1) * (event.shiftKey ? 2 : 0.5)) }); return }
    const step = event.shiftKey ? 5 : 1
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const change = delta[event.key]
    if (!change) return
    event.preventDefault()
    onMove?.(layer.id, Math.min(100, Math.max(0, layer.x + change[0])), Math.min(100, Math.max(0, layer.y + change[1])))
  }

  return <div ref={root} className={`sc${editable ? ' is-editable' : ''}`} role="group" aria-label={label} style={{ background: backgroundCss(design.background) }}
    onPointerDown={editable ? () => onSelect?.(null) : undefined}>
    {children && <div className="sc-media" style={{ filter: STORY_FILTERS[design.filter ?? 'none'].css }}>{children}</div>}
    <div className="sc-layers">{layers.map(layer => {
      const className = `sc-layer sc-${layer.type}${layer.type === 'text' && layer.bg && layer.bg !== 'none' ? ' has-bg' : ''}${selectedId === layer.id ? ' is-selected' : ''}`
      if (editable) {
        return <div key={layer.id} className={className} style={layerStyle(layer)} role="button" tabIndex={0} aria-label={layerName(layer)} aria-pressed={selectedId === layer.id}
          dir="auto" onPointerDown={event => begin(event, layer)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onKeyDown={event => nudge(event, layer)}>
          <LayerContent layer={layer}/>
          {selectedId === layer.id && <>
            <span className="sc-rotate-line" aria-hidden="true"/>
            <span className="sc-handle sc-handle-rotate" role="slider" aria-label="Rotate" aria-valuemin={-180} aria-valuemax={180} aria-valuenow={layer.rotation} title="Drag to rotate (Shift snaps to 15°)" onPointerDown={event => beginHandle(event, layer, 'rotate')} onPointerMove={moveHandle} onPointerUp={endHandle} onPointerCancel={endHandle}>↻</span>
            <span className="sc-handle sc-handle-resize" role="slider" aria-label="Resize" aria-valuenow={layer.size} title="Drag to resize" onPointerDown={event => beginHandle(event, layer, 'resize')} onPointerMove={moveHandle} onPointerUp={endHandle} onPointerCancel={endHandle}/>
          </>}
        </div>
      }
      const stop = (event: ReactPointerEvent<HTMLElement>) => event.stopPropagation()
      if (layer.type === 'link' && layer.url) return <a key={layer.id} className={className} style={layerStyle(layer)} href={layer.url} target="_blank" rel="noopener noreferrer nofollow" onPointerDown={stop} onClick={onNavigate}><LayerContent layer={layer}/></a>
      if (layer.type === 'mention' && layer.handle) return <Link key={layer.id} className={className} style={layerStyle(layer)} to={`/profiles/${layer.handle}`} onPointerDown={stop} onClick={onNavigate}><LayerContent layer={layer}/></Link>
      return <div key={layer.id} className={className} style={layerStyle(layer)} dir="auto"><LayerContent layer={layer}/></div>
    })}</div>
  </div>
}
