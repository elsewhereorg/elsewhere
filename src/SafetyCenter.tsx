import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Flag, Shield, VolumeX } from './components/icons'
import { apiRequest, apiRequestAllPages } from './lib/api'
import './safety-center.css'

type Relation = { id: number; target: number; target_handle: string; target_display_name: string; target_avatar: string | null; kind: 'block' | 'mute'; created_at: string }
type Report = { id: number; target_type: string; target_id: string; reason: string; status: string; created_at: string; resolved_at: string | null }

export function SafetyCenter() {
  const [relations, setRelations] = useState<Relation[]>([])
  const [reports, setReports] = useState<Report[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'block' | 'mute'>('all')
  const load = () => {
    Promise.all([apiRequestAllPages<Relation>('/relations/'), apiRequestAllPages<Report>('/reports/')])
      .then(([nextRelations, nextReports]) => { setRelations(nextRelations); setReports(nextReports); setError('') })
      .catch(() => setError('Your safety settings could not be loaded. Try again.'))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])
  const remove = async (relation: Relation) => {
    setBusy(relation.id); setError('')
    try { await apiRequest(`/relations/${relation.id}/`, { method: 'DELETE' }); setRelations(current => current.filter(item => item.id !== relation.id)) }
    catch { setError(`@${relation.target_handle} could not be removed from your ${relation.kind} list.`) }
    finally { setBusy(null) }
  }
  const visible = relations.filter(item => filter === 'all' || item.kind === filter)
  return <div className="page-content experience-page safety-page">
    <header className="experience-intro compact-page-heading"><h1>Safety &amp; privacy</h1><p>Manage the accounts you have hidden and review reports you have sent.</p></header>
    {error && <p className="form-error" role="alert">{error} <button type="button" onClick={() => { setLoading(true); load() }}>Retry</button></p>}
    <section className="safety-section">
      <header><div><Shield size={19}/><h2>People you have hidden</h2></div><div className="safety-filters" aria-label="Filter hidden accounts">{(['all', 'block', 'mute'] as const).map(value => <button type="button" key={value} aria-pressed={filter === value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{value === 'all' ? 'All' : value === 'block' ? 'Blocked' : 'Muted'}</button>)}</div></header>
      {loading ? <p className="safety-empty" role="status">Loading safety settings…</p> : visible.length === 0 ? <p className="safety-empty">{filter === 'all' ? 'You have not blocked or muted anyone.' : `No ${filter === 'block' ? 'blocked' : 'muted'} accounts.`}</p> : <ul className="safety-people">{visible.map(item => <li key={item.id}>
        <Link to={`/profiles/${item.target_handle}`} className="safety-person">{item.target_avatar ? <img src={item.target_avatar} alt=""/> : <span className="safety-avatar">{(item.target_display_name || item.target_handle).slice(0, 1).toUpperCase()}</span>}<span><strong>{item.target_display_name || `@${item.target_handle}`}</strong><small>@{item.target_handle} · {item.kind === 'block' ? 'Blocked' : 'Muted'}</small></span></Link>
        <button type="button" disabled={busy === item.id} onClick={() => void remove(item)}>{busy === item.id ? 'Saving…' : item.kind === 'block' ? 'Unblock' : 'Unmute'}</button>
      </li>)}</ul>}
    </section>
    <section className="safety-section">
      <header><div><Flag size={19}/><h2>Your reports</h2></div></header>
      {loading ? <p className="safety-empty">Loading reports…</p> : reports.length === 0 ? <p className="safety-empty">You have not submitted any reports.</p> : <ul className="safety-reports">{reports.map(report => <li key={report.id}><div><strong>Report #{report.id}</strong><span>{report.reason.replaceAll('_', ' ')} · {report.target_type} #{report.target_id}</span><small>Submitted {new Date(report.created_at).toLocaleDateString()}</small></div><span className={`safety-status status-${report.status}`}>{report.status}</span>{['resolved', 'dismissed'].includes(report.status) && <Link to={`/appeals/${report.id}`}>Appeal</Link>}</li>)}</ul>}
    </section>
    <p className="safety-footnote"><VolumeX size={15}/> Muting hides someone's content and activity from your experience. Blocking also stops the follow relationship in both directions.</p>
  </div>
}
