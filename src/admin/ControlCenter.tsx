import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, ArrowUpRight, Bell, Check, Flag, Globe2, Hash, Layers3, Lock, Search, Shield, Upload, Users,
} from '../components/icons'
import { apiRequest } from '../lib/api'
import { confirmDialog } from '../lib/confirm'
import './controlcenter.css'

/* ------------------------------------------------------------------ shape of the API */

type Page<T> = { results: T[]; count: number }
type Settings = { name: string; description: string; external_api_enabled: boolean; api_docs_public: boolean; third_party_registration_enabled: boolean; default_rate_limit: number; maintenance_mode: boolean; require_email_verification: boolean }
type Overview = { instance: { name: string; description: string; maintenance_mode: boolean; external_api_enabled: boolean; third_party_registration_enabled: boolean }; counts: Record<string, number> }
type Member = { id: number; handle: string; display_name: string; email: string; is_active: boolean; is_staff: boolean; date_joined: string }
type Report = { id: number; target_type: string; target_id: string; reason: string; details: string; status: 'open' | 'reviewing' | 'resolved' | 'dismissed'; created_at: string; reporter: number }
type Appeal = { id: number; report: number; statement: string; status: 'open' | 'accepted' | 'rejected'; created_at: string }
type ResetRequest = { id: number; handle: string; display_name: string; email: string; created_at: string }
type RemoteInstance = { id: number; domain: string; software: string; software_version: string; is_blocked: boolean; last_seen_at: string | null; created_at: string }
type OAuthApp = { id: number; name: string; client_id: string; redirect_uris: string[]; scopes: string[]; rate_limit_per_hour: number; is_active: boolean; created_at: string; last_used_at: string | null }
type WorldRoles = { results: { world_id: number; world_name: string; owner_id: number; members: { user_id: number; handle: string; role: 'owner' | 'moderator' | 'member' }[] }[] }
type Storage = { provider: string; backend: string; configured: boolean; bucket: string | null; endpoint_host: string | null; region: string | null; credentials_present: boolean | null; checked_at: string }
type AuditEvent = { id: number; action: string; actor: string | null; target_type: string; target_id: string; ip_address: string | null; created_at: string }

/* ------------------------------------------------------------------ navigation */

type SectionId = 'overview' | 'members' | 'moderation' | 'verification' | 'roles' | 'federation' | 'applications' | 'api' | 'storage' | 'health' | 'audit'
type SectionDef = { id: SectionId; label: string; icon: typeof Users; lede: string }
const GROUPS: { label: string; sections: SectionDef[] }[] = [
  { label: 'Community', sections: [
    { id: 'overview', label: 'Overview', icon: Layers3, lede: 'The state of this instance and what is waiting for a decision.' },
    { id: 'members', label: 'Members', icon: Users, lede: 'Find accounts, and suspend or reactivate them.' },
    { id: 'moderation', label: 'Reports & appeals', icon: Flag, lede: 'Review what people reported and the appeals against decisions.' },
    { id: 'verification', label: 'Account recovery', icon: Lock, lede: 'Signup verification and password resets that need a person to approve them.' },
    { id: 'roles', label: 'World roles', icon: Hash, lede: 'Moderators of every World. Owners manage their own Worlds; staff can step in here.' },
  ] },
  { label: 'Platform', sections: [
    { id: 'federation', label: 'Federation', icon: Globe2, lede: 'Other servers this instance has talked to, and which of them are blocked.' },
    { id: 'applications', label: 'OAuth applications', icon: Shield, lede: 'Third-party clients with read access to the API, and their hourly limits.' },
    { id: 'api', label: 'API & maintenance', icon: Bell, lede: 'External API access, public docs and maintenance mode.' },
  ] },
  { label: 'Operations', sections: [
    { id: 'storage', label: 'Storage', icon: Upload, lede: 'Where uploaded media is kept. Secrets are never shown here.' },
    { id: 'health', label: 'Health', icon: Check, lede: 'Whether the application and its database answer.' },
    { id: 'audit', label: 'Audit log', icon: Search, lede: 'The last hundred administrative actions, newest first.' },
  ] },
]
const SECTIONS = GROUPS.flatMap(group => group.sections)
const sectionById = (id: string) => SECTIONS.find(section => section.id === id)

/* ------------------------------------------------------------------ small parts */

const errorText = (caught: unknown, fallback: string) => (caught as { message?: string }).message || fallback
const shortDate = (value: string) => new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const dateTime = (value: string) => new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const humanize = (value: string) => value.replaceAll('_', ' ')

type Tone = 'neutral' | 'good' | 'warn' | 'bad'
function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`cc-pill cc-pill-${tone}`}>{children}</span>
}
const reportTone: Record<Report['status'], Tone> = { open: 'warn', reviewing: 'warn', resolved: 'good', dismissed: 'neutral' }
const appealTone: Record<Appeal['status'], Tone> = { open: 'warn', accepted: 'good', rejected: 'neutral' }

function Panel({ title, meta, actions, children, flush = false }: { title: string; meta?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) {
  return <section className={flush ? 'cc-panel flush' : 'cc-panel'}>
    <header className="cc-panel-head"><h2>{title}</h2>{meta !== undefined && <span className="cc-panel-meta">{meta}</span>}{actions && <div className="cc-panel-actions">{actions}</div>}</header>
    {children}
  </section>
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="cc-empty">{children}</p>
}

function Loading({ what }: { what: string }) {
  return <div className="cc-loading" role="status"><span className="cc-skeleton"/><span className="cc-skeleton short"/><span className="cc-skeleton"/><span className="cc-sr">Loading {what}…</span></div>
}

function Notice({ tone = 'bad', children, onDismiss }: { tone?: 'bad' | 'good'; children: ReactNode; onDismiss?: () => void }) {
  return <div className={`cc-notice cc-notice-${tone}`} role={tone === 'bad' ? 'alert' : 'status'}><span>{children}</span>{onDismiss && <button type="button" onClick={onDismiss}>Dismiss</button>}</div>
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="cc-switch" onClick={() => onChange(!checked)}><span/></button>
}

function SettingRow({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return <div className="cc-setting"><div><strong>{title}</strong>{help && <small>{help}</small>}</div>{children}</div>
}

function Button({ variant = 'quiet', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'quiet' | 'danger' }) {
  return <button type="button" {...props} className={`cc-button ${variant}${props.className ? ` ${props.className}` : ''}`}/>
}

function Initial({ name }: { name: string }) {
  return <span className="cc-initial" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
}

/** Fetch on mount and on every reload; `reload` is bumped by the header's Refresh button. */
function useResource<T>(path: string | null, reload: number) {
  const [state, setState] = useState<{ key: string; data: T | null; error: string }>({ key: '', data: null, error: '' })
  const key = `${path}:${reload}`
  useEffect(() => {
    if (!path) return
    let active = true
    apiRequest<T>(path)
      .then(data => { if (active) setState({ key, data, error: '' }) })
      .catch(caught => { if (active) setState({ key, data: null, error: errorText(caught, 'This could not be loaded. Check that your account is staff.') }) })
    return () => { active = false }
  }, [path, key])
  const setData = useCallback((update: (current: T) => T) => setState(current => current.data ? { ...current, data: update(current.data) } : current), [])
  return { data: state.key === key ? state.data : null, error: state.key === key ? state.error : '', loading: state.key !== key, setData }
}

/* ------------------------------------------------------------------ the page */

export function ControlCenter() {
  const params = useParams()
  const navigate = useNavigate()
  const requested = (params['*'] || '').split('/')[0]
  const [reload, setReload] = useState(0)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [savedSettings, setSavedSettings] = useState<Settings | null>(null)
  const [settingsError, setSettingsError] = useState('')

  useEffect(() => {
    let active = true
    apiRequest<Settings>('/instance/settings/')
      .then(result => { if (active) { setSettings(result); setSavedSettings(result); setSettingsError('') } })
      .catch(() => { if (active) setSettingsError('Instance settings could not be loaded.') })
    return () => { active = false }
  }, [reload])

  if (!requested) return <Navigate to="/admin/overview" replace/>
  const section = sectionById(requested)
  if (!section) return <Navigate to="/admin/overview" replace/>

  const settingsProps = { settings, savedSettings, setSettings, onSaved: (next: Settings) => { setSettings(next); setSavedSettings(next) }, error: settingsError }

  return <div className="cc-shell">
    <aside className="cc-sidebar" aria-label="Control Center">
      <Link to="/" className="cc-back"><ArrowLeft size={15}/>Back to Elsewhere</Link>
      <div className="cc-brand"><span className="cc-brand-mark">e.</span><span><strong>{savedSettings?.name || 'Instance'}</strong><small>Control Center</small></span></div>
      <nav className="cc-nav">
        {GROUPS.map(group => <div key={group.label} className="cc-nav-group">
          <p>{group.label}</p>
          {group.sections.map(item => <Link key={item.id} to={`/admin/${item.id}`} className={item.id === section.id ? 'active' : ''} aria-current={item.id === section.id ? 'page' : undefined}><item.icon size={16}/>{item.label}</Link>)}
        </div>)}
      </nav>
      {savedSettings?.maintenance_mode && <Link to="/admin/api" className="cc-maintenance">Maintenance mode is on</Link>}
    </aside>
    <label className="cc-mobile-nav">
      <span className="cc-sr">Section</span>
      <select value={section.id} onChange={event => navigate(`/admin/${event.target.value}`)}>
        {GROUPS.map(group => <optgroup key={group.label} label={group.label}>{group.sections.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>)}
      </select>
    </label>
    <main className="cc-main">
      <header className="cc-heading">
        <div><h1>{section.label}</h1><p>{section.lede}</p></div>
        <Button onClick={() => setReload(value => value + 1)}>Refresh</Button>
      </header>
      <div className="cc-content" key={section.id}>
        {section.id === 'overview' && <OverviewSection reload={reload}/>}
        {section.id === 'members' && <MembersSection reload={reload}/>}
        {section.id === 'moderation' && <ModerationSection reload={reload}/>}
        {section.id === 'verification' && <VerificationSection reload={reload} {...settingsProps}/>}
        {section.id === 'roles' && <RolesSection reload={reload}/>}
        {section.id === 'federation' && <FederationSection reload={reload}/>}
        {section.id === 'applications' && <ApplicationsSection reload={reload} settings={savedSettings}/>}
        {section.id === 'api' && <ApiSection {...settingsProps}/>}
        {section.id === 'storage' && <StorageSection reload={reload}/>}
        {section.id === 'health' && <HealthSection reload={reload}/>}
        {section.id === 'audit' && <AuditSection reload={reload}/>}
      </div>
    </main>
  </div>
}

/* ------------------------------------------------------------------ overview */

function OverviewSection({ reload }: { reload: number }) {
  const overview = useResource<Overview>('/control-center/overview/', reload)
  const reports = useResource<Page<Report>>('/reports/', reload)
  const appeals = useResource<Page<Appeal>>('/appeals/', reload)
  const resets = useResource<{ results: ResetRequest[] }>('/control-center/verifications/', reload)
  if (overview.loading) return <Loading what="overview"/>
  if (overview.error || !overview.data) return <Notice>{overview.error}</Notice>
  const { instance, counts } = overview.data
  const queue = [
    { label: 'Reports to review', count: reports.data?.results.filter(item => item.status === 'open' || item.status === 'reviewing').length, to: '/admin/moderation' },
    { label: 'Open appeals', count: appeals.data?.results.filter(item => item.status === 'open').length, to: '/admin/moderation' },
    { label: 'Password resets awaiting approval', count: resets.data?.results.length, to: '/admin/verification' },
  ]
  const waiting = queue.reduce((sum, item) => sum + (item.count ?? 0), 0)
  return <>
    <section className="cc-status">
      <div>
        <Pill tone={instance.maintenance_mode ? 'warn' : 'good'}>{instance.maintenance_mode ? 'Maintenance mode' : 'Operational'}</Pill>
        <h2>{instance.name}</h2>
        {instance.description && <p>{instance.description}</p>}
      </div>
      <dl className="cc-status-facts">
        <div><dt>External API</dt><dd>{instance.external_api_enabled ? 'On' : 'Off'}</dd></div>
        <div><dt>App registration</dt><dd>{instance.third_party_registration_enabled ? 'Open' : 'Closed'}</dd></div>
      </dl>
    </section>
    <dl className="cc-stats">{Object.entries(counts).map(([name, count]) => <div key={name}><dt>{humanize(name)}</dt><dd>{count.toLocaleString()}</dd></div>)}</dl>
    <Panel title="Waiting for a decision" meta={waiting === 0 ? 'All clear' : `${waiting} ${waiting === 1 ? 'item' : 'items'}`} flush>
      <ul className="cc-queue">{queue.map(item => <li key={item.label}><Link to={item.to}><span>{item.label}</span><strong className={item.count ? 'has-items' : ''}>{item.count ?? '–'}</strong><ArrowUpRight size={15}/></Link></li>)}</ul>
    </Panel>
  </>
}

/* ------------------------------------------------------------------ members */

function MembersSection({ reload }: { reload: number }) {
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(query.trim()), 250); return () => window.clearTimeout(timer) }, [query])
  const members = useResource<Page<Member>>(`/control-center/members/?limit=100&q=${encodeURIComponent(debounced)}`, reload)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  const toggle = async (member: Member) => {
    if (member.is_active && !await confirmDialog({ title: `Suspend @${member.handle}?`, message: 'They are signed out and cannot sign in until you reactivate the account. Their content stays.', confirmLabel: 'Suspend account', danger: true })) return
    setBusy(member.id); setError('')
    try {
      const updated = await apiRequest<Member>(`/control-center/members/${member.id}/`, { method: 'PATCH', body: JSON.stringify({ is_active: !member.is_active }) })
      members.setData(current => ({ ...current, results: current.results.map(item => item.id === updated.id ? updated : item) }))
    } catch (caught) { setError(errorText(caught, 'The account could not be updated.')) }
    finally { setBusy(null) }
  }
  return <Panel title="Accounts" meta={members.data ? `${members.data.count.toLocaleString()} total` : undefined} flush actions={<label className="cc-search"><Search size={15}/><input type="search" aria-label="Search members" placeholder="Handle, name or email" value={query} onChange={event => setQuery(event.target.value)}/></label>}>
    {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    {members.loading ? <Loading what="members"/> : members.error ? <Notice>{members.error}</Notice> : !members.data?.results.length ? <Empty>{debounced ? `No account matches “${debounced}”.` : 'No accounts yet.'}</Empty> :
      <table className="cc-table">
        <thead><tr><th scope="col">Member</th><th scope="col" className="cc-hide-sm">Email</th><th scope="col" className="cc-hide-sm">Joined</th><th scope="col">Status</th><th scope="col"><span className="cc-sr">Action</span></th></tr></thead>
        <tbody>{members.data.results.map(member => <tr key={member.id}>
          <td><Link className="cc-person" to={`/profiles/${member.handle}`}><Initial name={member.display_name || member.handle}/><span><strong>{member.display_name || member.handle}</strong><small>@{member.handle}</small></span></Link></td>
          <td className="cc-hide-sm cc-mono">{member.email}</td>
          <td className="cc-hide-sm cc-num">{shortDate(member.date_joined)}</td>
          <td><span className="cc-pills">{member.is_staff && <Pill>Staff</Pill>}<Pill tone={member.is_active ? 'good' : 'bad'}>{member.is_active ? 'Active' : 'Suspended'}</Pill></span></td>
          <td className="cc-cell-action">{member.is_staff && member.is_active ? <span className="cc-muted" title="Remove staff status in Django admin first">Protected</span> : <Button variant={member.is_active ? 'danger' : 'quiet'} disabled={busy === member.id} aria-label={`${member.is_active ? 'Suspend' : 'Reactivate'} @${member.handle}`} onClick={() => void toggle(member)}>{member.is_active ? 'Suspend' : 'Reactivate'}</Button>}</td>
        </tr>)}</tbody>
      </table>}
  </Panel>
}

/* ------------------------------------------------------------------ moderation */

function targetLink(report: Report) {
  if (report.target_type === 'post') return `/posts/${report.target_id}`
  if (report.target_type === 'discussion') return `/discussions/${report.target_id}`
  if (report.target_type === 'question') return `/answers/${report.target_id}`
  return null
}

function ModerationSection({ reload }: { reload: number }) {
  const reports = useResource<Page<Report>>('/reports/', reload)
  const appeals = useResource<Page<Appeal>>('/appeals/', reload)
  const [filter, setFilter] = useState<'active' | 'closed'>('active')
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  const visible = useMemo(() => (reports.data?.results ?? []).filter(report => (filter === 'active') === (report.status === 'open' || report.status === 'reviewing')), [reports.data, filter])
  const activeCount = reports.data?.results.filter(report => report.status === 'open' || report.status === 'reviewing').length ?? 0
  const review = async (report: Report, status: 'reviewing' | 'resolved' | 'dismissed') => {
    setBusy(report.id); setError('')
    try {
      const updated = await apiRequest<Report>(`/reports/${report.id}/review/`, { method: 'POST', body: JSON.stringify({ status }) })
      reports.setData(current => ({ ...current, results: current.results.map(item => item.id === updated.id ? updated : item) }))
    } catch (caught) { setError(errorText(caught, 'The report could not be updated.')) }
    finally { setBusy(null) }
  }
  const decide = async (appeal: Appeal, status: 'accepted' | 'rejected') => {
    setBusy(-appeal.id); setError('')
    try {
      const updated = await apiRequest<Appeal>(`/appeals/${appeal.id}/review/`, { method: 'POST', body: JSON.stringify({ status }) })
      appeals.setData(current => ({ ...current, results: current.results.map(item => item.id === updated.id ? updated : item) }))
    } catch (caught) { setError(errorText(caught, 'The appeal could not be updated.')) }
    finally { setBusy(null) }
  }
  return <>
    {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    <Panel title="Reports" meta={`${activeCount} to review`} flush actions={<div className="cc-segmented" role="group" aria-label="Show reports">
      <button type="button" aria-pressed={filter === 'active'} onClick={() => setFilter('active')}>To review</button>
      <button type="button" aria-pressed={filter === 'closed'} onClick={() => setFilter('closed')}>Closed</button>
    </div>}>
      {reports.loading ? <Loading what="reports"/> : reports.error ? <Notice>{reports.error}</Notice> : visible.length === 0 ? <Empty>{filter === 'active' ? 'Nothing to review. New reports land here.' : 'No closed reports yet.'}</Empty> :
        <ul className="cc-cases">{visible.map(report => { const link = targetLink(report); return <li key={report.id}>
          <div className="cc-case-main">
            <p className="cc-case-title"><strong>{humanize(report.reason)}</strong><Pill tone={reportTone[report.status]}>{report.status}</Pill></p>
            <p className="cc-case-meta">Report #{report.id} · {humanize(report.target_type)} {link ? <Link to={link}>#{report.target_id}<ArrowUpRight size={12}/></Link> : `#${report.target_id}`} · <time dateTime={report.created_at}>{dateTime(report.created_at)}</time></p>
            {report.details && <blockquote>{report.details}</blockquote>}
          </div>
          {(report.status === 'open' || report.status === 'reviewing') && <div className="cc-case-actions">
            {report.status === 'open' && <Button disabled={busy === report.id} onClick={() => void review(report, 'reviewing')}>Start review</Button>}
            <Button variant="primary" disabled={busy === report.id} onClick={() => void review(report, 'resolved')}>Resolve</Button>
            <Button disabled={busy === report.id} onClick={() => void review(report, 'dismissed')}>Dismiss</Button>
          </div>}
        </li> })}</ul>}
    </Panel>
    <Panel title="Appeals" meta={`${appeals.data?.results.filter(item => item.status === 'open').length ?? 0} open`} flush>
      {appeals.loading ? <Loading what="appeals"/> : appeals.error ? <Notice>{appeals.error}</Notice> : !appeals.data?.results.length ? <Empty>No appeals. People can appeal a closed report about their account.</Empty> :
        <ul className="cc-cases">{appeals.data.results.map(appeal => <li key={appeal.id}>
          <div className="cc-case-main">
            <p className="cc-case-title"><strong>Appeal of report #{appeal.report}</strong><Pill tone={appealTone[appeal.status]}>{appeal.status}</Pill></p>
            <p className="cc-case-meta">Appeal #{appeal.id} · <time dateTime={appeal.created_at}>{dateTime(appeal.created_at)}</time></p>
            <blockquote>{appeal.statement}</blockquote>
          </div>
          {appeal.status === 'open' && <div className="cc-case-actions">
            <Button variant="primary" disabled={busy === -appeal.id} onClick={() => void decide(appeal, 'accepted')}>Accept and reopen</Button>
            <Button disabled={busy === -appeal.id} onClick={() => void decide(appeal, 'rejected')}>Reject</Button>
          </div>}
        </li>)}</ul>}
    </Panel>
  </>
}

/* ------------------------------------------------------------------ settings (verification + api) */

type SettingsProps = { settings: Settings | null; savedSettings: Settings | null; setSettings: (update: (current: Settings | null) => Settings | null) => void; onSaved: (next: Settings) => void; error: string }

function useSettingsSave({ settings, savedSettings, onSaved }: SettingsProps) {
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null)
  const dirty = !!settings && !!savedSettings && JSON.stringify(settings) !== JSON.stringify(savedSettings)
  const save = async () => {
    if (!settings || saving) return
    setSaving(true); setMessage(null)
    try { onSaved(await apiRequest<Settings>('/instance/settings/', { method: 'PATCH', body: JSON.stringify(settings) })); setMessage({ tone: 'good', text: 'Settings saved.' }) }
    catch (caught) { setMessage({ tone: 'bad', text: errorText(caught, 'Settings were not saved.') }) }
    finally { setSaving(false) }
  }
  return { dirty, saving, save, message, clear: () => setMessage(null) }
}

function SaveBar({ dirty, saving, onSave, onReset }: { dirty: boolean; saving: boolean; onSave: () => void; onReset: () => void }) {
  if (!dirty && !saving) return null
  return <div className="cc-savebar" role="region" aria-label="Unsaved changes"><span>You have unsaved changes.</span><Button onClick={onReset} disabled={saving}>Discard</Button><Button variant="primary" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button></div>
}

function ApiSection(props: SettingsProps) {
  const { settings, setSettings, savedSettings, error } = props
  const saver = useSettingsSave(props)
  if (error) return <Notice>{error}</Notice>
  if (!settings) return <Loading what="settings"/>
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings(current => current ? { ...current, [key]: value } : current)
  return <>
    {saver.message && <Notice tone={saver.message.tone} onDismiss={saver.clear}>{saver.message.text}</Notice>}
    <Panel title="API">
      <SettingRow title="External API access" help="Lets outside tools read public posts, Worlds and blogs. The app's own API and federation are not affected."><Switch label="External API access" checked={settings.external_api_enabled} onChange={value => set('external_api_enabled', value)}/></SettingRow>
      <SettingRow title="Public API documentation" help="Shows the API reference at /api/docs/ to anyone."><Switch label="Public API documentation" checked={settings.api_docs_public} onChange={value => set('api_docs_public', value)}/></SettingRow>
      <SettingRow title="OAuth application registration" help="Lets staff register third-party applications."><Switch label="OAuth application registration" checked={settings.third_party_registration_enabled} onChange={value => set('third_party_registration_enabled', value)}/></SettingRow>
      <SettingRow title="Hourly limits per application" help="Each registered application has its own limit."><Link className="cc-button quiet" to="/admin/applications">Manage applications</Link></SettingRow>
    </Panel>
    <Panel title="Maintenance">
      <SettingRow title="Maintenance mode" help="The API answers everyone but staff with a maintenance response. Staff keep full access."><Switch label="Maintenance mode" checked={settings.maintenance_mode} onChange={value => set('maintenance_mode', value)}/></SettingRow>
    </Panel>
    <SaveBar dirty={saver.dirty} saving={saver.saving} onSave={() => void saver.save()} onReset={() => setSettings(() => savedSettings)}/>
  </>
}

function VerificationSection(props: SettingsProps & { reload: number }) {
  const { settings, setSettings, savedSettings, reload } = props
  const saver = useSettingsSave(props)
  const requests = useResource<{ results: ResetRequest[] }>('/control-center/verifications/', reload)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [issued, setIssued] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const decide = async (request: ResetRequest, decision: 'approve' | 'reject') => {
    if (decision === 'approve' && !await confirmDialog({ title: `Approve the reset for @${request.handle}?`, message: 'Whoever receives the link can set a new password and take over the account. Confirm who is asking through another channel first.', confirmLabel: 'Approve reset' })) return
    setBusy(request.id); setError(''); setIssued(null)
    try {
      const reviewed = await apiRequest<{ reset_link?: string }>(`/control-center/verifications/${request.id}/`, { method: 'POST', body: JSON.stringify({ decision }) })
      if (reviewed.reset_link) { setIssued(reviewed.reset_link); setCopied(false) }
      requests.setData(current => ({ results: current.results.filter(item => item.id !== request.id) }))
    } catch (caught) { setError(errorText(caught, 'The request could not be reviewed.')) }
    finally { setBusy(null) }
  }
  return <>
    {saver.message && <Notice tone={saver.message.tone} onDismiss={saver.clear}>{saver.message.text}</Notice>}
    <Panel title="Signup">
      {settings ? <SettingRow title="Require a verified email to sign in" help="New accounts get a verification email and cannot sign in until they confirm it."><Switch label="Require a verified email to sign in" checked={settings.require_email_verification} onChange={value => setSettings(current => current ? { ...current, require_email_verification: value } : current)}/></SettingRow> : <Loading what="settings"/>}
    </Panel>
    <Panel title="Password resets" meta={requests.data ? `${requests.data.results.length} waiting` : undefined} flush>
      <p className="cc-panel-note">The account gets a notification after your decision. With email set up the link is emailed; otherwise it appears here once for you to pass on.</p>
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
      {issued && <div className="cc-secret" role="status">
        <strong>One-time reset link, valid for 24 hours</strong>
        <p>Give it only to the account owner.</p>
        <div className="cc-secret-field"><input readOnly aria-label="Reset link" value={issued} onFocus={event => event.currentTarget.select()}/><Button onClick={() => { void navigator.clipboard?.writeText(issued).then(() => setCopied(true)) }}>{copied ? 'Copied' : 'Copy link'}</Button></div>
        <Button onClick={() => setIssued(null)}>Done</Button>
      </div>}
      {requests.loading ? <Loading what="requests"/> : requests.error ? <Notice>{requests.error}</Notice> : !requests.data?.results.length ? <Empty>No password resets are waiting.</Empty> :
        <ul className="cc-cases">{requests.data.results.map(request => <li key={request.id}>
          <div className="cc-case-main">
            <p className="cc-case-title"><Initial name={request.display_name || request.handle}/><strong>{request.display_name || request.handle}</strong><span className="cc-muted">@{request.handle}</span></p>
            <p className="cc-case-meta"><span className="cc-mono">{request.email}</span> · requested <time dateTime={request.created_at}>{dateTime(request.created_at)}</time></p>
          </div>
          <div className="cc-case-actions"><Button variant="primary" disabled={busy === request.id} onClick={() => void decide(request, 'approve')}>Approve</Button><Button disabled={busy === request.id} onClick={() => void decide(request, 'reject')}>Decline</Button></div>
        </li>)}</ul>}
    </Panel>
    <SaveBar dirty={saver.dirty} saving={saver.saving} onSave={() => void saver.save()} onReset={() => setSettings(() => savedSettings)}/>
  </>
}

/* ------------------------------------------------------------------ roles, federation, applications */

function RolesSection({ reload }: { reload: number }) {
  const roles = useResource<WorldRoles>('/control-center/world-roles/', reload)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const change = async (worldId: number, userId: number, role: 'moderator' | 'member') => {
    setBusy(`${worldId}:${userId}`); setError('')
    try {
      await apiRequest('/control-center/world-roles/', { method: 'PATCH', body: JSON.stringify({ world_id: worldId, user_id: userId, role }) })
      roles.setData(current => ({ results: current.results.map(world => world.world_id === worldId ? { ...world, members: world.members.map(member => member.user_id === userId ? { ...member, role } : member) } : world) }))
    } catch (caught) { setError(errorText(caught, 'The role could not be changed.')) }
    finally { setBusy(null) }
  }
  if (roles.loading) return <Loading what="World roles"/>
  if (roles.error || !roles.data) return <Notice>{roles.error}</Notice>
  if (!roles.data.results.length) return <Panel title="Worlds"><Empty>No Worlds yet.</Empty></Panel>
  return <>
    {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    <div className="cc-grid">{roles.data.results.map(world => <Panel key={world.world_id} title={world.world_name} meta={`${world.members.length} ${world.members.length === 1 ? 'member' : 'members'}`} flush>
      <ul className="cc-rolelist">{world.members.map(member => <li key={member.user_id}>
        <Link to={`/profiles/${member.handle}`}>@{member.handle}</Link>
        {member.user_id === world.owner_id ? <Pill>Owner</Pill> : <select aria-label={`Role for @${member.handle} in ${world.world_name}`} value={member.role} disabled={busy === `${world.world_id}:${member.user_id}`} onChange={event => void change(world.world_id, member.user_id, event.target.value as 'moderator' | 'member')}><option value="member">Member</option><option value="moderator">Moderator</option></select>}
      </li>)}</ul>
    </Panel>)}</div>
  </>
}

function FederationSection({ reload }: { reload: number }) {
  const instances = useResource<RemoteInstance[]>('/control-center/federation/', reload)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState('')
  const toggle = async (instance: RemoteInstance) => {
    if (!instance.is_blocked && !await confirmDialog({ title: `Block ${instance.domain}?`, message: 'Activity from this server is refused until you unblock it.', confirmLabel: 'Block server', danger: true })) return
    setBusy(instance.id); setError('')
    try {
      const updated = await apiRequest<RemoteInstance>(`/control-center/federation/${instance.id}/`, { method: 'PATCH', body: JSON.stringify({ is_blocked: !instance.is_blocked }) })
      instances.setData(current => current.map(item => item.id === updated.id ? updated : item))
    } catch (caught) { setError(errorText(caught, 'The server could not be updated.')) }
    finally { setBusy(null) }
  }
  return <Panel title="Known servers" meta={instances.data ? `${instances.data.length} known · ${instances.data.filter(item => item.is_blocked).length} blocked` : undefined} flush>
    {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    {instances.loading ? <Loading what="servers"/> : instances.error ? <Notice>{instances.error}</Notice> : !instances.data?.length ? <Empty>No other server has connected yet.</Empty> :
      <table className="cc-table">
        <thead><tr><th scope="col">Server</th><th scope="col" className="cc-hide-sm">Software</th><th scope="col" className="cc-hide-sm">Last seen</th><th scope="col">Status</th><th scope="col"><span className="cc-sr">Action</span></th></tr></thead>
        <tbody>{instances.data.map(instance => <tr key={instance.id}>
          <td className="cc-mono"><strong>{instance.domain}</strong></td>
          <td className="cc-hide-sm">{instance.software || 'Unknown'} <span className="cc-muted">{instance.software_version}</span></td>
          <td className="cc-hide-sm cc-num">{instance.last_seen_at ? dateTime(instance.last_seen_at) : 'Never'}</td>
          <td><Pill tone={instance.is_blocked ? 'bad' : 'good'}>{instance.is_blocked ? 'Blocked' : 'Allowed'}</Pill></td>
          <td className="cc-cell-action"><Button variant={instance.is_blocked ? 'quiet' : 'danger'} disabled={busy === instance.id} aria-label={`${instance.is_blocked ? 'Unblock' : 'Block'} ${instance.domain}`} onClick={() => void toggle(instance)}>{instance.is_blocked ? 'Unblock' : 'Block'}</Button></td>
        </tr>)}</tbody>
      </table>}
  </Panel>
}

function ApplicationsSection({ reload, settings }: { reload: number; settings: Settings | null }) {
  const apps = useResource<Page<OAuthApp>>('/oauth/applications/', reload)
  const [form, setForm] = useState({ name: '', redirects: '', rate: 1200 })
  const [drafts, setDrafts] = useState<Record<number, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [secret, setSecret] = useState<{ name: string; client_id: string; client_secret: string } | null>(null)
  const registrationOpen = !!settings?.third_party_registration_enabled
  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.name.trim() || busy) return
    setBusy(true); setError(''); setSecret(null)
    try {
      const created = await apiRequest<OAuthApp & { client_secret: string }>('/oauth/applications/', { method: 'POST', body: JSON.stringify({ name: form.name.trim(), redirect_uris: form.redirects.split('\n').map(uri => uri.trim()).filter(Boolean), scopes: ['read'], rate_limit_per_hour: form.rate }) })
      apps.setData(current => ({ ...current, results: [created, ...current.results] }))
      setSecret({ name: created.name, client_id: created.client_id, client_secret: created.client_secret })
      setForm({ name: '', redirects: '', rate: 1200 })
    } catch (caught) { setError(errorText(caught, 'The application could not be created. Redirect URIs must use HTTPS.')) }
    finally { setBusy(false) }
  }
  const saveLimit = async (app: OAuthApp) => {
    const limit = drafts[app.id]
    if (!Number.isInteger(limit) || limit < 1 || limit > 100000) { setError('Limits must be between 1 and 100,000 requests an hour.'); return }
    setBusy(true); setError('')
    try {
      const updated = await apiRequest<OAuthApp>(`/oauth/applications/${app.id}/`, { method: 'PATCH', body: JSON.stringify({ rate_limit_per_hour: limit }) })
      apps.setData(current => ({ ...current, results: current.results.map(item => item.id === updated.id ? updated : item) }))
      setDrafts(current => { const next = { ...current }; delete next[app.id]; return next })
    } catch (caught) { setError(errorText(caught, 'The limit could not be saved.')) }
    finally { setBusy(false) }
  }
  const revoke = async (app: OAuthApp) => {
    if (!await confirmDialog({ title: `Revoke ${app.name}?`, message: 'Its tokens stop working at once. This cannot be undone; register it again to restore access.', confirmLabel: 'Revoke access', danger: true })) return
    setBusy(true); setError('')
    try {
      const updated = await apiRequest<OAuthApp>(`/oauth/applications/${app.id}/`, { method: 'PATCH', body: JSON.stringify({ is_active: false }) })
      apps.setData(current => ({ ...current, results: current.results.map(item => item.id === updated.id ? updated : item) }))
    } catch (caught) { setError(errorText(caught, 'The application could not be revoked.')) }
    finally { setBusy(false) }
  }
  return <>
    {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    {secret && <div className="cc-secret" role="status">
      <strong>Copy the client secret for {secret.name} now</strong>
      <p>Only its hash is stored, so it cannot be shown again.</p>
      <label>Client ID<input readOnly value={secret.client_id} onFocus={event => event.currentTarget.select()}/></label>
      <label>Client secret<input readOnly value={secret.client_secret} onFocus={event => event.currentTarget.select()}/></label>
      <Button variant="primary" onClick={() => setSecret(null)}>I have saved the secret</Button>
    </div>}
    <div className="cc-split">
      <Panel title="Register an application" meta="Read scope only">
        {!registrationOpen && <p className="cc-panel-note">Registration is closed. <Link to="/admin/api">Open it in API & maintenance</Link>.</p>}
        <form className="cc-form" onSubmit={event => void create(event)}>
          <label>Name<input required maxLength={100} value={form.name} disabled={!registrationOpen} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} placeholder="Reading list sync"/></label>
          <label>Redirect URIs <small>one HTTPS address a line; leave empty for client credentials</small><textarea rows={3} value={form.redirects} disabled={!registrationOpen} onChange={event => setForm(current => ({ ...current, redirects: event.target.value }))}/></label>
          <label>Requests an hour<input type="number" min={1} max={100000} required value={form.rate} disabled={!registrationOpen} onChange={event => setForm(current => ({ ...current, rate: Number(event.target.value) }))}/></label>
          <Button type="submit" variant="primary" disabled={busy || !form.name.trim() || !registrationOpen}>{busy ? 'Registering…' : 'Register application'}</Button>
        </form>
      </Panel>
      <Panel title="Registered" meta={apps.data ? `${apps.data.results.filter(item => item.is_active).length} active` : undefined} flush>
        {apps.loading ? <Loading what="applications"/> : apps.error ? <Notice>{apps.error}</Notice> : !apps.data?.results.length ? <Empty>No applications registered.</Empty> :
          <ul className="cc-cases">{apps.data.results.map(app => { const draft = drafts[app.id] ?? app.rate_limit_per_hour; return <li key={app.id}>
            <div className="cc-case-main">
              <p className="cc-case-title"><strong>{app.name}</strong><Pill tone={app.is_active ? 'good' : 'neutral'}>{app.is_active ? 'Active' : 'Revoked'}</Pill></p>
              <p className="cc-case-meta"><span className="cc-mono">{app.client_id}</span></p>
              <p className="cc-case-meta">Created {shortDate(app.created_at)} · last used {app.last_used_at ? dateTime(app.last_used_at) : 'never'} · scope {app.scopes.join(', ') || 'none'}</p>
            </div>
            {app.is_active && <div className="cc-case-actions">
              <label className="cc-inline-number"><span className="cc-sr">Requests an hour for {app.name}</span><input type="number" min={1} max={100000} value={draft} disabled={busy} onChange={event => setDrafts(current => ({ ...current, [app.id]: Number(event.target.value) }))}/><small>/ hour</small></label>
              {draft !== app.rate_limit_per_hour && <Button disabled={busy} onClick={() => void saveLimit(app)}>Save limit</Button>}
              <Button variant="danger" disabled={busy} onClick={() => void revoke(app)}>Revoke</Button>
            </div>}
          </li> })}</ul>}
      </Panel>
    </div>
  </>
}

/* ------------------------------------------------------------------ operations */

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="cc-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

function StorageSection({ reload }: { reload: number }) {
  const storage = useResource<Storage>('/control-center/storage/', reload)
  if (storage.loading) return <Loading what="storage"/>
  if (storage.error || !storage.data) return <Notice>{storage.error}</Notice>
  const data = storage.data
  const rows: [string, ReactNode][] = [['Provider', data.provider], ['Backend', <span key="value" className="cc-mono">{data.backend}</span>]]
  if (data.bucket) rows.push(['Bucket', <span key="value" className="cc-mono">{data.bucket}</span>])
  if (data.endpoint_host) rows.push(['Endpoint', <span key="value" className="cc-mono">{data.endpoint_host}</span>])
  if (data.region) rows.push(['Region', data.region])
  if (data.credentials_present !== null) rows.push(['Credentials', <Pill key="value" tone={data.credentials_present ? 'good' : 'bad'}>{data.credentials_present ? 'Present' : 'Missing'}</Pill>])
  rows.push(['Checked', dateTime(data.checked_at)])
  return <Panel title="Media storage" meta={<Pill tone={data.configured ? 'good' : 'warn'}>{data.configured ? 'Configured' : 'Needs configuration'}</Pill>}><Facts rows={rows}/></Panel>
}

function HealthSection({ reload }: { reload: number }) {
  const health = useResource<{ status: string; instance: string }>('/health/', reload)
  if (health.loading) return <Loading what="health"/>
  if (health.error || !health.data) return <Notice>{health.error || 'The health check did not answer.'}</Notice>
  const ok = health.data.status === 'ok'
  return <Panel title="Application" meta={<Pill tone={ok ? 'good' : 'bad'}>{ok ? 'Healthy' : health.data.status}</Pill>}><Facts rows={[['Health endpoint', <span key="value" className="cc-mono">/api/v1/health/</span>], ['Status', health.data.status], ['Instance', health.data.instance]]}/></Panel>
}

function AuditSection({ reload }: { reload: number }) {
  const events = useResource<AuditEvent[]>('/control-center/audit-events/?limit=100', reload)
  const [query, setQuery] = useState('')
  const visible = (events.data ?? []).filter(event => !query.trim() || `${event.action} ${event.actor ?? ''} ${event.target_type} ${event.target_id}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <Panel title="Recent actions" meta={events.data ? `${events.data.length} shown` : undefined} flush actions={<label className="cc-search"><Search size={15}/><input type="search" aria-label="Filter audit log" placeholder="Filter by action or person" value={query} onChange={event => setQuery(event.target.value)}/></label>}>
    {events.loading ? <Loading what="audit log"/> : events.error ? <Notice>{events.error}</Notice> : visible.length === 0 ? <Empty>{query ? 'Nothing matches that filter.' : 'No administrative actions yet.'}</Empty> :
      <table className="cc-table">
        <thead><tr><th scope="col">Action</th><th scope="col">By</th><th scope="col" className="cc-hide-sm">Target</th><th scope="col" className="cc-hide-sm">When</th></tr></thead>
        <tbody>{visible.map(event => <tr key={event.id}>
          <td className="cc-mono">{event.action}</td>
          <td>{event.actor ? <Link to={`/profiles/${event.actor}`}>@{event.actor}</Link> : <span className="cc-muted">System</span>}</td>
          <td className="cc-hide-sm">{humanize(event.target_type)} <span className="cc-muted">{event.target_id}</span></td>
          <td className="cc-hide-sm cc-num"><time dateTime={event.created_at}>{dateTime(event.created_at)}</time></td>
        </tr>)}</tbody>
      </table>}
  </Panel>
}
