import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, Check } from './components/icons'
import { apiRequest, apiRequestAllPages, type CurrentUser } from './lib/api'
import './safety-center.css'

type NotificationItem = { id: number; kind: string; message: string; actor: { handle: string; display_name: string } | null; target_type: string; target_id: string; read_at: string | null; created_at: string }
type Category = 'social' | 'mentions' | 'worlds' | 'moderation'
const categories: { key: Category; title: string; description: string }[] = [
  { key: 'social', title: 'Social activity', description: 'Follows, replies, reactions, reposts and comments' },
  { key: 'mentions', title: 'Mentions', description: 'When someone mentions you in a post or discussion' },
  { key: 'worlds', title: 'Worlds', description: 'Announcements, invitations and role changes' },
  { key: 'moderation', title: 'Moderation', description: 'Reports and moderation decisions' },
]
function targetPath(item: NotificationItem) {
  if (item.target_type === 'world') return `/worlds/${item.target_id}`
  if (item.target_type === 'profile' && item.actor) return `/profiles/${item.actor.handle}`
  if (item.target_type === 'report') return `/appeals/${item.target_id}`
  if (item.target_type === 'password_reset_approved') return `/reset-password/request/${item.target_id}`
  if (/^\d+$/.test(item.target_id)) {
    if (item.target_type === 'post') return `/posts/${item.target_id}`
    if (item.target_type === 'discussion') return `/discussions/${item.target_id}`
    if (item.target_type === 'question') return `/answers/${item.target_id}`
    if (item.target_type === 'conversation') return '/messages'
  }
  return null
}

export function NotificationCenter({ user, onUserUpdated }: { user: CurrentUser; onUserUpdated: (user: CurrentUser) => void }) {
  const [items, setItems] = useState<NotificationItem[]>([])
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [preferences, setPreferences] = useState<Record<Category, boolean>>(() => ({ social: true, mentions: true, worlds: true, moderation: true, ...(user.notification_preferences || {}) }))
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    apiRequestAllPages<NotificationItem>('/notifications/').then(result => { if (active) setItems(result) }).catch(() => { if (active) setError('Notifications could not be loaded.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])
  const unread = useMemo(() => items.filter(item => !item.read_at).length, [items])
  const visible = filter === 'unread' ? items.filter(item => !item.read_at) : items
  const markRead = async (item: NotificationItem) => {
    if (item.read_at) return
    try { const updated = await apiRequest<NotificationItem>(`/notifications/${item.id}/read/`, { method: 'POST' }); setItems(current => current.map(entry => entry.id === item.id ? updated : entry)) }
    catch { setError('That notification could not be marked as read.') }
  }
  const markAll = async () => {
    try { await apiRequest('/notifications/read_all/', { method: 'POST' }); const now = new Date().toISOString(); setItems(current => current.map(item => ({ ...item, read_at: item.read_at || now }))) }
    catch { setError('Notifications could not be marked as read.') }
  }
  const remove = async (item: NotificationItem) => {
    try { await apiRequest(`/notifications/${item.id}/`, { method: 'DELETE' }); setItems(current => current.filter(entry => entry.id !== item.id)) }
    catch { setError('That notification could not be deleted.') }
  }
  const updatePreference = async (key: Category, enabled: boolean) => {
    const next = { ...preferences, [key]: enabled }
    setPreferences(next); setSaving(true); setError('')
    try { const updated = await apiRequest<CurrentUser>('/auth/me/', { method: 'PATCH', body: JSON.stringify({ notification_preferences: next }) }); onUserUpdated(updated) }
    catch { setPreferences(preferences); setError('Notification preferences could not be saved.') }
    finally { setSaving(false) }
  }
  return <div className="page-content experience-page notification-page">
    <header className="experience-intro compact-page-heading"><div><h1>Notifications</h1><p>{unread ? `${unread} unread` : 'You are all caught up.'}</p></div>{unread > 0 && <button className="write-button" type="button" onClick={() => void markAll()}><Check size={15}/>Mark all read</button>}</header>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="notification-filters" role="group" aria-label="Notification filter"><button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All</button><button type="button" aria-pressed={filter === 'unread'} className={filter === 'unread' ? 'active' : ''} onClick={() => setFilter('unread')}>Unread</button></div>
    {loading ? <p className="safety-empty" role="status">Loading notifications…</p> : visible.length === 0 ? <div className="notification-zero"><Bell size={24}/><h2>{filter === 'unread' ? 'No unread notifications' : 'Nothing here yet'}</h2><p>Activity from people and Worlds will show up here.</p></div> : <ol className="notification-center-list">{visible.map(item => { const path = targetPath(item); const content = <><span className="notification-center-dot"/><span className="notification-center-copy"><strong>{item.message}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span></>; return <li key={item.id} className={item.read_at ? '' : 'unread'}>{path ? <Link to={path} onClick={() => void markRead(item)}>{content}</Link> : <button type="button" className="notification-center-open" onClick={() => void markRead(item)}>{content}</button>}<div className="notification-center-actions">{!item.read_at && <button type="button" onClick={() => void markRead(item)}>Mark read</button>}<button type="button" onClick={() => void remove(item)}>Dismiss</button></div></li> })}</ol>}
    <section className="notification-preferences"><header><h2>Notification preferences</h2><span>{saving ? 'Saving…' : 'Saved to your account'}</span></header>{categories.map(category => <label key={category.key}><span><strong>{category.title}</strong><small>{category.description}</small></span><input type="checkbox" checked={preferences[category.key]} disabled={saving} onChange={event => void updatePreference(category.key, event.target.checked)}/></label>)}</section>
  </div>
}
