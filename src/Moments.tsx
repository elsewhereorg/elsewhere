import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiRequest, type CurrentUser } from './lib/api'
import { confirmDialog } from './lib/confirm'
import { StoryViewer } from './components/StoryViewer'
import { MomentAvatar as Avatar } from './components/MomentAvatar'
import { RecommendationMenu } from './components/RecommendationMenu'
import { nameOf, storyOrigin, timeAgo, type Comment, type MomentItem, type Page, type StoryGroup, type Visibility } from './lib/moments'
import { ArrowLeft, Heart, Image as ImageIcon, MessageCircle, MoreHorizontal, Plus, Upload, X } from './components/icons'

function errorText(caught: unknown, fallback: string) {
  const details = (caught as { details?: Record<string, unknown> }).details
  const first = details && Object.values(details).flat(2).find(value => typeof value === 'string')
  return typeof first === 'string' ? first : fallback
}

/* ---------------------------------------------------------------- composer */
function Composer({ initialKind, onClose, onCreated }: { initialKind: 'post' | 'story'; onClose: () => void; onCreated: (moment: MomentItem) => void }) {
  const [kind, setKind] = useState(initialKind)
  const [file, setFile] = useState<File | null>(null)
  const [caption, setCaption] = useState('')
  const [altText, setAltText] = useState('')
  const [visibility, setVisibility] = useState<Visibility>('public')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])
  const accept = (candidate: File | undefined) => {
    if (!candidate) return
    if (!/^(image\/(jpeg|png|gif|webp)|video\/(mp4|webm|quicktime))$/.test(candidate.type)) { setError('Choose a JPEG, PNG, GIF, WebP, MP4, WebM or QuickTime file.'); return }
    setError(''); setFile(candidate)
  }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!file || busy) return
    setBusy(true); setError('')
    const data = new FormData()
    data.set('media', file); data.set('kind', kind); data.set('caption', caption.trim()); data.set('alt_text', altText.trim()); data.set('visibility', visibility)
    try { onCreated(await apiRequest<MomentItem>('/moments/', { method: 'POST', body: data })); onClose() }
    catch (caught) { setError(errorText(caught, 'Your Moment could not be shared. Check the file and try again.')); setBusy(false) }
  }
  return <div className="mm-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <form className="mm-composer" role="dialog" aria-modal="true" aria-label="Share a Moment" onSubmit={event => void submit(event)}>
      <header>
        <h2>New Moment</h2>
        <button type="button" className="mm-icon" aria-label="Close" onClick={onClose} disabled={busy}><X size={18}/></button>
      </header>
      <div className="mm-segment" role="group" aria-label="Moment type">
        <button type="button" aria-pressed={kind === 'post'} onClick={() => setKind('post')}>Post<small>Stays on your profile</small></button>
        <button type="button" aria-pressed={kind === 'story'} onClick={() => setKind('story')}>Story<small>Disappears in 24 hours</small></button>
      </div>
      <label className={`mm-drop${dragging ? ' is-over' : ''}${file ? ' has-file' : ''}${kind === 'story' ? ' is-tall' : ''}`}
        onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); accept(event.dataTransfer.files[0]) }}>
        {preview && file
          ? file.type.startsWith('video/') ? <video src={preview} muted loop autoPlay playsInline/> : <img src={preview} alt="Preview of your upload"/>
          : <span className="mm-drop-empty"><Upload size={26}/><strong>Drop a photo or video here</strong><small>or choose a file. Images up to 15 MB, video up to 100 MB.</small></span>}
        <input type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime" onChange={event => { accept(event.target.files?.[0]); event.target.value = '' }}/>
      </label>
      {file && <button type="button" className="mm-link" onClick={() => setFile(null)}>Choose a different file</button>}
      {kind === 'story' && <Link className="mm-link" to="/studio?kind=story&id=new">Want text, stickers, filters or links? Design it in Studio</Link>}
      <label className="mm-field">Caption<textarea rows={3} maxLength={500} value={caption} onChange={event => setCaption(event.target.value)} placeholder={kind === 'story' ? 'Add a line to your Story' : 'Write a caption'}/><small>{caption.length} / 500</small></label>
      <details className="mm-more">
        <summary>More options</summary>
        <label className="mm-field">Description for screen readers<input maxLength={250} value={altText} onChange={event => setAltText(event.target.value)} placeholder="Describe what's in the photo or video"/></label>
      </details>
      <label className="mm-field">Who can see this<select value={visibility} onChange={event => setVisibility(event.target.value as Visibility)}><option value="public">Everyone</option><option value="followers">Followers</option><option value="private">Only me</option></select></label>
      {error && <p className="mm-error" role="alert">{error}</p>}
      <footer><button type="button" className="mm-btn" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="mm-btn mm-btn-primary" disabled={!file || busy}>{busy ? 'Sharing…' : kind === 'story' ? 'Share to Story' : 'Share Post'}</button></footer>
    </form>
  </div>
}

/* -------------------------------------------------------------------- post */
function PostCard({ moment, viewerId, scope, onChange, onDeleted, onRecommendationApplied }: { moment: MomentItem; viewerId: number | null; scope: 'following' | 'recommended'; onChange: (moment: MomentItem) => void; onDeleted: (id: number) => void; onRecommendationApplied: (kind: string, id: number, momentId: number, authorId: number, topic?: string) => void }) {
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState(false)
  const [comments, setComments] = useState<Comment[] | null>(null)
  const [draft, setDraft] = useState('')
  const [burst, setBurst] = useState(0)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const signedIn = viewerId !== null
  const own = viewerId === moment.author.id
  const like = async (force?: boolean) => {
    if (!signedIn) { setError('Sign in to like Moments.'); return }
    const next = force ?? !moment.liked
    if (next === moment.liked) return
    onChange({ ...moment, liked: next, like_count: Math.max(0, moment.like_count + (next ? 1 : -1)) })
    try { await apiRequest(`/moments/${moment.id}/like/`, { method: next ? 'POST' : 'DELETE' }) }
    catch { onChange(moment); setError('Your like could not be saved.') }
  }
  const toggleComments = async () => {
    const next = !open
    setOpen(next)
    if (next && comments === null) {
      try { setComments((await apiRequest<{ results: Comment[] }>(`/moments/${moment.id}/comments/`)).results) } catch { setComments([]); setError('Comments could not be loaded.') }
    }
  }
  const send = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!draft.trim() || sending) return
    setSending(true); setError('')
    try {
      const created = await apiRequest<Comment>(`/moments/${moment.id}/comments/`, { method: 'POST', body: JSON.stringify({ body: draft }) })
      setComments(current => [...(current ?? []), created]); setDraft('')
      onChange({ ...moment, comment_count: moment.comment_count + 1 })
    } catch (caught) { setError(errorText(caught, 'Your comment could not be posted.')) } finally { setSending(false) }
  }
  const removeComment = async (comment: Comment) => {
    try {
      await apiRequest(`/moments/${moment.id}/comments/${comment.id}/`, { method: 'DELETE' })
      setComments(current => (current ?? []).filter(item => item.id !== comment.id))
      onChange({ ...moment, comment_count: Math.max(0, moment.comment_count - 1) })
    } catch { setError('That comment could not be deleted.') }
  }
  const remove = async () => {
    setMenu(false)
    if (!await confirmDialog({ title: 'Delete this Moment?', message: 'This can\u2019t be undone.', confirmLabel: 'Delete Moment', danger: true })) return
    try { await apiRequest(`/moments/${moment.id}/`, { method: 'DELETE' }); onDeleted(moment.id) } catch { setError('This Moment could not be deleted.') }
  }
  return <article className="mm-post">
    <header>
      <Link className="mm-by" to={`/profiles/${moment.author.handle}`}><Avatar author={moment.author}/><span><strong>{nameOf(moment.author)}</strong><small>{timeAgo(moment.created_at)}{moment.visibility !== 'public' ? ` · ${moment.visibility === 'followers' ? 'Followers' : 'Only me'}` : ''}</small></span></Link>
      {own && <div className="mm-menu">
        <button type="button" className="mm-icon" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu(value => !value)}><MoreHorizontal size={18}/></button>
        {menu && <><button type="button" className="mm-menu-backdrop" tabIndex={-1} aria-label="Close menu" onClick={() => setMenu(false)}/><div className="mm-menu-panel" role="menu"><button type="button" role="menuitem" className="mm-danger" onClick={() => void remove()}>Delete</button></div></>}
      </div>}
      {!own && viewerId !== null && scope === 'recommended' && <RecommendationMenu className="mm-menu" contentType="moment" contentId={moment.id} authorId={moment.author.id} contentText={`${moment.caption} ${moment.alt_text}`} onApplied={(kind, id, topic) => onRecommendationApplied(kind, id, moment.id, moment.author.id, topic)}/>}
    </header>
    <div className="mm-media" onDoubleClick={() => { setBurst(value => value + 1); void like(true) }}>
      {moment.media_type === 'video'
        ? <video src={moment.media} controls playsInline preload="metadata" aria-label={moment.alt_text || moment.caption || 'Shared video'}/>
        : <img src={moment.media} alt={moment.alt_text || moment.caption || 'Shared photo'} loading="lazy"/>}
      {burst > 0 && <Heart key={burst} className="mm-burst" size={84} fill="currentColor"/>}
    </div>
    <div className="mm-actions">
      <button type="button" className={`mm-act${moment.liked ? ' is-on' : ''}`} aria-pressed={moment.liked} aria-label={moment.liked ? 'Unlike' : 'Like'} onClick={() => void like()}><Heart size={22} fill={moment.liked ? 'currentColor' : 'none'}/></button>
      <button type="button" className="mm-act" aria-expanded={open} aria-label="Comments" onClick={() => void toggleComments()}><MessageCircle size={22}/></button>
    </div>
    <div className="mm-body">
      {moment.like_count > 0 && <p className="mm-likes">{moment.like_count.toLocaleString()} {moment.like_count === 1 ? 'like' : 'likes'}</p>}
      {moment.caption && <p className="mm-caption"><Link to={`/profiles/${moment.author.handle}`}>{moment.author.handle}</Link> {moment.caption}</p>}
      {moment.comment_count > 0 && !open && <button type="button" className="mm-link" onClick={() => void toggleComments()}>View {moment.comment_count === 1 ? '1 comment' : `all ${moment.comment_count} comments`}</button>}
      {open && <div className="mm-comments">
        {comments === null ? <p className="mm-muted" role="status">Loading comments…</p> : comments.length === 0 ? <p className="mm-muted">No comments yet.</p> : <ul>{comments.map(comment => <li key={comment.id}>
          <p><Link to={`/profiles/${comment.author.handle}`}>{comment.author.handle}</Link> {comment.body}</p>
          <small>{timeAgo(comment.created_at)}</small>
          {(viewerId === comment.author.id || own) && <button type="button" className="mm-link" onClick={() => void removeComment(comment)}>Delete</button>}
        </li>)}</ul>}
        {signedIn ? <form onSubmit={event => void send(event)}><input aria-label="Add a comment" maxLength={1000} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Add a comment"/><button type="submit" disabled={!draft.trim() || sending}>Post</button></form> : <p className="mm-muted"><Link to="/login">Sign in</Link> to comment.</p>}
      </div>}
      {error && <p className="mm-error" role="alert">{error}</p>}
    </div>
  </article>
}

/* -------------------------------------------------------------------- page */
export function MomentsPage({ authenticated, viewer }: { authenticated: boolean; viewer: CurrentUser | null }) {
  const viewerId = viewer?.id ?? null
  const [scope, setScope] = useState<'following' | 'recommended'>('recommended')
  const [posts, setPosts] = useState<MomentItem[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loadedScope, setLoadedScope] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [hiddenMomentIds, setHiddenMomentIds] = useState<number[]>([])
  const [hiddenMomentAuthors, setHiddenMomentAuthors] = useState<number[]>([])
  const [mutedMomentTopics, setMutedMomentTopics] = useState<string[]>([])
  const [recommendationUndo, setRecommendationUndo] = useState<{ id: number; kind: string } | null>(null)
  const [groups, setGroups] = useState<StoryGroup[]>([])
  const [composer, setComposer] = useState<'post' | 'story' | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const requestKey = `${scope}:${viewerId}:${attempt}`
  const loading = loadedScope !== requestKey
  const query = (pageNumber: number) => `/moments/?kind=post&scope=${scope}${pageNumber > 1 ? `&page=${pageNumber}` : ''}`
  useEffect(() => {
    let active = true
    apiRequest<Page<MomentItem>>(query(1)).then(data => { if (!active) return; setPosts(data.results); setPage(1); setHasMore(Boolean(data.next)); setError('') })
      .catch(() => { if (active) setError('Moments could not be loaded.') })
      .finally(() => { if (active) setLoadedScope(requestKey) })
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey])
  const loadStories = useCallback(() => {
    if (!authenticated) return Promise.resolve()
    return apiRequest<{ results: StoryGroup[] }>('/moments/stories/').then(data => setGroups(data.results)).catch(() => undefined)
  }, [authenticated])
  useEffect(() => { void loadStories() }, [loadStories, viewerId])
  const loadMore = async () => {
    setLoadingMore(true)
    try { const data = await apiRequest<Page<MomentItem>>(query(page + 1)); setPosts(current => [...current, ...data.results]); setPage(page + 1); setHasMore(Boolean(data.next)) }
    catch { setError('More Moments could not be loaded.') } finally { setLoadingMore(false) }
  }
  const markSeen = useCallback((id: number) => setGroups(current => current.map(group => {
    if (!group.stories.some(story => story.id === id)) return group
    const stories = group.stories.map(story => (story.id === id ? { ...story, viewed: true } : story))
    return { ...group, stories, has_unseen: stories.some(story => !story.viewed) }
  })), [])
  const storyDeleted = useCallback((id: number) => setGroups(current => current.map(group => ({ ...group, stories: group.stories.filter(story => story.id !== id) })).filter(group => group.stories.length > 0)), [])
  const created = (moment: MomentItem) => {
    if (moment.kind === 'story') void loadStories()
  }
  const applyRecommendationFeedback = (kind: string, id: number, momentId: number, authorId: number, topic?: string) => {
    if (kind === 'not_interested') setHiddenMomentIds(items => [...items, momentId])
    if (kind === 'hide_author') setHiddenMomentAuthors(items => [...items, authorId])
    if (kind === 'mute_topic' && topic) setMutedMomentTopics(items => [...items, topic])
    setRecommendationUndo({ id, kind })
  }
  const undoRecommendationFeedback = async () => {
    if (!recommendationUndo) return
    try {
      await apiRequest(`/recommendation-controls/${recommendationUndo.id}/`, { method: 'DELETE' })
      setHiddenMomentIds([]); setHiddenMomentAuthors([]); setMutedMomentTopics([]); setRecommendationUndo(null); setAttempt(value => value + 1)
    } catch { setError('That recommendation change could not be undone.') }
  }
  const trayGroups = groups.filter(group => !group.own)
  return <div className="page-content experience-page mm-page">
    <header className="mm-bar">
      <div className="mm-bar-side"><Link className="mm-back" to="/" aria-label="Back to Elsewhere"><ArrowLeft size={18}/><span>Elsewhere</span></Link><h1>Moments</h1></div>
      {authenticated ? <div className="mm-tabs" role="tablist" aria-label="Feed">
        <button type="button" role="tab" aria-selected={scope === 'recommended'} onClick={() => setScope('recommended')}>For you</button>
        <button type="button" role="tab" aria-selected={scope === 'following'} onClick={() => setScope('following')}>Following</button>
      </div> : <span/>}
      <div className="mm-bar-side mm-bar-end">{authenticated
        ? <Link className="mm-btn mm-btn-primary" to="/studio?kind=moment&id=new"><Plus size={15}/> Share</Link>
        : <Link className="mm-btn mm-btn-primary" to="/login">Sign in to share</Link>}</div>
    </header>
    <div className="mm-body">
    {recommendationUndo && <p className="recommendation-undo" role="status">Recommendation preference saved. <button type="button" onClick={() => void undoRecommendationFeedback()}>Undo</button></p>}
    {authenticated && viewer && <section className="mm-tray" aria-label="Stories">
      <Link className="mm-tray-all" to="/stories">All Stories</Link>
      <button type="button" className="mm-tray-item" onClick={() => setComposer('story')}>
        <span className="mm-ring mm-ring-add"><Avatar author={{ id: viewer.id, handle: viewer.handle, display_name: viewer.display_name, avatar: viewer.avatar }} size={58}/><i aria-hidden="true"><Plus size={12}/></i></span>
        <small>Create Story</small>
      </button>
      {trayGroups.map(group => <button type="button" key={group.author.id} className="mm-tray-item" data-story-origin={group.author.id} onClick={() => setViewing(groups.indexOf(group))} aria-label={`${group.own ? 'Your Story' : `${nameOf(group.author)}'s Story`}${group.has_unseen ? ', new' : ''}`}>
        <span className={`mm-ring${group.has_unseen ? ' is-unseen' : ''}`}><Avatar author={group.author} size={58}/>{group.own && <i aria-hidden="true" onClick={event => { event.stopPropagation(); setComposer('story') }}><Plus size={12}/></i>}</span>
        <small>{group.own ? 'Your Story' : group.author.handle}</small>
      </button>)}
      {trayGroups.length === 0 && <p className="mm-muted mm-tray-empty">Stories from people you follow appear here.</p>}
    </section>}
    <div className="mm-feed">
      {posts.filter(post => !hiddenMomentIds.includes(post.id) && !hiddenMomentAuthors.includes(post.author.id) && !mutedMomentTopics.some(topic => `${post.caption} ${post.alt_text}`.toLocaleLowerCase().includes(topic))).map(post => <PostCard key={post.id} moment={post} viewerId={viewerId} scope={scope} onChange={next => setPosts(current => current.map(item => (item.id === next.id ? next : item)))} onDeleted={id => setPosts(current => current.filter(item => item.id !== id))} onRecommendationApplied={applyRecommendationFeedback}/>)}
    </div>
    {loading && !error && <p className="mm-muted" role="status">Loading Moments…</p>}
    {error && <p className="mm-error" role="alert">{error} <button type="button" className="mm-link" onClick={() => setAttempt(count => count + 1)}>Retry</button></p>}
    {!loading && !error && posts.length === 0 && <div className="mm-empty">
      <ImageIcon size={30}/>
      <h2>{scope === 'following' ? 'Nothing from people you follow yet' : 'No recommendations yet'}</h2>
      <p>{scope === 'following' ? 'Follow people to see their Moments here, or explore recommendations.' : 'As you like and save posts and Moments, your recommendations will get more relevant.'}</p>
      {scope === 'following' ? <button type="button" className="mm-btn" onClick={() => setScope('recommended')}>Explore recommendations</button> : <button type="button" className="mm-btn" onClick={() => setScope('following')}>See Following</button>}
    </div>}
    {hasMore && !loading && <button type="button" className="mm-btn mm-more-btn" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Show more'}</button>}
    </div>
    {composer && <Composer initialKind={composer} onClose={() => setComposer(null)} onCreated={created}/>}
    {viewing !== null && groups[viewing] && <StoryViewer groups={groups} start={viewing} originFor={storyOrigin} onClose={() => setViewing(null)} onSeen={markSeen} onDeleted={storyDeleted}/>}
  </div>
}
