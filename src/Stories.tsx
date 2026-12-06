import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiRequest, type CurrentUser } from './lib/api'
import { firstUnseenIndex, nameOf, storyOrigin, timeAgo, type StoryGroup } from './lib/moments'
import { MomentAvatar } from './components/MomentAvatar'
import { StoryCanvas } from './components/StoryCanvas'
import { StoryViewer } from './components/StoryViewer'
import { ArrowLeft, Image as ImageIcon, Plus } from './components/icons'
import './stories-page.css'

/** The Story a card previews: the first one you haven't seen, or the first one for your own. */
function coverOf(group: StoryGroup) {
  return group.stories[group.own ? 0 : firstUnseenIndex(group)] ?? group.stories[0]
}

function StoryCard({ group, onOpen }: { group: StoryGroup; onOpen: () => void }) {
  const cover = coverOf(group)
  const label = `${group.own ? 'Your Story' : `${nameOf(group.author)}'s Story`}, ${group.stories.length} ${group.stories.length === 1 ? 'item' : 'items'}${group.has_unseen ? ', new' : ''}`
  return <li className={`sp-card${group.has_unseen ? ' is-unseen' : ''}`} data-story-origin={group.author.id}>
    {/* The preview is decoration: it can hold sticker links, so keep it out of the tab order and out of the button. */}
    <div className="sp-thumb" aria-hidden="true" inert>
      <StoryCanvas design={cover.story ?? {}} label="">
        {cover.media && (cover.media_type === 'video'
          ? <video src={cover.media} muted playsInline preload="metadata"/>
          : <img src={cover.media} alt="" loading="lazy" draggable={false}/>)}
      </StoryCanvas>
    </div>
    <div className="sp-shade" aria-hidden="true"/>
    <div className="sp-meta" aria-hidden="true">
      <span className="sp-avatar"><MomentAvatar author={group.author} size={34}/></span>
      <strong>{group.own ? 'Your Story' : nameOf(group.author)}</strong>
      <small>{timeAgo(group.latest)}{group.stories.length > 1 ? ` · ${group.stories.length}` : ''}</small>
    </div>
    <button type="button" className="sp-open" aria-label={label} onClick={onOpen}/>
  </li>
}

export function StoriesPage({ authenticated, viewer }: { authenticated: boolean; viewer: CurrentUser | null }) {
  const [groups, setGroups] = useState<StoryGroup[]>([])
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [viewing, setViewing] = useState<number | null>(null)
  const requestKey = `${authenticated}:${viewer?.id ?? 0}:${attempt}`
  const loading = authenticated && loadedKey !== requestKey

  useEffect(() => {
    if (!authenticated) return
    let active = true
    apiRequest<{ results: StoryGroup[] }>('/moments/stories/')
      .then(data => { if (active) { setGroups(data.results); setError('') } })
      .catch(() => { if (active) setError('Stories could not be loaded.') })
      .finally(() => { if (active) setLoadedKey(requestKey) })
    return () => { active = false }
  }, [authenticated, requestKey])

  const markSeen = useCallback((id: number) => setGroups(current => current.map(group => {
    if (!group.stories.some(story => story.id === id)) return group
    const stories = group.stories.map(story => (story.id === id ? { ...story, viewed: true } : story))
    return { ...group, stories, has_unseen: stories.some(story => !story.viewed) }
  })), [])
  const storyDeleted = useCallback((id: number) => setGroups(current => current.map(group => ({ ...group, stories: group.stories.filter(story => story.id !== id) })).filter(group => group.stories.length > 0)), [])

  // The viewer walks the groups in this order, so the sections and the viewer agree on what "next" means.
  const own = groups.filter(group => group.own)
  const fresh = groups.filter(group => !group.own && group.has_unseen)
  const seen = groups.filter(group => !group.own && !group.has_unseen)
  const ordered = [...own, ...fresh, ...seen]
  const sections = [
    { title: 'Your Story', items: own },
    { title: 'New', items: fresh },
    { title: 'Seen', items: seen },
  ].filter(section => section.items.length > 0)

  return <div className="page-content experience-page sp-page">
    <header className="sp-bar">
      <Link className="mm-back" to="/moments" aria-label="Back to Moments"><ArrowLeft size={18}/><span>Moments</span></Link>
      <h1>Stories</h1>
      {authenticated ? <Link className="mm-btn mm-btn-primary" to="/studio?kind=story&id=new"><Plus size={15}/> Add to your Story</Link> : <span/>}
    </header>
    {!authenticated && <div className="sp-empty">
      <ImageIcon size={30}/>
      <h2>Sign in to see Stories</h2>
      <p>Stories from you and the people you follow show up here for 24 hours.</p>
      <Link className="mm-btn mm-btn-primary" to="/login">Sign in</Link>
    </div>}
    {loading && !error && <p className="mm-muted" role="status">Loading Stories…</p>}
    {error && <p className="mm-error" role="alert">{error} <button type="button" className="mm-link" onClick={() => setAttempt(count => count + 1)}>Retry</button></p>}
    {authenticated && !loading && !error && groups.length === 0 && <div className="sp-empty">
      <ImageIcon size={30}/>
      <h2>No Stories right now</h2>
      <p>Follow people to see their Stories, or share one of your own.</p>
      <Link className="mm-btn mm-btn-primary" to="/studio?kind=story&id=new">Create a Story</Link>
    </div>}
    {sections.map(section => <section className="sp-section" key={section.title} aria-label={section.title}>
      <h2>{section.title}</h2>
      <ul className="sp-grid">{section.items.map(group => <StoryCard key={group.author.id} group={group} onOpen={() => setViewing(ordered.indexOf(group))}/>)}</ul>
    </section>)}
    {viewing !== null && ordered[viewing] && <StoryViewer groups={ordered} start={viewing} originFor={storyOrigin} onClose={() => setViewing(null)} onSeen={markSeen} onDeleted={storyDeleted}/>}
  </div>
}
