import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Bell, Bookmark, Compass, Feather, Globe2, Hash, Heart, Home, Image, Layers3, LogOut, MessageCircle, MessageSquareText, Menu, Moon, Plus, Search, Shield, Sun, WandSparkles, X } from './components/icons'
import { ElsewhereMark } from './components/ElsewhereMark'
import { PostBody } from './components/Markdown'
import { PostOwnerMenu } from './components/PostOwnerMenu'
import { RecommendationMenu } from './components/RecommendationMenu'
import { QuotedPost, RepostButton, RepostedBy } from './components/Reposts'
import { displayedPost, patchPosts, type SharedPost } from './lib/reposts'
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useDismiss } from './lib/useDismiss'
import { MomentsPage } from './Moments'
import { StoriesPage } from './Stories'
import { AnswersPage, AppealPage, BlogsPage, DiscussionsPage, ExplorePage, MessagesPage, NotFoundPage, PostDetailPage, ProfilePage, ProfilePageEditor, PublicStudioPagePage, PublicStudioSitePage, WelcomePage, WorldsPage } from './Experiences'
import { PublicArticlePage, PublicBlogPage, StudioPage } from './Studio'
import { DiscussionDetailPage, QuestionDetailPage } from './Threads'
import { WorldPage } from './WorldPage'
import { ControlCenter } from './admin/ControlCenter'
import { ProfileDesignerPage } from './ProfileDesigner'
import { SafetyCenter } from './SafetyCenter'
import { NotificationCenter } from './NotificationCenter'
import { apiRequest, apiRequestAllPages, confirmPasswordReset, registerAccount, restoreSession, signIn, signOut as endSession, verifyEmail, type APIError, type CurrentUser } from './lib/api'
import './App.css'
import './experiences.css'

const navigation = [
  { label: 'Home', path: '/', icon: Home },
  { label: 'Moments', path: '/moments', icon: Image },
  { label: 'Stories', path: '/stories', icon: WandSparkles },
  { label: 'Messages', path: '/messages', icon: MessageCircle },
  { label: 'Worlds', path: '/worlds', icon: Globe2 },
  { label: 'Discussions', path: '/discussions', icon: MessageSquareText },
  { label: 'Answers', path: '/answers', icon: Hash },
  { label: 'Blogs', path: '/blogs', icon: Feather },
  { label: 'Explore', path: '/explore', icon: Compass },
  { label: 'Studio', path: '/studio', icon: Layers3 },
]

type FeedPost = SharedPost
type Paginated<T> = { count: number; next: string | null; previous: string | null; results: T[] }
type NotificationItem = { id: number; kind: string; message: string; actor: { handle: string; display_name: string } | null; target_type: string; target_id: string; read_at: string | null; created_at: string }

/** Where a notification leads on the web, or null when it has no page (mark-read only). */
function notificationPath(item: NotificationItem): string | null {
  const id = item.target_id
  if (item.target_type === 'world' && /^[\w-]+$/.test(id)) return `/worlds/${id}`
  if (item.target_type === 'profile' && item.actor) return `/profiles/${item.actor.handle}`
  if (!/^\d+$/.test(id)) return null
  if (item.target_type === 'post') return `/posts/${id}`
  if (item.target_type === 'discussion') return `/discussions/${id}`
  if (item.target_type === 'question') return `/answers/${id}`
  if (item.target_type === 'conversation') return '/messages'
  return null
}

const shortcutHint = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K'

function App() {
  const navigate = useNavigate()
  const location = useLocation()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const notificationButtonRef = useRef<HTMLButtonElement>(null)
  const notificationPopoverRef = useRef<HTMLDivElement>(null)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (localStorage.getItem('elsewhere-theme') as 'light' | 'dark') || 'dark')
  const [anonymousAnimations, setAnonymousAnimations] = useState(() => localStorage.getItem('elsewhere-animations') !== 'off')
  const [query, setQuery] = useState('')
  const [composerOpen, setComposerOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [posts, setPosts] = useState<FeedPost[]>([])
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [loadedFeedMode, setLoadedFeedMode] = useState('')
  const [loadedFeedUserId, setLoadedFeedUserId] = useState<number | null>(null)
  const [feedErrorState, setFeedErrorState] = useState<{ mode: 'for-you' | 'following'; userId: number | null; message: string } | null>(null)
  const [actionError, setActionError] = useState('')
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [feedMode, setFeedMode] = useState<'for-you' | 'following'>('for-you')
  const [quoteTarget, setQuoteTarget] = useState<FeedPost | null>(null)
  useDismiss(notificationsOpen, () => setNotificationsOpen(false), [notificationButtonRef, notificationPopoverRef])
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || !searchInputRef.current) return
      event.preventDefault()
      searchInputRef.current.focus()
      searchInputRef.current.select()
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])
  // On Home the box filters the feed as you type; anywhere else Enter hands the query to Explore.
  const submitGlobalSearch = () => {
    const text = query.trim()
    if (!text || location.pathname === '/') return
    navigate(`/explore?q=${encodeURIComponent(text)}`)
    setQuery('')
  }
  const loading = loadedFeedMode !== feedMode || loadedFeedUserId !== (currentUser?.id ?? null)
  const feedError = feedErrorState?.mode === feedMode && feedErrorState.userId === (currentUser?.id ?? null) ? feedErrorState.message : ''

  const loadPosts = async (timeline: 'for-you' | 'following' = feedMode) => {
    const userId = currentUser?.id ?? null
    setLoadedFeedMode('')
    setFeedErrorState(null)
    try {
      setPosts(await apiRequestAllPages<FeedPost>(`/posts/feed/?timeline=${timeline}`, 4))
    } catch {
      setFeedErrorState({ mode: timeline, userId, message: 'Posts could not be loaded. Check your connection and try again.' })
    } finally {
      setLoadedFeedMode(timeline)
      setLoadedFeedUserId(userId)
    }
  }

  useEffect(() => {
    let active = true
    const userId = currentUser?.id ?? null
    apiRequestAllPages<FeedPost>(`/posts/feed/?timeline=${feedMode}`, 4).then(results => {
      if (active) setPosts(results)
    }).catch(() => {
      if (active) setFeedErrorState({ mode: feedMode, userId, message: 'Posts could not be loaded. Check your connection and try again.' })
    }).finally(() => {
      if (active) { setLoadedFeedMode(feedMode); setLoadedFeedUserId(userId) }
    })
    return () => { active = false }
  }, [feedMode, currentUser?.id])

  useEffect(() => {
    let active = true
    if (!currentUser) return () => { active = false }
    const refreshNotifications = () => apiRequest<Paginated<NotificationItem>>('/notifications/').then(result => { if (active) setNotifications(result.results) }).catch(() => { if (active) setNotifications([]) })
    void refreshNotifications()
    const interval = window.setInterval(() => { void refreshNotifications() }, 30000)
    return () => { active = false; window.clearInterval(interval) }
  }, [currentUser])

  const markNotificationRead = async (item: NotificationItem) => {
    if (item.read_at) return
    try {
      const updated = await apiRequest<NotificationItem>(`/notifications/${item.id}/read/`, { method: 'POST' })
      setNotifications(current => current.map(notification => notification.id === item.id ? updated : notification))
    } catch { setActionError('Notification could not be marked as read.') }
  }
  const markAllNotificationsRead = async () => {
    try {
      await apiRequest('/notifications/read_all/', { method: 'POST' })
      const readAt = new Date().toISOString()
      setNotifications(current => current.map(item => ({ ...item, read_at: item.read_at || readAt })))
    } catch { setActionError('Notifications could not be marked as read.') }
  }

  // useNavigate() changes identity on every route change; keep it in a ref so the session is restored once, not on each navigation.
  const navigateRef = useRef(navigate)
  useEffect(() => { navigateRef.current = navigate }, [navigate])
  useEffect(() => {
    let active = true
    restoreSession().then(user => { if (active) { setCurrentUser(user); setSessionReady(true); if (user && !user.onboarding_completed) navigateRef.current('/welcome', { replace: true }) } }).catch(() => { if (active) { setCurrentUser(null); setSessionReady(true) } })
    return () => { active = false }
  }, [])

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light'
    setTheme(next)
    localStorage.setItem('elsewhere-theme', next)
  }

  const animationsEnabled = currentUser ? currentUser.animations_enabled : anonymousAnimations

  const updateAnonymousAnimations = (enabled: boolean) => {
    setAnonymousAnimations(enabled)
    localStorage.setItem('elsewhere-animations', enabled ? 'on' : 'off')
  }

  const updateAnimations = async (enabled: boolean) => {
    if (!currentUser) { updateAnonymousAnimations(enabled); return }
    try { const updated = await apiRequest<CurrentUser>('/auth/me/', { method: 'PATCH', body: JSON.stringify({ animations_enabled: enabled }) }); setCurrentUser(updated) }
    catch { setActionError('Animation preference could not be saved.') }
  }

  const publishDraft = async () => {
    if (!draft.trim() || !currentUser || submitting) return
    setSubmitting(true)
    setActionError('')
    try {
      await apiRequest<FeedPost>('/posts/', { method: 'POST', body: JSON.stringify({ body: draft.trim(), visibility: 'public', ...(quoteTarget ? { repost_of: quoteTarget.id } : {}) }) })
      setDraft('')
      setQuoteTarget(null)
      setComposerOpen(false)
      await loadPosts()
    } catch (error) {
      setActionError((error as APIError).message || 'Your post could not be published.')
    } finally {
      setSubmitting(false)
    }
  }

  const togglePostAction = async (post: FeedPost, action: 'like' | 'bookmark') => {
    if (!currentUser) { navigate('/login'); return }
    try {
      if (action === 'like') {
        const result = await apiRequest<{ liked: boolean; like_count: number }>(`/posts/${post.id}/like/`, { method: 'POST' })
        setPosts(items => patchPosts(items, post.id, { liked: result.liked, like_count: result.like_count }))
      } else if (post.bookmarked) {
        await apiRequest<void>(`/posts/${post.id}/unbookmark/`, { method: 'DELETE' })
        setPosts(items => patchPosts(items, post.id, { bookmarked: false }))
      } else {
        await apiRequest(`/posts/${post.id}/bookmark/`, { method: 'POST' })
        setPosts(items => patchPosts(items, post.id, { bookmarked: true }))
      }
    } catch {
      setActionError('That action could not be saved. Please try again.')
    }
  }

  const repostPost = async (post: FeedPost) => {
    if (!currentUser) { navigate('/login'); return }
    try {
      const result = await apiRequest<{ id: number; reposted: boolean; repost_count: number }>(`/posts/${post.id}/repost/`, { method: 'POST' })
      setPosts(items => {
        const patched = patchPosts(items, result.id, { reposted: result.reposted, repost_count: result.repost_count })
        // Undoing a repost removes your own repost card from the feed.
        return result.reposted ? patched : patched.filter(item => !(item.author.id === currentUser.id && !item.body && item.repost_of === result.id))
      })
    } catch (error) {
      setActionError((error as APIError).message || 'The repost could not be saved.')
    }
  }

  // Other pages start a quote with /?quote=<id>; load that post into the composer.
  useEffect(() => {
    const quoteId = new URLSearchParams(location.search).get('quote')
    if (location.pathname !== '/' || !quoteId || !currentUser) return
    let active = true
    apiRequest<FeedPost>(`/posts/${encodeURIComponent(quoteId)}/`).then(post => {
      if (!active) return
      setQuoteTarget(post)
      setComposerOpen(true)
      navigate('/', { replace: true })
    }).catch(() => { if (active) setActionError('That post can no longer be quoted.') })
    return () => { active = false }
  }, [location.pathname, location.search, currentUser, navigate])

  const quotePost = (post: FeedPost) => {
    if (!currentUser) { navigate('/login'); return }
    setQuoteTarget(post)
    setComposerOpen(true)
    if (location.pathname !== '/') navigate('/')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const updatePost = async (post: FeedPost, changes: { body?: string; visibility?: FeedPost['visibility'] }) => {
    const updated = await apiRequest<FeedPost>(`/posts/${post.id}/`, { method: 'PATCH', body: JSON.stringify(changes) })
    setPosts(items => patchPosts(items, post.id, updated))
  }

  const deletePost = async (post: FeedPost) => {
    await apiRequest<void>(`/posts/${post.id}/`, { method: 'DELETE' })
    // Plain reposts of a deleted post go with it; quotes stay and show the original as unavailable.
    setPosts(items => items.filter(item => item.id !== post.id && !(item.repost_of === post.id && !item.body)).map(item => item.repost_of === post.id ? { ...item, reposted_post: { id: post.id, unavailable: true as const } } : item))
  }

  const handleSignIn = async (email: string, password: string) => {
    await signIn(email, password)
    const user = await apiRequest<CurrentUser>('/auth/me/')
    setCurrentUser(user)
    setActionError('')
    navigate(user.onboarding_completed ? '/' : '/welcome', { replace: true })
  }

  const signOut = async () => {
    try { await endSession() } finally { setCurrentUser(null); setNotifications([]); setFeedMode('for-you'); await loadPosts('for-you'); navigate('/') }
  }

  return <Routes>
    <Route path="/admin/*" element={!sessionReady ? <div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}><p className="welcome-loading" role="status">Loading account…</p></div> : currentUser?.is_staff ? <div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}><ControlCenter/></div> : <Navigate to="/" replace/>} />
    <Route path="/studio/designer" element={<div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}>{!sessionReady ? <p className="welcome-loading" role="status">Loading account…</p> : currentUser ? <ProfileDesignerPage handle={currentUser.handle}/> : <Navigate to="/login" replace/>}</div>} />
    <Route path="/studio/page" element={<div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}>{!sessionReady ? <p className="welcome-loading" role="status">Loading account…</p> : currentUser ? <ProfilePageEditor authenticated handle={currentUser.handle}/> : <Navigate to="/login" replace/>}</div>} />
    <Route path="/sites/:handle" element={<div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}><PublicStudioSitePage /></div>} />
    <Route path="/login" element={<div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}>{!sessionReady ? <p className="welcome-loading" role="status">Loading account…</p> : currentUser ? <Navigate to="/" replace/> : <LoginPage onSignIn={handleSignIn}/>}</div>} />
    <Route path="/signup" element={<div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}><SignUpPage /></div>} />
    <Route path="/welcome" element={<div className="theme-root" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}>{!sessionReady ? <p className="welcome-loading" role="status">Loading account…</p> : currentUser ? currentUser.onboarding_completed ? <Navigate to="/" replace/> : <WelcomePage user={currentUser} onComplete={user => { setCurrentUser(user); navigate('/', { replace: true }) }} /> : <div className="welcome-loading"><h1>Sign in to continue</h1><p>Your account setup is waiting for you.</p><button className="welcome-primary" type="button" onClick={() => navigate('/')}>Back to Elsewhere</button></div>}</div>} />
    <Route path="*" element={<div className="app-shell" data-theme={theme} data-animations={animationsEnabled ? 'on' : 'off'}>
      <aside className="left-rail">
        <Link className="wordmark" to="/" aria-label="Elsewhere home"><ElsewhereMark/><span>elsewhere</span></Link>
        <div className="instance-switcher"><span className="instance-avatar">e.</span><span className="instance-copy"><strong>Elsewhere</strong><small>Current instance</small></span></div>
        <div className="rail-label">Navigation</div>
        <nav className="primary-nav" aria-label="Main navigation">{navigation.map(({ label, path, icon: Icon }) => <NavLink key={path} to={path} end={path === '/'} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></NavLink>)}</nav>
        <div className="rail-bottom">{currentUser?.is_staff && <Link className="rail-action" to="/admin"><Shield size={16}/><span>Control Center</span></Link>}<button className="rail-action" type="button" onClick={toggleTheme}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}<span>{theme === 'light' ? 'Dark appearance' : 'Light appearance'}</span></button>{!currentUser && <button className="rail-action" type="button" onClick={() => updateAnonymousAnimations(!anonymousAnimations)}><span>{anonymousAnimations ? 'Disable animations' : 'Enable animations'}</span></button>}<div className="profile-switcher">{currentUser ? <><span className="avatar avatar-you">{(currentUser.display_name || currentUser.handle).slice(0,1).toUpperCase()}</span><span className="profile-copy"><strong>{currentUser.display_name || currentUser.handle}</strong><small>@{currentUser.handle}</small><Link className="text-link" to="/settings/account">Account settings</Link></span><button className="icon-button" type="button" aria-label="Sign out" onClick={() => void signOut()}><LogOut size={16}/></button></> : <div className="auth-rail-links"><button className="rail-action" type="button" onClick={() => navigate('/login')}>Sign in</button><Link className="rail-action" to="/signup">Create account</Link></div>}</div></div>
      </aside>
      <main className="main-column">
        <header className="topbar"><div className="mobile-brand"><ElsewhereMark/> elsewhere</div><button className="mobile-menu-toggle icon-button" type="button" aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(open => !open)}>{mobileMenuOpen ? <X size={20}/> : <Menu size={20}/>}</button><label className="search-box"><Search size={17} /><input ref={searchInputRef} type="search" enterKeyHint="search" aria-label="Search Elsewhere" aria-keyshortcuts="Control+K Meta+K" placeholder="Search people, worlds, and posts" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') submitGlobalSearch() }} /><kbd aria-hidden="true">{shortcutHint}</kbd></label><div className="topbar-actions"><button ref={notificationButtonRef} className="icon-button notification-button" type="button" aria-label={`Notifications${notifications.some(item => !item.read_at) ? `, ${notifications.filter(item => !item.read_at).length} unread` : ''}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(open => !open)}><Bell size={19} />{notifications.some(item => !item.read_at) && <span className="notification-count">{notifications.filter(item => !item.read_at).length}</span>}</button><button className="write-button" type="button" onClick={() => { if (!currentUser) navigate('/login'); else { navigate('/'); setComposerOpen(true) } }}><Plus size={17} /><span>Write</span></button></div>{notificationsOpen && <div className="notification-popover" ref={notificationPopoverRef}><div className="notification-popover-title"><strong>Notifications</strong>{notifications.some(item => !item.read_at) && <button type="button" className="toolbar-link" onClick={() => void markAllNotificationsRead()}>Mark all read</button>}</div>{!currentUser ? <div className="notification-empty"><Bell size={19} /><strong>Sign in to see notifications</strong></div> : notifications.length === 0 ? <div className="notification-empty"><Bell size={19} /><strong>No notifications yet</strong></div> : <div className="notification-list">{notifications.map(item => item.target_type === 'password_reset_approved' ? <Link key={item.id} to={`/reset-password/request/${item.target_id}`} className={`notification-item${item.read_at ? '' : ' unread'}`} onClick={() => { void markNotificationRead(item); setNotificationsOpen(false) }}><span className="notification-item-mark"/><span><strong>{item.message}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span></Link> : item.kind === 'moderation' && item.target_type === 'report' ? <Link key={item.id} to={`/appeals/${item.target_id}`} className={`notification-item${item.read_at ? '' : ' unread'}`} onClick={() => void markNotificationRead(item)}><span className="notification-item-mark"/><span><strong>{item.message}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span></Link> : notificationPath(item) ? <Link key={item.id} to={notificationPath(item) as string} className={`notification-item${item.read_at ? '' : ' unread'}`} onClick={() => { void markNotificationRead(item); setNotificationsOpen(false) }}><span className="notification-item-mark"/><span><strong>{item.message}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span></Link>: <button key={item.id} type="button" className={`notification-item${item.read_at ? '' : ' unread'}`} onClick={() => void markNotificationRead(item)}><span className="notification-item-mark"/><span><strong>{item.message}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span></button>)}</div>}<Link className="notification-view-all" to="/notifications" onClick={() => setNotificationsOpen(false)}>View all notifications</Link></div>}</header>
        {mobileMenuOpen && <><button className="mobile-menu-backdrop" type="button" aria-label="Close navigation menu" onClick={() => setMobileMenuOpen(false)}/><aside className="mobile-menu-panel" aria-label="Mobile menu"><div className="mobile-menu-heading"><strong>Navigation</strong><button className="icon-button" type="button" aria-label="Close menu" onClick={() => setMobileMenuOpen(false)}><X size={18}/></button></div><nav>{navigation.map(({ label, path, icon: Icon }) => <NavLink key={path} to={path} end={path === '/'} onClick={() => setMobileMenuOpen(false)} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}><Icon size={18}/><span>{label}</span></NavLink>)}</nav><div className="mobile-menu-footer">{currentUser?.is_staff && <Link className="rail-action" to="/admin" onClick={() => setMobileMenuOpen(false)}><Shield size={16}/>Control Center</Link>}<button className="rail-action" type="button" onClick={toggleTheme}>{theme === 'light' ? <Moon size={17}/> : <Sun size={17}/>} {theme === 'light' ? 'Dark appearance' : 'Light appearance'}</button>{!currentUser && <button className="rail-action" type="button" onClick={() => updateAnonymousAnimations(!anonymousAnimations)}>{anonymousAnimations ? 'Disable animations' : 'Enable animations'}</button>}{currentUser ? <Link className="rail-action" to="/settings/account" onClick={() => setMobileMenuOpen(false)}>Account settings</Link> : <button className="rail-action" type="button" onClick={() => { setMobileMenuOpen(false); navigate('/login') }}>Sign in</button>}</div></aside></>}
        <nav className="mobile-nav" aria-label="Mobile navigation">{navigation.filter(item => item.path !== '/stories').slice(0, 5).map(({ label, path, icon: Icon }) => <NavLink key={path} to={path} end={path === '/'} aria-label={label} className={({ isActive }) => isActive ? 'mobile-nav-link active' : 'mobile-nav-link'}><Icon size={19} /></NavLink>)}</nav>
        <Routes>
          <Route path="/" element={<HomePage posts={posts.filter(post => `${post.author.handle} ${post.author.display_name} ${post.body}`.toLowerCase().includes(query.toLowerCase()))} loading={loading} error={feedError} feedMode={feedMode} currentHandle={currentUser?.handle ?? ''} currentUserId={currentUser?.id ?? null} composerOpen={composerOpen} draft={draft} submitting={submitting} actionError={actionError} onDraftChange={setDraft} onPublish={() => void publishDraft()} onCloseCompose={() => { setQuoteTarget(null);  setComposerOpen(false); setActionError('') }} onSearch={setQuery} onFeedModeChange={mode => { if (mode === 'following' && !currentUser) { navigate('/login'); return } setFeedMode(mode) }} onRetry={() => void loadPosts()} onLike={post => void togglePostAction(post, 'like')} onBookmark={post => void togglePostAction(post, 'bookmark')} onUpdatePost={updatePost} onDeletePost={deletePost} onCompose={() => currentUser ? setComposerOpen(true) : navigate('/login')}  onRepost={post => { void repostPost(post) }} onQuote={quotePost} quoteTarget={quoteTarget} onClearQuote={() => setQuoteTarget(null)}/>} />
          <Route path="/moments" element={<MomentsPage authenticated={!!currentUser} viewer={currentUser} />} />
          <Route path="/stories" element={<StoriesPage authenticated={!!currentUser} viewer={currentUser} />} />
          <Route path="/messages" element={<MessagesPage authenticated={!!currentUser} currentUserId={currentUser?.id ?? null} />} />
          <Route path="/worlds" element={<WorldsPage userId={currentUser?.id ?? null} />} />
          <Route path="/worlds/:slug" element={<WorldPage userId={currentUser?.id ?? null}/>} />
          <Route path="/discussions" element={<DiscussionsPage authenticated={!!currentUser} userId={currentUser?.id ?? null} />} />
          <Route path="/discussions/:id" element={<DiscussionDetailPage authenticated={!!currentUser} />} />
          <Route path="/answers" element={<AnswersPage authenticated={!!currentUser} userId={currentUser?.id ?? null} />} />
          <Route path="/answers/:id" element={<QuestionDetailPage authenticated={!!currentUser} userId={currentUser?.id ?? null} />} />
          <Route path="/blogs" element={<BlogsPage authenticated={!!currentUser} />} />
          <Route path="/blogs/:handle/:slug" element={<PublicBlogPage />} />
          <Route path="/blogs/:handle/:slug/:article" element={<PublicArticlePage viewer={currentUser}/>} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/profiles/:handle" element={<ProfilePage viewerId={currentUser?.id ?? null} />} />
          <Route path="/studio/pages/:handle/:slug" element={<PublicStudioPagePage/>} />
          <Route path="/posts/:postId" element={<PostDetailPage authenticated={!!currentUser} viewerId={currentUser?.id ?? null} onRequireAuth={() => navigate('/login')} />} />
          <Route path="/appeals/:reportId" element={<AppealPage authenticated={!!currentUser} />} />
          <Route path="/settings/account" element={currentUser ? <AccountSettingsPage user={currentUser} onUpdated={setCurrentUser}/> : <div className="page-content"><h1>Sign in required</h1></div>} />
          <Route path="/settings/safety" element={currentUser ? <SafetyCenter/> : <Navigate to="/login" replace/>} />
          <Route path="/notifications" element={currentUser ? <NotificationCenter user={currentUser} onUserUpdated={setCurrentUser}/> : <Navigate to="/login" replace/>} />
          <Route path="/verify-email" element={<AccountActionPage action="verify"/>} />
          <Route path="/reset-password" element={<AccountActionPage action="reset"/>} />
          <Route path="/reset-password/request/:requestId" element={<AccountActionPage action="reset"/>} />
          <Route path="/studio" element={<StudioPage authenticated={currentUser !== null} user={currentUser} theme={theme} onThemeChange={next => { setTheme(next); localStorage.setItem('elsewhere-theme', next) }} animationsEnabled={animationsEnabled} onAnimationsChange={enabled => void updateAnimations(enabled)} onUserUpdated={setCurrentUser} />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      {actionError && !composerOpen && <div className="app-error" role="alert">{actionError}<button type="button" onClick={() => setActionError('')} aria-label="Dismiss"><X size={14}/></button></div>}
    </div>} />
  </Routes>
}

function SignUpPage() {
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', username: '', handle: '', display_name: '', password: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [verificationRequired, setVerificationRequired] = useState(false)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return
    setBusy(true); setError('')
    try { const result = await registerAccount(form); setVerificationRequired(result.email_verification_required); setSuccess(true) }
    catch (caught) { const details = (caught as APIError).details as { detail?: string; [key: string]: unknown } | null; setError(details?.detail || Object.entries(details || {}).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`).join(' · ') || 'Account creation failed. Check your details and try again.') }
    finally { setBusy(false) }
  }
  return <AuthLayout><header className="experience-intro compact-page-heading"><h1>Create your account</h1></header>{success ? <div className="signup-success"><h2>{verificationRequired ? 'Check your email' : 'Your account is ready'}</h2><p>{verificationRequired ? 'Your account has been created. Follow the verification link we sent you before signing in.' : 'Your Elsewhere account has been created. You can sign in now.'}</p><button className="toolbar-link" type="button" onClick={() => navigate('/login')}>Continue to sign in</button></div> : <form className="account-form creation-form" onSubmit={event => void submit(event)}><p>Make a place for yourself on this instance.</p><label>Email address<input type="email" autoComplete="email" required value={form.email} onChange={event => setForm(current => ({ ...current, email: event.target.value }))}/></label><label>Username<input autoComplete="username" required value={form.username} onChange={event => setForm(current => ({ ...current, username: event.target.value }))}/></label><label>Handle<input autoComplete="nickname" required maxLength={30} pattern="[A-Za-z0-9_-]+" value={form.handle} onChange={event => setForm(current => ({ ...current, handle: event.target.value }))}/><small>Letters, numbers, underscores and hyphens.</small></label><label>Display name<input maxLength={80} value={form.display_name} onChange={event => setForm(current => ({ ...current, display_name: event.target.value }))}/></label><label>Password<input type="password" autoComplete="new-password" minLength={10} required value={form.password} onChange={event => setForm(current => ({ ...current, password: event.target.value }))}/><small>At least 10 characters; server password rules also apply.</small></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="write-button" type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button><p>Already have an account? <Link to="/login">Sign in.</Link></p></form>}</AuthLayout>
}

function HomePage({ posts, loading, error, feedMode, currentHandle, currentUserId, composerOpen, draft, submitting, actionError, onDraftChange, onPublish, onCloseCompose, onSearch, onFeedModeChange, onRetry, onLike, onBookmark, onUpdatePost, onDeletePost, onCompose, onRepost, onQuote, quoteTarget, onClearQuote }: { posts: FeedPost[]; loading: boolean; error: string; feedMode: 'for-you' | 'following'; currentHandle: string; currentUserId: number | null; composerOpen: boolean; draft: string; submitting: boolean; actionError: string; onDraftChange: (draft: string) => void; onPublish: () => void; onCloseCompose: () => void; onSearch: (query: string) => void; onFeedModeChange: (mode: 'for-you' | 'following') => void; onRetry: () => void; onLike: (post: FeedPost) => void; onBookmark: (post: FeedPost) => void; onUpdatePost: (post: FeedPost, changes: { body?: string; visibility?: FeedPost['visibility'] }) => Promise<void>; onDeletePost: (post: FeedPost) => Promise<void>; onCompose: () => void; onRepost: (post: FeedPost) => void; onQuote: (post: FeedPost) => void; quoteTarget: FeedPost | null; onClearQuote: () => void }) {
  const navigate = useNavigate()
  const [openPostMenu, setOpenPostMenu] = useState<number | null>(null)
  const [editingPost, setEditingPost] = useState<number | null>(null)
  const [editBody, setEditBody] = useState('')
  const [postActionBusy, setPostActionBusy] = useState<number | null>(null)
  const [postFeedback, setPostFeedback] = useState<{ id: number | null; message: string }>({ id: null, message: '' })
  const [hiddenRecommendationPosts, setHiddenRecommendationPosts] = useState<number[]>([])
  const [hiddenRecommendationAuthors, setHiddenRecommendationAuthors] = useState<number[]>([])
  const [mutedRecommendationTopics, setMutedRecommendationTopics] = useState<string[]>([])
  const [recommendationUndo, setRecommendationUndo] = useState<{ id: number; kind: string } | null>(null)
  const setPostActionError = (message: string, id: number | null = null) => setPostFeedback({ id, message })
  const applyRecommendationFeedback = (kind: string, id: number, postId: number, authorId: number, topic?: string) => {
    if (kind === 'not_interested') setHiddenRecommendationPosts(items => [...items, postId])
    if (kind === 'hide_author') setHiddenRecommendationAuthors(items => [...items, authorId])
    if (kind === 'mute_topic' && topic) setMutedRecommendationTopics(items => [...items, topic])
    setRecommendationUndo({ id, kind })
  }
  const undoRecommendationFeedback = async () => {
    if (!recommendationUndo) return
    try {
      await apiRequest(`/recommendation-controls/${recommendationUndo.id}/`, { method: 'DELETE' })
      setHiddenRecommendationPosts([]); setHiddenRecommendationAuthors([]); setMutedRecommendationTopics([]); setRecommendationUndo(null); onRetry()
    } catch { setPostActionError('That recommendation change could not be undone.') }
  }
  const [people, setPeople] = useState<{ handle: string; display_name: string; bio: string; avatar: string | null }[]>([])
  const [worlds, setWorlds] = useState<{ slug: string; name: string; description: string }[]>([])
  const trends = useMemo(() => {
    const counts = new Map<string, number>()
    posts.forEach(post => { for (const match of post.body.matchAll(/#([\p{L}\p{N}_-]{2,})/gu)) { const topic = match[1].toLowerCase(); counts.set(topic, (counts.get(topic) || 0) + 1) } })
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  }, [posts])
  useEffect(() => {
    let active = true
    Promise.all([
      apiRequest<Paginated<{ handle: string; display_name: string; bio: string; avatar: string | null }>>('/profiles/'),
      apiRequest<Paginated<{ slug: string; name: string; description: string }>>('/worlds/'),
    ]).then(([profiles, availableWorlds]) => {
      if (active) { setPeople(profiles.results.filter(person => person.handle !== currentHandle).slice(0, 4)); setWorlds(availableWorlds.results.slice(0, 3)) }
    }).catch(() => { if (active) { setPeople([]); setWorlds([]) } })
    return () => { active = false }
  }, [currentHandle])
  const visiblePosts = posts.filter(entry => {
    const { shown } = displayedPost(entry)
    return !hiddenRecommendationPosts.includes(shown.id)
      && !hiddenRecommendationAuthors.includes(shown.author.id)
      && !mutedRecommendationTopics.some(topic => shown.body.toLocaleLowerCase().includes(topic))
  })
  return <div className="home-layout page-content home-page">
    <section className="home-feed-column">
      <header className="home-feed-heading"><h1>Home</h1></header>
      <div className="home-timeline-tabs" role="tablist" aria-label="Feed timeline">
        <button type="button" role="tab" aria-selected={feedMode === 'for-you'} className={feedMode === 'for-you' ? 'selected' : ''} onClick={() => onFeedModeChange('for-you')}>For you</button>
        <button type="button" role="tab" aria-selected={feedMode === 'following'} className={feedMode === 'following' ? 'selected' : ''} onClick={() => onFeedModeChange('following')}>Following</button>
      </div>
      {composerOpen ? <form className="home-composer" onSubmit={event => { event.preventDefault(); onPublish() }}><span className="home-composer-avatar">{currentHandle.slice(0, 1).toUpperCase() || 'Y'}</span><div className="home-composer-fields"><textarea autoFocus aria-label="Write a post" rows={3} maxLength={5000} value={draft} onChange={event => onDraftChange(event.target.value)} placeholder={quoteTarget ? 'Add your comment…' : 'What’s happening?'}/>{quoteTarget && <div className="composer-quote"><QuotedPost post={quoteTarget} linked={false}/><button type="button" className="composer-quote-remove" onClick={onClearQuote} aria-label="Remove quoted post">Remove</button></div>}<div className="home-composer-footer"><span>{quoteTarget ? 'Quote post' : 'Public post'} <span aria-hidden="true">·</span> Markdown supported <span aria-hidden="true">·</span> {draft.length}/5000</span><div><button type="button" className="home-composer-cancel" onClick={onCloseCompose}>Cancel</button><button type="submit" className="home-publish-button" disabled={!draft.trim() || submitting}>{submitting ? 'Publishing…' : 'Publish'}</button></div></div>{actionError && <p className="form-error" role="alert">{actionError}</p>}</div></form> : <button className="quick-compose" type="button" onClick={onCompose}><span className="avatar avatar-you">{currentHandle.slice(0, 1).toUpperCase() || '+'}</span><span>What’s happening?</span><span className="compose-plus"><Plus size={17}/></span></button>}
      {loading && <div className="feed-state" role="status">Loading posts…</div>}
      {error && <div className="feed-state feed-error" role="alert">{error}<button type="button" onClick={onRetry}>Retry</button></div>}
      {!loading && !error && visiblePosts.length === 0 && <div className="feed-state"><h2>{feedMode === 'following' ? 'Your timeline is quiet' : 'No recommendations yet'}</h2><p>{feedMode === 'following' ? 'Follow people to see their posts here.' : 'Like and save posts to help Elsewhere learn what you enjoy.'}</p><Link to="/explore">Find people and Pages <ArrowUpRight size={14}/></Link></div>}
      {recommendationUndo && <div className="recommendation-undo" role="status">Recommendation preference saved. <button type="button" onClick={() => void undoRecommendationFeedback()}>Undo</button></div>}
      <div className="feed-list">{visiblePosts.map(entry => { const { shown: post, repostedBy } = displayedPost(entry); return <article className={openPostMenu === post.id ? 'post-card menu-open' : 'post-card'} key={entry.id} tabIndex={0} aria-label={`Open post by ${post.author.display_name || post.author.handle}`} onClick={() => navigate(`/posts/${post.id}`)} onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); navigate(`/posts/${post.id}`) } }}>
        {repostedBy && <RepostedBy author={repostedBy}/>}<div className="post-header"><Link className="post-avatar-link" to={`/profiles/${post.author.handle}`} onClick={event => event.stopPropagation()}>{post.author.avatar ? <img className="avatar" src={post.author.avatar} alt=""/> : <span className="avatar avatar-sky">{(post.author.display_name || post.author.handle).slice(0,1).toUpperCase()}</span>}</Link><div className="post-author"><Link to={`/profiles/${post.author.handle}`} onClick={event => event.stopPropagation()}><strong>{post.author.display_name || post.author.handle}</strong></Link><span>@{post.author.handle} · <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString()}</time></span></div>{feedMode === 'for-you' && currentUserId !== null && post.author.id !== currentUserId && <RecommendationMenu contentType="post" contentId={post.id} authorId={post.author.id} contentText={post.body} onApplied={(kind, id, topic) => applyRecommendationFeedback(kind, id, post.id, post.author.id, topic)}/>}{post.author.id === currentUserId && <PostOwnerMenu postId={post.id} visibility={post.visibility} busy={postActionBusy === post.id} open={openPostMenu === post.id}
          onOpenChange={open => { setOpenPostMenu(open ? post.id : null); if (open) setPostActionError('', post.id) }}
          onEdit={() => { setEditingPost(post.id); setEditBody(post.body); setPostActionError('', post.id) }}
          onVisibility={visibility => { setPostActionBusy(post.id); setPostActionError('', post.id); void onUpdatePost(post, { visibility }).catch(() => setPostActionError('Visibility could not be updated.', post.id)).finally(() => setPostActionBusy(null)) }}
          onDelete={() => { setPostActionBusy(post.id); void onDeletePost(post).catch(() => setPostActionError('The post could not be deleted.', post.id)).finally(() => setPostActionBusy(null)) }}
          onNotice={message => setPostActionError(message, post.id)}/>}</div>
        {editingPost === post.id ? <form className="post-inline-editor" onClick={event => event.stopPropagation()} onSubmit={event => { event.preventDefault(); if (!editBody.trim()) return; setPostActionBusy(post.id); setPostActionError('', post.id); void onUpdatePost(post, { body: editBody.trim() }).then(() => setEditingPost(null)).catch(() => setPostActionError('The post could not be saved.', post.id)).finally(() => setPostActionBusy(null)) }}><textarea aria-label="Edit post" maxLength={5000} rows={4} value={editBody} onChange={event => setEditBody(event.target.value)}/><div><span>{editBody.length}/5000</span><button type="button" onClick={() => setEditingPost(null)}>Cancel</button><button type="submit" disabled={!editBody.trim() || postActionBusy === post.id}>{postActionBusy === post.id ? 'Saving…' : 'Save changes'}</button></div></form> : <div className="post-content-link" onClick={event => { if ((event.target as HTMLElement).closest('a')) event.stopPropagation() }}><PostBody className="post-body" value={post.body}/>{post.repost_of !== null && <QuotedPost post={post.reposted_post}/>}</div>}
        <div className="post-actions"><Link className="post-action reply-action" to={`/posts/${post.id}`} onClick={event => event.stopPropagation()} aria-label={`${post.reply_count} replies`}><MessageCircle size={17}/><span>{post.reply_count}</span></Link><button type="button" className={post.liked ? 'post-action liked' : 'post-action'} onClick={event => { event.stopPropagation(); onLike(post) }} aria-pressed={post.liked}><Heart size={17} fill={post.liked ? 'currentColor' : 'none'}/><span>{post.like_count}</span></button><RepostButton post={post} onRepost={onRepost} onQuote={onQuote}/><button type="button" className={post.bookmarked ? 'post-action saved save-action' : 'post-action save-action'} onClick={event => { event.stopPropagation(); onBookmark(post) }} aria-pressed={post.bookmarked} aria-label={post.bookmarked ? 'Remove bookmark' : 'Bookmark post'}><Bookmark size={17} fill={post.bookmarked ? 'currentColor' : 'none'}/></button></div>
        {postFeedback.id === post.id && postFeedback.message && <p className="post-owner-feedback" role="status" onClick={event => event.stopPropagation()}>{postFeedback.message}</p>}
      </article> })}</div>
    </section>
    <aside className="home-context-column" aria-label="Discover on Elsewhere">
      <section className="home-context-section"><div className="home-context-heading"><h2>People to follow</h2><Link to="/explore" aria-label="Explore people"><ArrowUpRight size={15}/></Link></div>{people.length ? people.map(person => <div className="home-person-row" key={person.handle}><Link to={`/profiles/${person.handle}`} className="home-person-avatar">{person.avatar ? <img src={person.avatar} alt=""/> : (person.display_name || person.handle).slice(0,1).toUpperCase()}</Link><Link to={`/profiles/${person.handle}`} className="home-person-copy"><strong>{person.display_name || `@${person.handle}`}</strong><small>@{person.handle}</small></Link></div>) : <p className="home-context-empty">Profiles will appear here as people join.</p>}</section>
      <section className="home-context-section"><div className="home-context-heading"><h2>Topics in your feed</h2></div>{trends.length ? trends.map(([topic, count]) => <button className="home-topic-row" type="button" key={topic} onClick={() => onSearch(`#${topic}`)}><span>#{topic}</span><small>{count} {count === 1 ? 'post' : 'posts'}</small></button>) : <p className="home-context-empty">Topics appear here as people add hashtags to posts.</p>}</section>
      <section className="home-context-section"><div className="home-context-heading"><h2>Worlds</h2><Link to="/worlds" aria-label="Explore Worlds"><ArrowUpRight size={15}/></Link></div>{worlds.length ? worlds.map(world => <Link className="home-world-row" to={`/worlds?world=${encodeURIComponent(world.slug)}`} key={world.slug}><strong>{world.name}</strong><small>{world.description || 'A place to share ideas.'}</small></Link>) : <p className="home-context-empty">Explore Worlds to find your people.</p>}<Link className="home-context-more" to="/worlds">Browse all Worlds</Link></section>
    </aside>
  </div>
}

const loginFeatures = [
  { label: 'Moments', icon: Image, text: 'Photo and video feed, with stories.' },
  { label: 'Messages', icon: MessageCircle, text: 'Private conversations, with file attachments.' },
  { label: 'Worlds', icon: Globe2, text: 'Communities you can join, or start yourself.' },
  { label: 'Discussions', icon: MessageSquareText, text: 'Threads inside Worlds, with votes and replies.' },
  { label: 'Answers', icon: Hash, text: 'Ask questions and accept the best answer.' },
  { label: 'Blogs', icon: Feather, text: 'Publish articles on your own blog.' },
  { label: 'Explore', icon: Compass, text: 'Find people, Worlds and blogs.' },
  { label: 'Studio', icon: Layers3, text: 'Design your profile, pages and sites.' },
]

/** Shared by sign-in and sign-up: what Elsewhere offers on the left, the brand and the form on the right. */
function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div className="login-split">
    <section className="login-features" aria-labelledby="login-features-title">
      <h2 id="login-features-title">One place to share, talk and publish.</h2>
      <p>A self-hostable social platform you can run for your own community.</p>
      <ul>{loginFeatures.map(({ label, icon: Icon, text }) => <li key={label}><Icon size={20} strokeWidth={1.8}/><div><strong>{label}</strong><span>{text}</span></div></li>)}</ul>
    </section>
    <div className="login-panel"><div className="page-content experience-page login-page"><div className="login-brand"><ElsewhereMark/><span>elsewhere</span></div>{children}</div></div>
  </div>
}

function LoginPage({ onSignIn }: { onSignIn: (email: string, password: string) => Promise<void> }) {
  const [mode, setMode] = useState<'signin' | 'reset'>(() => sessionStorage.getItem('elsewhere-password-reset-request') ? 'reset' : 'signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [requestToken, setRequestToken] = useState(() => sessionStorage.getItem('elsewhere-password-reset-request') || '')
  const [resetStatus, setResetStatus] = useState<'pending' | 'approved' | 'rejected' | 'expired' | 'completed' | ''>('')
  useEffect(() => {
    if (!requestToken) return
    let active = true
    const checkApproval = async () => {
      try {
        const result = await apiRequest<{ status: 'pending' | 'approved' | 'rejected' | 'expired' | 'completed' }>('/auth/password-reset/status/', { method: 'POST', body: JSON.stringify({ request_token: requestToken }) })
        if (!active) return
        setResetStatus(result.status)
        if (result.status !== 'pending') { sessionStorage.removeItem('elsewhere-password-reset-request'); setRequestToken('') }
      } catch { if (active) setResetStatus('pending') }
    }
    void checkApproval()
    const interval = window.setInterval(() => { void checkApproval() }, 10000)
    return () => { active = false; window.clearInterval(interval) }
  }, [requestToken])
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('')
    try {
      if (mode === 'signin') await onSignIn(email, password)
      else { const result = await apiRequest<{ detail: string; request_token: string }>('/auth/password-reset/', { method: 'POST', body: JSON.stringify({ email }) }); setNotice(result.detail); sessionStorage.setItem('elsewhere-password-reset-request', result.request_token); setResetStatus('pending'); setRequestToken(result.request_token) }
    } catch (caught) {
      const details = (caught as APIError).details as { detail?: string } | null
      setError(details?.detail || (mode === 'signin' ? 'Sign-in failed. Check your credentials and try again.' : 'This request could not be completed. Check the details and try again.'))
    } finally { setBusy(false) }
  }
  return <AuthLayout><header className="experience-intro compact-page-heading"><h1>{mode === 'signin' ? 'Sign in' : 'Request a password reset'}</h1></header><form className="account-form login-form" onSubmit={event => void submit(event)}><p>{mode === 'signin' ? 'Continue to your Elsewhere account.' : 'Your request will be reviewed by an administrator. If it is approved, you receive a one-time reset link from the administrator or by email.'}</p><label>Email address<input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)}/></label>{mode === 'signin' && <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)}/></label>}{error && <p role="alert" className="form-error">{error}</p>}{notice && <p role="status" className="form-notice">{notice}</p>}{resetStatus === 'pending' && mode === 'reset' && <p role="status">Waiting for administrator review… This page checks for the decision automatically.</p>}{resetStatus === 'approved' && <p role="status">Your request was approved. Open the reset link you receive from the administrator (or by email, if this instance sends it) to choose a new password.</p>}{resetStatus === 'rejected' && <p role="status">The administrator declined this request. Contact the instance administrators if you still need help.</p>}{resetStatus === 'expired' && <p role="status">The approval expired. Submit a new request.</p>}{resetStatus === 'completed' && <p role="status">This reset request has already been used.</p>}<button className="write-button" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Request reset'}</button><div className="auth-links">{mode === 'signin' ? <><Link to="/signup">Create an account</Link><button type="button" onClick={() => { setMode('reset'); setError(''); setNotice('') }}>Forgot password?</button></> : <button type="button" onClick={() => { setMode('signin'); setError(''); setNotice('') }}>Back to sign in</button>}</div></form></AuthLayout>
}

function AccountActionPage({ action }: { action: 'verify' | 'reset' }) {
  const [params] = useSearchParams()
  const { requestId = '' } = useParams()
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [approvedCredentials, setApprovedCredentials] = useState<{ uid: string; token: string } | null>(null)
  const uid = approvedCredentials?.uid || params.get('uid') || ''
  const token = approvedCredentials?.token || params.get('token') || ''
  useEffect(() => {
    if (action === 'reset' && requestId) {
      let active = true
      apiRequest<{ uid: string; token: string }>(`/auth/password-reset/approved/${requestId}/`).then(result => { if (active) setApprovedCredentials(result) }).catch(() => { if (active) setError('This approved reset request is unavailable. Sign in and check your notifications.') })
      return () => { active = false }
    }
    if (action !== 'verify' || !uid || !token) return
    verifyEmail({ uid, token }).then(result => setMessage(result.detail)).catch(() => setError('This verification link is invalid or expired.'))
    return undefined
  }, [action, uid, token, requestId])
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    try { const result = await confirmPasswordReset({ uid, token, password }); setMessage(result.detail) }
    catch { setError('This reset link is invalid or expired, or the password does not meet the requirements.') }
    finally { setBusy(false) }
  }
  return <div className="page-content experience-page"><header className="experience-intro compact-page-heading"><h1>{action === 'verify' ? 'Email verification' : 'Choose a new password'}</h1></header>{action === 'reset' && <form className="account-form" onSubmit={event => void submit(event)}><label>New password<input type="password" minLength={10} autoComplete="new-password" required value={password} onChange={event => setPassword(event.target.value)}/></label><button className="write-button" type="submit" disabled={busy || !uid || !token}>{busy ? 'Updating…' : 'Update password'}</button></form>}{message && <p role="status">{message}</p>}{error && <p role="alert" className="form-error">{error}</p>}<Link className="text-link" to="/">Return to Elsewhere</Link></div>
}

function AccountSettingsPage({ user, onUpdated }: { user: CurrentUser; onUpdated: (user: CurrentUser) => void }) {
  const [form, setForm] = useState({ display_name: user.display_name, bio: user.bio, website: user.website, is_discoverable: user.is_discoverable, animations_enabled: user.animations_enabled })
  const [busy, setBusy] = useState(false)
  const [animationSaving, setAnimationSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage(''); setError('')
    try { const updated = await apiRequest<CurrentUser>('/auth/me/', { method: 'PATCH', body: JSON.stringify(form) }); onUpdated(updated); setMessage('Account settings saved.') }
    catch { setError('Settings could not be saved. Check your connection and try again.') }
    finally { setBusy(false) }
  }
  const updateAnimations = async (enabled: boolean) => {
    if (animationSaving || enabled === user.animations_enabled) return
    setAnimationSaving(true)
    setError('')
    setForm(current => ({ ...current, animations_enabled: enabled }))
    onUpdated({ ...user, animations_enabled: enabled })
    try {
      const updated = await apiRequest<CurrentUser>('/auth/me/', { method: 'PATCH', body: JSON.stringify({ animations_enabled: enabled }) })
      onUpdated(updated)
      setMessage('Animation preference saved.')
    } catch {
      setForm(current => ({ ...current, animations_enabled: user.animations_enabled }))
      onUpdated({ ...user, animations_enabled: user.animations_enabled })
      setError('Animation preference could not be saved. Your previous setting was restored.')
    } finally { setAnimationSaving(false) }
  }
  return <div className="page-content experience-page"><header className="experience-intro compact-page-heading"><h1>Account settings</h1></header><nav className="account-settings-links"><Link to="/settings/safety">Safety &amp; privacy <ArrowUpRight size={14}/></Link><Link to="/notifications">Notification preferences <ArrowUpRight size={14}/></Link></nav><form className="account-form" onSubmit={event => void save(event)}><p>Signed in as <strong>@{user.handle}</strong></p><p>Email verification: {user.email_verified ? 'Verified' : 'Not verified'}</p><label>Display name<input maxLength={80} value={form.display_name} onChange={event => setForm(current => ({ ...current, display_name: event.target.value }))}/></label><label>Bio<textarea maxLength={280} rows={4} value={form.bio} onChange={event => setForm(current => ({ ...current, bio: event.target.value }))}/></label><label>Website<input type="url" value={form.website} onChange={event => setForm(current => ({ ...current, website: event.target.value }))}/></label><label className="account-privacy"><input type="checkbox" checked={form.is_discoverable} onChange={event => setForm(current => ({ ...current, is_discoverable: event.target.checked }))}/> Allow my profile to appear in public discovery</label><label className="account-privacy"><input type="checkbox" checked={form.animations_enabled} disabled={animationSaving} onChange={event => void updateAnimations(event.target.checked)}/> Enable interface animations <small>{animationSaving ? 'Saving…' : 'System reduced-motion settings always take priority.'}</small></label>{message && <p role="status">{message}</p>}{error && <p role="alert" className="form-error">{error}</p>}<button className="write-button" type="submit" disabled={busy || animationSaving}>{busy ? 'Saving…' : 'Save changes'}</button></form></div>
}

export default App
