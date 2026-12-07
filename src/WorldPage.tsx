import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Calendar, Hash, Megaphone, Plus, Trash, Users } from './components/icons'
import { PostBody } from './components/Markdown'
import { apiRequest, apiRequestAllPages } from './lib/api'
import { confirmDialog } from './lib/confirm'
import './worldpage.css'

type Role = 'owner' | 'moderator' | 'member'
type Person = { id: number; handle: string; display_name: string; avatar: string | null }
type World = { id: number; name: string; slug: string; description: string; category: string; rules: string; accent: string; cover: string | null; visibility: 'public' | 'private' | 'unlisted'; member_count: number; is_member: boolean; owner: Person }
type Member = { id: number; user: Person; role: Role; joined_at: string }
type WorldEvent = { id: number; title: string; description: string; location: string; starts_at: string; ends_at: string | null; created_by: Person | null; going_count: number; interested_count: number; viewer_response: 'going' | 'interested' | null }
type Announcement = { id: number; title: string; body: string; is_pinned: boolean; author: Person | null; created_at: string }
type Channel = { id: number; world: number; name: string; description: string; is_announcement: boolean }

const TABS = ['announcements', 'events', 'members', 'channels', 'about'] as const
type Tab = typeof TABS[number]
const TAB_LABEL: Record<Tab, string> = { announcements: 'Announcements', events: 'Events', members: 'Members', channels: 'Channels', about: 'About' }

const errorText = (caught: unknown, fallback: string) => (caught as { message?: string }).message || fallback
const dateTime = (value: string) => new Date(value).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
/** <input type="datetime-local"> wants local time without a zone; the API wants ISO with one. */
const toLocalInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/** A new event defaults to tomorrow, on the hour. */
function blankEvent() {
  const start = new Date(Date.now() + 86400000)
  start.setMinutes(0, 0, 0)
  return { title: '', description: '', location: '', starts_at: toLocalInput(start), ends_at: '' }
}

function Avatar({ person, size = 32 }: { person: Person; size?: number }) {
  return <span className="wp-avatar" style={{ width: size, height: size }}>{person.avatar ? <img src={person.avatar} alt=""/> : (person.display_name || person.handle).slice(0, 1).toUpperCase()}</span>
}

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="wp-empty">{icon}<h3>{title}</h3>{children && <p>{children}</p>}</div>
}

export function WorldPage({ userId }: { userId: number | null }) {
  const { slug = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') || '') ? params.get('tab') as Tab : 'announcements'
  const [world, setWorld] = useState<World | null>(null)
  const [role, setRole] = useState<Role | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const manages = role === 'owner' || role === 'moderator'

  const loadWorld = useCallback(() => {
    apiRequest<World>(`/worlds/${encodeURIComponent(slug)}/`)
      .then(result => { setWorld(result); setState('ready') })
      .catch(() => setState('missing'))
    apiRequest<{ viewer_role: Role | null }>(`/worlds/${encodeURIComponent(slug)}/members/?page_size=1`)
      .then(result => setRole(result.viewer_role))
      .catch(() => setRole(null))
  }, [slug])
  useEffect(() => { loadWorld() }, [loadWorld, userId])

  const toggleMembership = async () => {
    if (!world || busy) return
    if (world.is_member && !await confirmDialog({ title: `Leave ${world.name}?`, message: 'You can join again later.', confirmLabel: 'Leave World', danger: true })) return
    setBusy(true); setNotice('')
    try {
      await apiRequest(`/worlds/${world.slug}/${world.is_member ? 'leave' : 'join'}/`, { method: world.is_member ? 'DELETE' : 'POST' })
      loadWorld()
    } catch (caught) { setNotice(errorText(caught, 'Membership could not be updated.')) }
    finally { setBusy(false) }
  }

  if (state === 'loading') return <div className="page-content wp-page"><p className="wp-status" role="status">Loading World…</p></div>
  if (state === 'missing' || !world) return <div className="page-content wp-page"><Empty icon={<Users size={22}/>} title="This World isn't available">It may be private, or the link may be wrong. <Link to="/worlds">Browse Worlds</Link></Empty></div>

  return <div className={`page-content wp-page wp-accent-${world.accent}`}>
    <Link className="wp-back" to="/worlds"><ArrowLeft size={15}/>Worlds</Link>
    <header className="wp-head">
      {world.cover && <img className="wp-cover" src={world.cover} alt=""/>}
      <div className="wp-head-row">
        <div>
          <p className="wp-kicker">{world.category || 'World'}{world.visibility !== 'public' && <span className="wp-pill">{world.visibility}</span>}{role && <span className="wp-pill wp-pill-role">{role}</span>}</p>
          <h1>{world.name}</h1>
          {world.description && <p className="wp-description">{world.description}</p>}
          <p className="wp-meta"><Users size={14}/>{world.member_count} {world.member_count === 1 ? 'member' : 'members'}<span aria-hidden="true">·</span>Started by <Link to={`/profiles/${world.owner.handle}`}>@{world.owner.handle}</Link></p>
        </div>
        {userId === null ? <Link className="wp-button primary" to="/login">Sign in to join</Link>
          : role !== 'owner' && <button type="button" className={world.is_member ? 'wp-button' : 'wp-button primary'} disabled={busy} onClick={() => void toggleMembership()}>{busy ? 'Saving…' : world.is_member ? 'Leave' : 'Join World'}</button>}
      </div>
      {notice && <p className="form-error" role="alert">{notice}</p>}
    </header>
    <nav className="wp-tabs" role="tablist" aria-label={`${world.name} sections`}>
      {TABS.map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} className={tab === item ? 'active' : ''} onClick={() => setParams(item === 'announcements' ? {} : { tab: item }, { replace: true })}>{TAB_LABEL[item]}</button>)}
    </nav>
    <section className="wp-panel" role="tabpanel">
      {tab === 'announcements' && <Announcements world={world} manages={manages}/>}
      {tab === 'events' && <Events world={world} manages={manages} isMember={!!role}/>}
      {tab === 'members' && <Members world={world} role={role} userId={userId}/>}
      {tab === 'channels' && <Channels world={world} manages={manages}/>}
      {tab === 'about' && <div className="wp-about"><h2>About</h2><p>{world.description || 'No description yet.'}</p>{world.rules && <><h2>Rules</h2><PostBody className="wp-rules" value={world.rules}/></>}<p className="wp-hint"><Link to={`/discussions?world=${world.id}`}>Open this World's discussions</Link></p></div>}
    </section>
  </div>
}

function Announcements({ world, manages }: { world: World; manages: boolean }) {
  const [items, setItems] = useState<Announcement[] | null>(null)
  const [composing, setComposing] = useState(false)
  const [form, setForm] = useState({ title: '', body: '', is_pinned: false, notify_members: true })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => { apiRequest<{ results: Announcement[] }>(`/worlds/${world.slug}/announcements/`).then(result => setItems(result.results)).catch(() => { setItems([]); setError('Announcements could not be loaded.') }) }, [world.slug])
  useEffect(() => { load() }, [load])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.title.trim() || !form.body.trim() || busy) return
    setBusy(true); setError('')
    try {
      await apiRequest(`/worlds/${world.slug}/announcements/`, { method: 'POST', body: JSON.stringify(form) })
      setForm({ title: '', body: '', is_pinned: false, notify_members: true }); setComposing(false); load()
    } catch (caught) { setError(errorText(caught, 'The announcement could not be posted.')) }
    finally { setBusy(false) }
  }
  const remove = async (item: Announcement) => {
    if (!await confirmDialog({ title: 'Delete this announcement?', confirmLabel: 'Delete', danger: true })) return
    try { await apiRequest<void>(`/worlds/${world.slug}/announcements/${item.id}/`, { method: 'DELETE' }); load() } catch { setError('The announcement could not be deleted.') }
  }
  const togglePin = async (item: Announcement) => {
    try { await apiRequest(`/worlds/${world.slug}/announcements/${item.id}/`, { method: 'PATCH', body: JSON.stringify({ is_pinned: !item.is_pinned }) }); load() } catch { setError('The announcement could not be updated.') }
  }
  return <>
    <div className="wp-panel-head"><h2>Announcements</h2>{manages && !composing && <button type="button" className="wp-button primary" onClick={() => setComposing(true)}><Plus size={15}/>New announcement</button>}</div>
    {composing && <form className="wp-form" onSubmit={event => void submit(event)}>
      <label>Title<input maxLength={140} required value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))}/></label>
      <label>Message<textarea rows={5} maxLength={5000} required value={form.body} onChange={event => setForm(current => ({ ...current, body: event.target.value }))}/></label>
      <div className="wp-form-checks">
        <label><input type="checkbox" checked={form.is_pinned} onChange={event => setForm(current => ({ ...current, is_pinned: event.target.checked }))}/>Pin to top</label>
        <label><input type="checkbox" checked={form.notify_members} onChange={event => setForm(current => ({ ...current, notify_members: event.target.checked }))}/>Notify all members</label>
      </div>
      <div className="wp-form-actions"><button type="button" className="wp-button" onClick={() => setComposing(false)}>Cancel</button><button type="submit" className="wp-button primary" disabled={busy}>{busy ? 'Posting…' : 'Post announcement'}</button></div>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {items === null ? <p className="wp-status" role="status">Loading…</p>
      : items.length === 0 ? <Empty icon={<Megaphone size={22}/>} title="No announcements yet">{manages ? 'Share news with every member at once.' : 'News from the people running this World appears here.'}</Empty>
      : <ol className="wp-list">{items.map(item => <li key={item.id} className="wp-announcement">
        <div className="wp-item-head"><h3>{item.title}</h3>{item.is_pinned && <span className="wp-pill">Pinned</span>}</div>
        <PostBody className="wp-body" value={item.body}/>
        <p className="wp-item-meta">{item.author && <>@{item.author.handle} · </>}<time dateTime={item.created_at}>{dateTime(item.created_at)}</time></p>
        {manages && <div className="wp-item-actions"><button type="button" onClick={() => void togglePin(item)}>{item.is_pinned ? 'Unpin' : 'Pin'}</button><button type="button" className="danger" onClick={() => void remove(item)}>Delete</button></div>}
      </li>)}</ol>}
  </>
}

function Events({ world, manages, isMember }: { world: World; manages: boolean; isMember: boolean }) {
  const [items, setItems] = useState<WorldEvent[] | null>(null)
  const [showPast, setShowPast] = useState(false)
  const [composing, setComposing] = useState(false)
  const [form, setForm] = useState(blankEvent)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => { apiRequest<{ results: WorldEvent[] }>(`/worlds/${world.slug}/events/${showPast ? '?when=all' : ''}`).then(result => setItems(result.results)).catch(() => { setItems([]); setError('Events could not be loaded.') }) }, [world.slug, showPast])
  useEffect(() => { load() }, [load])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.title.trim() || !form.starts_at || busy) return
    setBusy(true); setError('')
    try {
      await apiRequest(`/worlds/${world.slug}/events/`, { method: 'POST', body: JSON.stringify({ ...form, starts_at: new Date(form.starts_at).toISOString(), ends_at: form.ends_at ? new Date(form.ends_at).toISOString() : null }) })
      setForm(blankEvent()); setComposing(false); load()
    } catch (caught) { setError(errorText(caught, 'The event could not be created.')) }
    finally { setBusy(false) }
  }
  const respond = async (item: WorldEvent, response: 'going' | 'interested') => {
    try {
      const clearing = item.viewer_response === response
      const updated = await apiRequest<WorldEvent>(`/worlds/${world.slug}/events/${item.id}/rsvp/`, clearing ? { method: 'DELETE' } : { method: 'POST', body: JSON.stringify({ response }) })
      setItems(current => current?.map(entry => entry.id === item.id ? updated : entry) ?? current)
    } catch (caught) { setError(errorText(caught, 'Your response could not be saved.')) }
  }
  const remove = async (item: WorldEvent) => {
    if (!await confirmDialog({ title: `Cancel “${item.title}”?`, message: 'The event is removed for everyone.', confirmLabel: 'Delete event', danger: true })) return
    try { await apiRequest<void>(`/worlds/${world.slug}/events/${item.id}/`, { method: 'DELETE' }); load() } catch { setError('The event could not be deleted.') }
  }
  return <>
    <div className="wp-panel-head"><h2>Events</h2><label className="wp-toggle"><input type="checkbox" checked={showPast} onChange={event => setShowPast(event.target.checked)}/>Include past</label>{manages && !composing && <button type="button" className="wp-button primary" onClick={() => setComposing(true)}><Plus size={15}/>New event</button>}</div>
    {composing && <form className="wp-form" onSubmit={event => void submit(event)}>
      <label>Title<input maxLength={140} required value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))}/></label>
      <div className="wp-form-row">
        <label>Starts<input type="datetime-local" required value={form.starts_at} onChange={event => setForm(current => ({ ...current, starts_at: event.target.value }))}/></label>
        <label>Ends <small>optional</small><input type="datetime-local" value={form.ends_at} min={form.starts_at} onChange={event => setForm(current => ({ ...current, ends_at: event.target.value }))}/></label>
      </div>
      <label>Location <small>a place or a link</small><input maxLength={200} value={form.location} onChange={event => setForm(current => ({ ...current, location: event.target.value }))}/></label>
      <label>Details<textarea rows={4} maxLength={3000} value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))}/></label>
      <div className="wp-form-actions"><button type="button" className="wp-button" onClick={() => setComposing(false)}>Cancel</button><button type="submit" className="wp-button primary" disabled={busy}>{busy ? 'Creating…' : 'Create event'}</button></div>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {items === null ? <p className="wp-status" role="status">Loading…</p>
      : items.length === 0 ? <Empty icon={<Calendar size={22}/>} title="Nothing scheduled">{manages ? 'Plan a meetup, a call or a reading.' : 'Upcoming events appear here.'}</Empty>
      : <ol className="wp-list">{items.map(item => { const start = new Date(item.starts_at); return <li key={item.id} className="wp-event">
        <div className="wp-event-date" aria-hidden="true"><span>{start.toLocaleDateString(undefined, { month: 'short' })}</span><strong>{start.getDate()}</strong></div>
        <div className="wp-event-main">
          <h3>{item.title}</h3>
          <p className="wp-item-meta"><time dateTime={item.starts_at}>{dateTime(item.starts_at)}</time>{item.ends_at && <> – <time dateTime={item.ends_at}>{dateTime(item.ends_at)}</time></>}{item.location && <> · {item.location}</>}</p>
          {item.description && <PostBody className="wp-body" value={item.description}/>}
          <div className="wp-event-foot">
            <span className="wp-item-meta">{item.going_count} going · {item.interested_count} interested</span>
            {isMember && <div className="wp-rsvp" role="group" aria-label="Your response"><button type="button" aria-pressed={item.viewer_response === 'going'} onClick={() => void respond(item, 'going')}>Going</button><button type="button" aria-pressed={item.viewer_response === 'interested'} onClick={() => void respond(item, 'interested')}>Interested</button></div>}
            {manages && <button type="button" className="wp-icon-button" aria-label={`Delete ${item.title}`} onClick={() => void remove(item)}><Trash size={15}/></button>}
          </div>
        </div>
      </li> })}</ol>}
  </>
}

function Members({ world, role, userId }: { world: World; role: Role | null; userId: number | null }) {
  const [items, setItems] = useState<Member[] | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const load = useCallback(() => {
    apiRequestAllPages<Member>(`/worlds/${world.slug}/members/${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`, 5).then(setItems).catch(() => { setItems([]); setError('Members could not be loaded.') })
  }, [world.slug, query])
  useEffect(() => { const timer = window.setTimeout(load, 200); return () => window.clearTimeout(timer) }, [load])
  const setMemberRole = async (member: Member, next: 'moderator' | 'member') => {
    setBusyId(member.user.id); setError('')
    try {
      const updated = await apiRequest<Member>(`/worlds/${world.slug}/members/${member.user.id}/`, { method: 'PATCH', body: JSON.stringify({ role: next }) })
      setItems(current => current?.map(entry => entry.id === member.id ? updated : entry) ?? current)
    } catch (caught) { setError(errorText(caught, 'The role could not be changed.')) }
    finally { setBusyId(null) }
  }
  const removeMember = async (member: Member) => {
    if (!await confirmDialog({ title: `Remove @${member.user.handle}?`, message: `They leave ${world.name}. Public Worlds let them join again.`, confirmLabel: 'Remove', danger: true })) return
    setBusyId(member.user.id); setError('')
    try {
      await apiRequest<void>(`/worlds/${world.slug}/members/${member.user.id}/`, { method: 'DELETE' })
      setItems(current => current?.filter(entry => entry.id !== member.id) ?? current)
    } catch (caught) { setError(errorText(caught, 'The member could not be removed.')) }
    finally { setBusyId(null) }
  }
  const canRemove = (member: Member) => member.user.id !== userId && member.role !== 'owner' && (role === 'owner' || (role === 'moderator' && member.role === 'member'))
  return <>
    <div className="wp-panel-head"><h2>Members</h2><input className="wp-search" type="search" aria-label="Search members" placeholder="Search members" value={query} onChange={event => setQuery(event.target.value)}/></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {items === null ? <p className="wp-status" role="status">Loading…</p>
      : items.length === 0 ? <Empty icon={<Users size={22}/>} title={query ? 'No members match' : 'No members yet'}/>
      : <ul className="wp-members">{items.map(member => <li key={member.id}>
        <Link className="wp-member" to={`/profiles/${member.user.handle}`}><Avatar person={member.user}/><span><strong>{member.user.display_name || `@${member.user.handle}`}</strong><small>@{member.user.handle} · joined {new Date(member.joined_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</small></span></Link>
        {role === 'owner' && member.role !== 'owner'
          ? <select aria-label={`Role for @${member.user.handle}`} value={member.role} disabled={busyId === member.user.id} onChange={event => void setMemberRole(member, event.target.value as 'moderator' | 'member')}><option value="member">Member</option><option value="moderator">Moderator</option></select>
          : <span className={`wp-role wp-role-${member.role}`}>{member.role}</span>}
        {canRemove(member) && <button type="button" className="wp-icon-button" aria-label={`Remove @${member.user.handle}`} disabled={busyId === member.user.id} onClick={() => void removeMember(member)}><Trash size={15}/></button>}
      </li>)}</ul>}
  </>
}

function Channels({ world, manages }: { world: World; manages: boolean }) {
  const [items, setItems] = useState<Channel[] | null>(null)
  const [form, setForm] = useState({ name: '', description: '', is_announcement: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => { apiRequestAllPages<Channel>(`/channels/?world=${world.id}`, 3).then(setItems).catch(() => { setItems([]); setError('Channels could not be loaded.') }) }, [world.id])
  useEffect(() => { load() }, [load])
  const create = async (event: FormEvent) => {
    event.preventDefault()
    const name = form.name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    if (!name || busy) return
    setBusy(true); setError('')
    try { await apiRequest('/channels/', { method: 'POST', body: JSON.stringify({ ...form, name, world: world.id }) }); setForm({ name: '', description: '', is_announcement: false }); load() }
    catch (caught) { setError(errorText(caught, 'The channel could not be created. Channel names must be unique in a World.')) }
    finally { setBusy(false) }
  }
  const remove = async (channel: Channel) => {
    if (!await confirmDialog({ title: `Delete #${channel.name}?`, message: 'Its discussions stay in the World without a channel.', confirmLabel: 'Delete channel', danger: true })) return
    try { await apiRequest<void>(`/channels/${channel.id}/`, { method: 'DELETE' }); load() } catch { setError('The channel could not be deleted.') }
  }
  return <>
    <div className="wp-panel-head"><h2>Channels</h2></div>
    {manages && <form className="wp-form wp-form-inline" onSubmit={event => void create(event)}>
      <label>Name<input maxLength={60} placeholder="general" value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))}/></label>
      <label>Description<input maxLength={180} value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))}/></label>
      <label className="wp-check"><input type="checkbox" checked={form.is_announcement} onChange={event => setForm(current => ({ ...current, is_announcement: event.target.checked }))}/>Staff-only posting</label>
      <button type="submit" className="wp-button primary" disabled={busy || !form.name.trim()}>{busy ? 'Adding…' : 'Add channel'}</button>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {items === null ? <p className="wp-status" role="status">Loading…</p>
      : items.length === 0 ? <Empty icon={<Hash size={22}/>} title="No channels yet">{manages ? 'Channels group discussions by topic.' : undefined}</Empty>
      : <ul className="wp-channels">{items.map(channel => <li key={channel.id}>
        <Link to={`/discussions?world=${world.id}&channel=${channel.id}`}><Hash size={15}/><strong>{channel.name}</strong>{channel.is_announcement && <span className="wp-pill">Staff only</span>}{channel.description && <small>{channel.description}</small>}</Link>
        {manages && <button type="button" className="wp-icon-button" aria-label={`Delete #${channel.name}`} onClick={() => void remove(channel)}><Trash size={15}/></button>}
      </li>)}</ul>}
  </>
}
