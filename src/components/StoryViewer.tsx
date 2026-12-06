import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiRequest } from '../lib/api'
import { confirmDialog } from '../lib/confirm'
import { STORY_SECONDS, firstUnseenIndex, nameOf, timeAgo, type Author, type StoryGroup } from '../lib/moments'
import { Heart, X } from './icons'
import { MomentAvatar } from './MomentAvatar'
import { StoryCanvas } from './StoryCanvas'
import './storyviewer.css'

const OPEN_MS = 360
const CLOSE_MS = 260
const OPEN_EASING = 'cubic-bezier(.2,.8,.2,1)'
const CLOSE_EASING = 'cubic-bezier(.4,0,.2,1)'
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

type Props = {
  groups: StoryGroup[]
  start: number
  onClose: () => void
  onSeen: (id: number) => void
  onDeleted: (id: number) => void
  /** The box to grow out of and shrink back into, for the group on screen. Without one the Story just fades and lifts. */
  originFor?: (group: StoryGroup) => DOMRect | null
}

export function StoryViewer({ groups, start, onClose, onSeen, onDeleted, originFor }: Props) {
  const [position, setPosition] = useState(() => ({ group: start, index: groups[start].own ? 0 : firstUnseenIndex(groups[start]) }))
  const progressRef = useRef(0)
  const [progress, setProgress] = useState(0)
  const [held, setHeld] = useState(false)
  const [viewers, setViewers] = useState<Author[] | null>(null)
  const [error, setError] = useState('')
  const [likedMap, setLikedMap] = useState<Record<number, boolean>>({})
  const video = useRef<HTMLVideoElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const closingRef = useRef(false)
  const group = groups[position.group]
  const story = group?.stories[position.index]

  /** Transform that squeezes the stage down onto `origin`, or a small drop when there is nothing to grow from. */
  const collapsedTransform = useCallback((origin: DOMRect | null) => {
    const stage = stageRef.current
    const box = stage?.getBoundingClientRect()
    if (!origin || !box || box.width === 0) return 'translateY(28px) scale(.92)'
    const scale = Math.max(origin.width / box.width, 0.06)
    const dx = origin.left + origin.width / 2 - (box.left + box.width / 2)
    const dy = origin.top + origin.height / 2 - (box.top + box.height / 2)
    return `translate(${dx}px, ${dy}px) scale(${scale})`
  }, [])

  // Open: the Story grows out of the bubble that was tapped, while the backdrop fades in.
  useLayoutEffect(() => {
    const stage = stageRef.current
    const root = rootRef.current
    if (!stage || !root || prefersReducedMotion()) return
    const origin = originFor?.(groups[start]) ?? null
    stage.animate(
      [{ transform: collapsedTransform(origin), borderRadius: origin ? '999px' : '24px', opacity: origin ? 0.5 : 0 }, { transform: 'none', borderRadius: '0px', opacity: 1 }],
      { duration: OPEN_MS, easing: OPEN_EASING, fill: 'backwards' },
    )
    root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPEN_MS * 0.7, easing: 'ease-out', fill: 'backwards' })
    // Runs once, when the viewer mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Close: shrink back into the bubble of whichever person's Story is showing now.
  const currentGroupRef = useRef(group)
  useEffect(() => { currentGroupRef.current = group })
  const requestClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    const stage = stageRef.current
    const root = rootRef.current
    if (!stage || !root || prefersReducedMotion()) { onClose(); return }
    const origin = originFor?.(currentGroupRef.current) ?? null
    const finish = stage.animate(
      [{ transform: 'none', borderRadius: '0px', opacity: 1 }, { transform: collapsedTransform(origin), borderRadius: origin ? '999px' : '24px', opacity: origin ? 0.5 : 0 }],
      { duration: CLOSE_MS, easing: CLOSE_EASING, fill: 'forwards' },
    )
    root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS, easing: 'ease-in', fill: 'forwards' })
    finish.onfinish = () => onClose()
    finish.oncancel = () => onClose()
  }, [onClose, originFor, collapsedTransform])

  const go = useCallback((direction: 1 | -1) => {
    progressRef.current = 0
    setProgress(0); setViewers(null)
    if (direction === 1) {
      if (position.index < groups[position.group].stories.length - 1) setPosition({ group: position.group, index: position.index + 1 })
      else if (position.group < groups.length - 1) setPosition({ group: position.group + 1, index: groups[position.group + 1].own ? 0 : firstUnseenIndex(groups[position.group + 1]) })
      else requestClose()
      return
    }
    if (position.index > 0) setPosition({ group: position.group, index: position.index - 1 })
    else if (position.group > 0) setPosition({ group: position.group - 1, index: 0 })
  }, [groups, position, requestClose])
  const storyId = story?.id
  const alreadyViewed = story?.viewed
  const own = group?.own
  useEffect(() => {
    if (!storyId || own || alreadyViewed) return
    onSeen(storyId)
    apiRequest(`/moments/${storyId}/view/`, { method: 'POST' }).catch(() => undefined)
  }, [storyId, own, alreadyViewed, onSeen])
  // Images advance on a timer; videos report their own progress.
  const isVideo = Boolean(story?.media) && story?.media_type === 'video'
  const storyMs = (story?.story?.duration ?? STORY_SECONDS) * 1000
  const paused = held || viewers !== null
  useEffect(() => {
    if (!storyId || isVideo || paused) return
    let frame = 0
    let last = performance.now()
    let elapsed = 0
    const tick = (now: number) => {
      elapsed += now - last; last = now
      const value = Math.min(1, elapsed / storyMs)
      progressRef.current = value
      setProgress(value)
      if (value >= 1) go(1); else frame = requestAnimationFrame(tick)
    }
    elapsed = progressRef.current * storyMs
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [storyId, isVideo, paused, go, storyMs])
  useEffect(() => {
    const node = video.current
    if (!node) return
    if (paused) node.pause(); else void node.play().catch(() => undefined)
  }, [paused, storyId])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
      else if (event.key === 'ArrowRight') go(1)
      else if (event.key === 'ArrowLeft') go(-1)
      else if (event.key === ' ') { event.preventDefault(); setHeld(value => !value) }
    }
    window.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = previous }
  }, [go, requestClose])
  if (!story) return null
  const showViewers = async () => {
    if (viewers) { setViewers(null); return }
    try { setViewers((await apiRequest<{ results: Author[] }>(`/moments/${story.id}/viewers/`)).results) } catch { setError('Viewers could not be loaded.') }
  }
  const liked = likedMap[story.id] ?? story.liked
  const toggleLike = async () => {
    const next = !liked
    setLikedMap(current => ({ ...current, [story.id]: next }))
    try { await apiRequest(`/moments/${story.id}/like/`, { method: next ? 'POST' : 'DELETE' }) }
    catch { setLikedMap(current => ({ ...current, [story.id]: !next })); setError('Your like could not be saved.') }
  }
  const remove = async () => {
    if (!await confirmDialog({ title: 'Delete this Story?', message: 'This can’t be undone.', confirmLabel: 'Delete Story', danger: true })) return
    try { await apiRequest(`/moments/${story.id}/`, { method: 'DELETE' }); onDeleted(story.id); if (group.stories.length === 1) requestClose(); else go(1) }
    catch { setError('This Story could not be deleted.') }
  }
  return <div className="mm-story" ref={rootRef} role="dialog" aria-modal="true" aria-label={`Story by ${nameOf(group.author)}`}>
    <div className="mm-story-stage" ref={stageRef} onPointerDown={() => setHeld(true)} onPointerUp={() => setHeld(false)} onPointerLeave={() => setHeld(false)}>
      <StoryCanvas key={story.id} design={story.story ?? {}} label={`Story by ${nameOf(group.author)}`} onNavigate={requestClose}>
        {story.media && (isVideo
          ? <video ref={video} src={story.media} autoPlay playsInline muted={false} aria-label={story.alt_text || story.caption || 'Story video'}
              onTimeUpdate={event => { const node = event.currentTarget; if (node.duration) setProgress(node.currentTime / node.duration) }} onEnded={() => go(1)}/>
          : <img src={story.media} alt={story.alt_text || story.caption || 'Story'} draggable={false}/>)}
      </StoryCanvas>
      <div className="mm-story-shade" aria-hidden="true"/>
      <div className="mm-story-bars" aria-hidden="true">{group.stories.map((item, index) => <i key={item.id}><b style={{ width: `${index < position.index ? 100 : index === position.index ? progress * 100 : 0}%` }}/></i>)}</div>
      <header className="mm-story-head">
        <Link to={`/profiles/${group.author.handle}`} onClick={requestClose} onPointerDown={event => event.stopPropagation()}><MomentAvatar author={group.author} size={34}/><strong>{nameOf(group.author)}</strong></Link>
        <time dateTime={story.created_at}>{timeAgo(story.created_at)}</time>
        <button type="button" className="mm-icon mm-on-dark" aria-label="Close Story" onPointerDown={event => event.stopPropagation()} onClick={requestClose}><X size={20}/></button>
      </header>
      <button type="button" className="mm-story-zone mm-story-prev" aria-label="Previous" onClick={() => go(-1)}/>
      <button type="button" className="mm-story-zone mm-story-next" aria-label="Next" onClick={() => go(1)}/>
      <footer className="mm-story-foot" onPointerDown={event => event.stopPropagation()}>
        {story.caption && <p>{story.caption}</p>}
        {!group.own && <button type="button" className="mm-like" aria-pressed={liked} onClick={() => void toggleLike()}><Heart size={16}/>{liked ? 'Liked' : 'Like'}</button>}
        {group.own && <div className="mm-story-owner">
          <button type="button" onClick={() => void showViewers()}>{story.view_count ?? 0} {story.view_count === 1 ? 'view' : 'views'}</button>
          <button type="button" onClick={() => void remove()}>Delete</button>
        </div>}
        {error && <p className="mm-error" role="alert">{error}</p>}
      </footer>
      {viewers && <div className="mm-viewers" onPointerDown={event => event.stopPropagation()}>
        <h3>Seen by</h3>
        {viewers.length === 0 ? <p>No views yet.</p> : <ul>{viewers.map(person => <li key={person.id}><MomentAvatar author={person} size={28}/>{nameOf(person)}</li>)}</ul>}
        <button type="button" onClick={() => setViewers(null)}>Close</button>
      </div>}
    </div>
  </div>
}
