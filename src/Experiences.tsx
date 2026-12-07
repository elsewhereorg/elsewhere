import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Check, ChevronRight, Globe2, Heart, Quote, Repeat,
  MessageCircle, MoreHorizontal, Plus, Search, Send, Users,
} from './components/icons'
import { ElsewhereMark } from './components/ElsewhereMark'
import { MarkdownPreview, PostBody } from './components/Markdown'
import { PostOwnerMenu } from './components/PostOwnerMenu'
import { QuotedPost } from './components/Reposts'
import { isUnavailable, type SharedPost } from './lib/reposts'
import { confirmDialog } from './lib/confirm'
import { SandboxedHtml } from './components/SandboxedHtml'
import { scopeCss } from './lib/customCss'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { apiRequest, apiRequestAllPages, apiWebSocketURL, type CurrentUser } from './lib/api'
import { ProfileCanvasView, profileFromSite } from './components/ProfileCanvas'
import { ProfileCodeView } from './components/ProfileCode'
import type { ProfileCanvas, ProfileMode } from './lib/profileCanvas'
import { DiscussionThread, DiscussionVotes, QuestionThread, type DiscussionItem, type QuestionItem } from './Threads'
import { resolveConversationIdentity, resolveMessageIdentity } from './lib/conversations.mjs'


type APIPage<T> = { results: T[]; count: number }
/** Direction of the first strong letter, so Arabic/Persian/Hebrew messages lay out right-to-left. */
function textDirection(text: string): 'ltr' | 'rtl' {
  for (const char of text) {
    if (/\p{L}/u.test(char)) return /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(char) ? 'rtl' : 'ltr'
  }
  return 'ltr'
}
function useAPIList<T>(path: string, enabled = true) {
  const [state, setState] = useState<{ key: string; path: string; items: T[]; error: string }>({ key: '', path: '', items: [], error: '' })
  const [reload, setReload] = useState(0)
  const key = `${path}|${reload}`
  useEffect(() => {
    if (!enabled) return
    let active = true
    apiRequestAllPages<T>(path).then(data => {
      if (active) setState({ key, path, items: data, error: '' })
    }).catch(() => {
      if (active) setState({ key, path, items: [], error: 'Could not load this content. Sign in if this section requires an account, then retry.' })
    })
    return () => { active = false }
  }, [path, key, enabled])
  const settled = state.key === key
  const retry = useCallback(() => setReload(value => value + 1), [])
  // A different path never shows the previous path's results; a retry of the same path keeps them on screen while it reloads.
  return { items: state.path === path ? state.items : [], loading: enabled && !settled, error: settled ? state.error : '', retry }
}

function useExpanded() {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const toggle = (id: number) => setOpen(current => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next })
  return { isOpen: (id: number) => open.has(id), toggle }
}
function DisclosureTitle({ id, open, onToggle, children }: { id: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return <h3><button type="button" className="disclosure" aria-expanded={open} aria-controls={id} onClick={onToggle}><ChevronRight size={14} aria-hidden="true"/><span>{children}</span></button></h3>
}
function PageIntro({ title, accent, action }: { eyebrow?: string; title: string; accent: string; description?: string; action?: React.ReactNode }) {
  return <header className="experience-intro compact-page-heading"><h1>{title}{accent && <> <em>{accent}</em></>}</h1>{action}</header>
}
function PrimaryButton({ children, onClick, quiet = false, disabled = false, type = 'button' }: { children: React.ReactNode; onClick?: () => void; quiet?: boolean; disabled?: boolean; type?: 'button' | 'submit' }) { return <button className={quiet ? 'experience-button quiet' : 'experience-button'} onClick={onClick} disabled={disabled} type={type}>{children}</button> }

type ChatMessage = { id: number; conversation: number; body: string; attachment: string | null; reply_to: number | null; edited_at: string | null; sender: { id: number; handle: string; display_name: string; avatar: string | null }; created_at: string }

export function MessagesPage({ authenticated, currentUserId }: { authenticated: boolean; currentUserId: number | null }) {
  const [active, setActive] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [attachment, setAttachment] = useState<File | null>(null)
  // Reply / edit targets remember their conversation, so switching chats drops them without an effect.
  const [replyState, setReplyState] = useState<{ conversation: number; message: ChatMessage } | null>(null)
  const [editState, setEditState] = useState<{ conversation: number; id: number } | null>(null)
  const [actionsFor, setActionsFor] = useState<number | null>(null)
  const [chatNotice, setChatNotice] = useState('')
  const [newContact, setNewContact] = useState('')
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState('')
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([])
  const [onlineUsers, setOnlineUsers] = useState<Record<number, number[]>>({})
  const [typingUserIds, setTypingUserIds] = useState<Record<number, number[]>>({})
  const socketRef = useRef<WebSocket | null>(null)
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { items: conversations, loading, error, retry } = useAPIList<{ id: number; title: string; is_group: boolean; participant_ids: number[]; participants: { id: number; handle: string; display_name: string; avatar: string | null }[]; unread_count: number; last_message: { body: string; created_at: string; sender: { id: number; handle: string; display_name: string; avatar: string | null } } | null }>('/conversations/', authenticated)
  const { items: messages, retry: retryMessages } = useAPIList<ChatMessage>(active === null ? '/messages/' : `/messages/?conversation=${active}`, authenticated && active !== null)
  const activeConversation = conversations.find(conversation => conversation.id === active)
  const conversationMessages = [...messages, ...liveMessages].filter((message, index, all) => message.conversation === active && all.findIndex(item => item.id === message.id) === index).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const activeIdentity = activeConversation ? resolveConversationIdentity(activeConversation, currentUserId) : null
  const replyTo = replyState?.conversation === active ? replyState.message : null
  const editing = editState?.conversation === active ? editState : null
  const messageById = new Map(conversationMessages.map(message => [message.id, message]))
  const nameInChat = (message: ChatMessage) => message.sender.id === currentUserId ? 'You' : message.sender.display_name || `@${message.sender.handle}`
  const snippet = (message: ChatMessage) => (message.body || 'Attachment').replace(/\s+/g, ' ').slice(0, 90)
  const otherParticipantIdsRef = useRef<number[]>([])
  const activeOnlineUsers = active === null ? [] : onlineUsers[active] || []
  const activeTypingUserIds = active === null ? [] : typingUserIds[active] || []
  useEffect(() => {
    otherParticipantIdsRef.current = activeConversation?.participant_ids.filter(id => id !== currentUserId) ?? []
  }, [activeConversation?.participant_ids, currentUserId])
  useEffect(() => {
    if (!authenticated || active === null) return
    let cancelled = false
    let socket: WebSocket | null = null
    let presenceHeartbeat: ReturnType<typeof setInterval> | null = null
    let reconnectTimeout: ReturnType<typeof setTimeout> | null = null
    let reconnectAttempts = 0
    const connect = async () => {
      try {
        const ticketResponse = await apiRequest<{ ticket: string; path: string }>(`/conversations/${active}/websocket-ticket/`, { method: 'POST' })
        if (cancelled) return
        socket = new WebSocket(`${apiWebSocketURL(ticketResponse.path)}?ticket=${encodeURIComponent(ticketResponse.ticket)}`)
        socketRef.current = socket
        socket.onopen = () => {
          reconnectAttempts = 0
          setSendError('')
          socket?.send(JSON.stringify({ type: 'presence' }))
          presenceHeartbeat = setInterval(() => {
            if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'presence' }))
          }, 45000)
        }
        socket.onmessage = event => {
          let payload: { type?: string; message?: ChatMessage; user_id?: number; online?: boolean; typing?: boolean }
          try { payload = JSON.parse(event.data) as typeof payload } catch { return }
          if (payload.type === 'message' && payload.message?.conversation === active) {
            setLiveMessages(current => current.some(message => message.id === payload.message?.id) ? current : [...current, payload.message!])
            retryMessages()
            retry()
          } else if (payload.type === 'presence' && typeof payload.user_id === 'number') {
            setOnlineUsers(current => {
              const currentIds = current[active] || []
              return { ...current, [active]: payload.online ? [...new Set([...currentIds, payload.user_id!])] : currentIds.filter(id => id !== payload.user_id) }
            })
          } else if (payload.type === 'typing' && typeof payload.user_id === 'number' && otherParticipantIdsRef.current.includes(payload.user_id)) {
            setTypingUserIds(current => {
              const currentIds = current[active] || []
              return { ...current, [active]: payload.typing ? [...new Set([...currentIds, payload.user_id!])] : currentIds.filter(id => id !== payload.user_id) }
            })
          }
        }
        socket.onclose = () => {
          if (presenceHeartbeat) clearInterval(presenceHeartbeat)
          presenceHeartbeat = null
          if (socketRef.current === socket) socketRef.current = null
          if (cancelled) return
          setSendError('Live updates disconnected. Reconnecting…')
          const delay = Math.min(15000, 500 * (2 ** Math.min(reconnectAttempts, 5)))
          reconnectAttempts += 1
          reconnectTimeout = setTimeout(() => { void connect() }, delay)
        }
      } catch {
        if (cancelled) return
        setSendError('Live updates could not connect. Reconnecting…')
        const delay = Math.min(15000, 500 * (2 ** Math.min(reconnectAttempts, 5)))
        reconnectAttempts += 1
        reconnectTimeout = setTimeout(() => { void connect() }, delay)
      }
    }
    void connect()
    return () => {
      cancelled = true
      if (presenceHeartbeat) clearInterval(presenceHeartbeat)
      if (reconnectTimeout) clearTimeout(reconnectTimeout)
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
      typingTimeoutRef.current = null
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'typing', typing: false }))
      socket?.close()
      if (socketRef.current === socket) socketRef.current = null
    }
  }, [active, authenticated, retry, retryMessages])
  const updateDraft = (value: string) => {
    setDraft(value)
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'typing', typing: value.trim().length > 0 }))
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
    if (value.trim()) typingTimeoutRef.current = setTimeout(() => {
      const currentSocket = socketRef.current
      if (currentSocket?.readyState === WebSocket.OPEN) currentSocket.send(JSON.stringify({ type: 'typing', typing: false }))
      typingTimeoutRef.current = null
    }, 900)
  }
  const send = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!active || (!draft.trim() && !attachment) || sending) return
    setSending(true)
    setSendError('')
    try {
      if (editing) { await apiRequest(`/messages/${editing.id}/`, { method: 'PATCH', body: JSON.stringify({ body: draft.trim() }) }); setEditState(null) }
      else if (attachment) { const data = new FormData(); data.set('conversation', String(active)); data.set('body', draft); data.set('attachment', attachment); if (replyTo) data.set('reply_to', String(replyTo.id)); await apiRequest('/messages/', { method: 'POST', body: data }) }
      else await apiRequest('/messages/', { method: 'POST', body: JSON.stringify({ conversation: active, body: draft.trim(), ...(replyTo ? { reply_to: replyTo.id } : {}) }) })
      setDraft(''); setAttachment(null); setReplyState(null)
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
      typingTimeoutRef.current = null
      if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: 'typing', typing: false }))
      retryMessages()
      retry()
    } catch { setSendError(editing ? 'The message could not be saved. Try again.' : 'Message could not be sent. Check your connection and permissions.') }
    finally { setSending(false) }
  }
  const startReply = (message: ChatMessage) => { if (!active) return; setEditState(null); setReplyState({ conversation: active, message }); setActionsFor(null); composeRef.current?.focus() }
  const startEdit = (message: ChatMessage) => { if (!active) return; setReplyState(null); setAttachment(null); setEditState({ conversation: active, id: message.id }); setDraft(message.body); setActionsFor(null); composeRef.current?.focus() }
  const cancelCompose = () => { if (editing) setDraft(''); setEditState(null); setReplyState(null) }
  const flashNotice = (text: string) => { setChatNotice(text); window.setTimeout(() => setChatNotice(current => current === text ? '' : current), 2200) }
  const copyMessage = (message: ChatMessage) => { setActionsFor(null); void navigator.clipboard.writeText(message.body).then(() => flashNotice('Message copied.')).catch(() => flashNotice('Could not copy the message.')) }
  const deleteMessage = async (message: ChatMessage) => {
    setActionsFor(null)
    if (!await confirmDialog({ title: 'Delete this message?', message: 'It will be removed for everyone in this conversation. This cannot be undone.', confirmLabel: 'Delete message', danger: true })) return
    try {
      await apiRequest<void>(`/messages/${message.id}/`, { method: 'DELETE' })
      setLiveMessages(current => current.filter(item => item.id !== message.id))
      if (editing?.id === message.id) cancelCompose()
      if (replyTo?.id === message.id) setReplyState(null)
      retryMessages(); retry()
    } catch { setSendError('The message could not be deleted. Try again.') }
  }
  const selectConversation = async (id: number) => { setActive(id); setActionsFor(null); try { await apiRequest(`/conversations/${id}/mark-read/`, { method: 'POST' }); retry() } catch { /* The conversation remains readable even if the receipt cannot be updated. */ } }
  const startConversation = async (event: React.FormEvent) => {
    event.preventDefault(); if (!newContact.trim() || starting) return
    setStarting(true); setStartError('')
    try {
      const matches = await apiRequest<APIPage<{ id: number; handle: string; display_name: string }>>(`/profiles/?search=${encodeURIComponent(newContact.trim().replace(/^@/, ''))}`)
      const person = matches.results.find(item => item.handle.toLowerCase() === newContact.trim().replace(/^@/, '').toLowerCase())
      if (!person) throw new Error('No discoverable account matches that handle.')
      const created = await apiRequest<{ id: number }>('/conversations/', { method: 'POST', body: JSON.stringify({ title: person.display_name || `@${person.handle}`, participant_ids: [person.id] }) })
      setNewContact(''); setActive(created.id); retry(); retryMessages()
    } catch (caught) { setStartError(caught instanceof Error ? caught.message : 'Could not start this conversation.') }
    finally { setStarting(false) }
  }
  const [filter, setFilter] = useState('')
  const [newChatOpen, setNewChatOpen] = useState(false)
  const historyRef = useRef<HTMLDivElement | null>(null)
  const composeRef = useRef<HTMLTextAreaElement | null>(null)
  const lastMessageId = conversationMessages[conversationMessages.length - 1]?.id
  const seenRef = useRef<{ conv: number | null; ids: Set<number> }>({ conv: null, ids: new Set() })
  const freshIds = new Set(seenRef.current.conv === active && seenRef.current.ids.size > 0 ? conversationMessages.filter(message => !seenRef.current.ids.has(message.id)).map(message => message.id) : [])
  useEffect(() => { seenRef.current = { conv: active, ids: new Set(conversationMessages.map(message => message.id)) } })
  useEffect(() => {
    const node = historyRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [active, lastMessageId, activeTypingUserIds.length])
  useEffect(() => {
    const node = composeRef.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${Math.min(node.scrollHeight, 140)}px`
  }, [draft, active])
  const onComposeKey = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && (editing || replyTo)) { event.preventDefault(); cancelCompose(); return }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(event as unknown as React.FormEvent) }
  }
  const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const listTime = (iso: string) => {
    const date = new Date(iso); const now = new Date(); const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(date.toDateString()).getTime()) / 86400000)
    if (days <= 0) return clock(iso)
    if (days === 1) return 'Yesterday'
    if (days < 7) return date.toLocaleDateString([], { weekday: 'short' })
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
  }
  const dayLabel = (iso: string) => {
    const date = new Date(iso); const now = new Date(); const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(date.toDateString()).getTime()) / 86400000)
    if (days <= 0) return 'Today'
    if (days === 1) return 'Yesterday'
    return date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
  }
  const isImage = (url: string) => /\.(jpe?g|png|webp|gif)(\?|$)/i.test(url)
  const visibleConversations = conversations.filter(conversation => { const needle = filter.trim().toLowerCase(); if (!needle) return true; const identity = resolveConversationIdentity(conversation, currentUserId); return `${identity.label} ${identity.handle} ${conversation.last_message?.body || ''}`.toLowerCase().includes(needle) })
  return <div className="page-content mx-page">{!authenticated ? <div className="mx-empty"><MessageCircle size={40}/><h3>Sign in to view your messages</h3><p>Your conversations will show up here.</p><Link className="text-link" to="/login">Sign in</Link><Link className="text-link" to="/"><ArrowLeft size={14}/> Back to Elsewhere</Link></div> : <div className={`mx${active !== null ? ' mx-chat-open' : ''}`}>
    <aside className="mx-sidebar">
      <header className="mx-sidebar-head"><Link className="mx-icon-btn" to="/" aria-label="Back to Elsewhere" title="Back to Elsewhere"><ArrowLeft size={19}/></Link><h2>Messages</h2><button type="button" className="mx-icon-btn" aria-label="New conversation" title="New conversation" aria-expanded={newChatOpen} onClick={() => setNewChatOpen(open => !open)}><Plus size={19}/></button></header>
      {newChatOpen && <form className="mx-new" onSubmit={event => void startConversation(event)}><input aria-label="Start a conversation by handle" autoFocus value={newContact} onChange={event => setNewContact(event.target.value)} placeholder="Start a chat with @handle"/><button type="submit" disabled={!newContact.trim() || starting}>{starting ? 'Starting…' : 'Start'}</button></form>}
      {startError && <p className="mx-error" role="alert">{startError}</p>}
      <label className="mx-search"><Search size={15}/><input aria-label="Search conversations" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Search conversations"/></label>
      <div className="mx-list">
        {loading && <p className="mx-note">Loading conversations…</p>}
        {error && <p className="mx-note" role="alert">{error} <button type="button" onClick={retry}>Retry</button></p>}
        {visibleConversations.map(conversation => { const identity = resolveConversationIdentity(conversation, currentUserId); const last = conversation.last_message; const mine = last?.sender.id === currentUserId; return <button type="button" className={`mx-row${active === conversation.id ? ' selected' : ''}${conversation.unread_count > 0 ? ' unread' : ''}`} key={conversation.id} onClick={() => void selectConversation(conversation.id)}>
          {identity.avatar ? <img className="mx-avatar" src={identity.avatar} alt=""/> : <span className="mx-avatar">{identity.initial}</span>}
          <span className="mx-row-main"><span className="mx-row-top"><strong dir="auto">{identity.label}</strong>{last && <time dir="ltr">{listTime(last.created_at)}</time>}</span><span className="mx-row-bottom"><span className="mx-preview" dir="auto">{last ? `${mine ? 'You: ' : ''}${last.body || 'Attachment'}` : 'No messages yet'}</span>{conversation.unread_count > 0 && <b className="mx-badge" aria-label={`${conversation.unread_count} unread`}>{conversation.unread_count > 99 ? '99+' : conversation.unread_count}</b>}</span></span>
        </button> })}
        {!loading && !error && conversations.length === 0 && <div className="mx-note"><strong>No conversations yet</strong><br/>Tap + to start one with a handle.</div>}
        {!loading && conversations.length > 0 && visibleConversations.length === 0 && <p className="mx-note">No conversations match “{filter}”.</p>}
      </div>
    </aside>
    <section className="mx-chat" key={active ?? 'none'}>{activeConversation ? <>
      <header className="mx-chat-head"><button className="mx-icon-btn mx-back" type="button" aria-label="Back to conversations" onClick={() => setActive(null)}><ArrowLeft size={20}/></button>{activeIdentity?.avatar ? <img className="mx-avatar" src={activeIdentity.avatar} alt=""/> : <span className="mx-avatar">{activeIdentity?.initial}</span>}<div className="mx-chat-title"><strong dir="auto">{activeIdentity?.label}</strong><small className={activeTypingUserIds.length > 0 || activeOnlineUsers.length > 0 ? 'live' : ''}>{activeTypingUserIds.length > 0 ? 'typing…' : activeOnlineUsers.length > 0 ? 'online' : activeIdentity?.handle}</small></div></header>
      <div className="mx-history" ref={historyRef}>
        {conversationMessages.length === 0 && <p className="mx-note mx-first">No messages yet. Say hello 👋</p>}
        {conversationMessages.map((message, index) => { const identity = resolveMessageIdentity(message, currentUserId); const previous = conversationMessages[index - 1]; const next = conversationMessages[index + 1]
          const newDay = !previous || new Date(previous.created_at).toDateString() !== new Date(message.created_at).toDateString()
          const joinsPrev = !!previous && !newDay && previous.sender.id === message.sender.id && new Date(message.created_at).getTime() - new Date(previous.created_at).getTime() < 300000
          const joinsNext = !!next && next.sender.id === message.sender.id && new Date(next.created_at).toDateString() === new Date(message.created_at).toDateString() && new Date(next.created_at).getTime() - new Date(message.created_at).getTime() < 300000
          return <Fragment key={message.id}>{newDay && <div className="mx-day"><span>{dayLabel(message.created_at)}</span></div>}
            <div id={`mx-msg-${message.id}`} className={`mx-msg ${identity.isOwnMessage ? 'sent' : 'received'}${actionsFor === message.id ? ' actions-open' : ''}${freshIds.has(message.id) ? ' fresh' : ''}${joinsPrev ? ' joins-prev' : ''}${joinsNext ? ' joins-next' : ''}`}>
              {!identity.isOwnMessage && activeConversation.is_group && (joinsNext ? <span className="mx-avatar mx-avatar-sm mx-ghost"/> : identity.avatar ? <img className="mx-avatar mx-avatar-sm" src={identity.avatar} alt=""/> : <span className="mx-avatar mx-avatar-sm">{identity.label.slice(0, 1).toUpperCase()}</span>)}
              <div className="mx-bubble" dir={textDirection(message.body || '')} onClick={() => setActionsFor(current => current === message.id ? null : message.id)}>
                {!identity.isOwnMessage && activeConversation.is_group && !joinsPrev && <strong className="mx-sender" dir="auto">{identity.label}</strong>}
                {message.reply_to !== null && messageById.get(message.reply_to) && <button type="button" className="mx-quote" aria-label={`Go to the message from ${nameInChat(messageById.get(message.reply_to)!)}`} onClick={event => { event.stopPropagation(); document.getElementById(`mx-msg-${message.reply_to}`)?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }}><strong dir="auto">{nameInChat(messageById.get(message.reply_to)!)}</strong><span dir="auto">{snippet(messageById.get(message.reply_to)!)}</span></button>}
                {message.attachment && (isImage(message.attachment) ? <a className="mx-image" href={message.attachment} target="_blank" rel="noreferrer"><img src={message.attachment} alt="Attached image" loading="lazy"/></a> : <a className="mx-file" href={message.attachment} target="_blank" rel="noreferrer"><Bookmark size={16}/><span>{decodeURIComponent(message.attachment.split('?')[0].split('/').pop() || 'Attachment')}</span></a>)}
                {message.body && <p dir="auto">{message.body}</p>}
                <time dateTime={message.created_at} dir="ltr">{message.edited_at && <em className="mx-edited">edited · </em>}{clock(message.created_at)}</time>
              </div>
              <div className="mx-actions" role="toolbar" aria-label="Message actions">
                <button type="button" onClick={() => startReply(message)}>Reply</button>
                {message.body && <button type="button" onClick={() => copyMessage(message)}>Copy</button>}
                {identity.isOwnMessage && message.body && <button type="button" onClick={() => startEdit(message)}>Edit</button>}
                {identity.isOwnMessage && <button type="button" className="mx-danger" onClick={() => void deleteMessage(message)}>Delete</button>}
              </div>
            </div></Fragment> })}
        {activeTypingUserIds.length > 0 && <div className="mx-msg received"><div className="mx-bubble mx-typing" aria-label="Typing"><i/><i/><i/></div></div>}
      </div>
      {sendError && <p role="alert" className="mx-error mx-send-error">{sendError}</p>}
      {chatNotice && <p role="status" className="mx-notice">{chatNotice}</p>}
      {(replyTo || editing) && <div className="mx-context"><span dir="auto">{editing ? 'Editing message' : <>Replying to <strong>{nameInChat(replyTo!)}</strong>: {snippet(replyTo!)}</>}</span><button type="button" onClick={cancelCompose} aria-label={editing ? 'Cancel editing' : 'Cancel reply'}>×</button></div>}
      {attachment && <div className="mx-attached"><span>{attachment.name}</span><button type="button" onClick={() => setAttachment(null)} aria-label="Remove attachment">×</button></div>}
      <form className="mx-compose" onSubmit={send}>{!editing && <label className="mx-icon-btn" aria-label="Attach a file" title="Attach a file"><Plus size={20}/><input type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf,text/plain" onChange={event => { setAttachment(event.target.files?.[0] || null); event.target.value = '' }}/></label>}<textarea ref={composeRef} dir="auto" value={draft} onChange={event => updateDraft(event.target.value)} onKeyDown={onComposeKey} placeholder="Message" aria-label="Message" rows={1}/><button className="mx-send" type="submit" aria-label={sending ? (editing ? 'Saving message' : 'Sending message') : editing ? 'Save message' : 'Send message'} title={editing ? 'Save' : 'Send'} disabled={(!draft.trim() && !attachment) || sending}><Send size={19}/></button></form>
    </> : <div className="mx-empty"><MessageCircle size={44}/><h3>Your messages</h3><p>Select a conversation or start a new one.</p></div>}</section>
  </div>}</div>
}

export function WorldsPage({ userId }: { userId: number | null }) {
  const [query, setQuery] = useState('')
  const [joinError, setJoinError] = useState('')
  const [creating, setCreating] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [newWorld, setNewWorld] = useState({ name: '', description: '', category: 'General', visibility: 'public' })
  const { items: worlds, loading, error, retry } = useAPIList<{ id: number; name: string; slug: string; description: string; category: string; member_count: number; is_member: boolean; owner: { id: number } }>('/worlds/')
  const visible = worlds.filter(w => `${w.name} ${w.description}`.toLowerCase().includes(query.toLowerCase()))
  // Links from Explore and Home arrive as /worlds?world=<slug>; there is no per-World page yet, so scroll to and highlight the card.
  const focusSlug = useSearchParams()[0].get('world')
  useEffect(() => {
    if (!focusSlug || loading) return
    document.getElementById(`world-${focusSlug}`)?.scrollIntoView({ block: 'center' })
  }, [focusSlug, loading])
  const [busySlug, setBusySlug] = useState<string | null>(null)
  const toggleMembership = async (world: { slug: string; name: string; is_member: boolean }) => {
    if (busySlug) return
    if (world.is_member && !await confirmDialog({ title: `Leave ${world.name}?`, message: 'You will stop seeing its discussions in your feed. You can join again later.', confirmLabel: 'Leave World', danger: true })) return
    setJoinError('')
    setBusySlug(world.slug)
    try {
      await apiRequest(`/worlds/${world.slug}/${world.is_member ? 'leave' : 'join'}/`, { method: world.is_member ? 'DELETE' : 'POST' })
      retry()
    } catch { setJoinError('Could not update World membership. Check its membership settings and try again.') }
    finally { setBusySlug(null) }
  }
  const createWorld = async (event: React.FormEvent) => { event.preventDefault(); if (!newWorld.name.trim() || creating) return; setCreating(true); setJoinError(''); try { await apiRequest('/worlds/', { method: 'POST', body: JSON.stringify(newWorld) }); setNewWorld({ name: '', description: '', category: 'General', visibility: 'public' }); setShowCreate(false); retry() } catch { setJoinError('World could not be created. Check your account permissions and try again.') } finally { setCreating(false) } }
  return <div className="page-content experience-page worlds-page"><PageIntro title="Worlds" accent="" action={userId !== null ? <PrimaryButton onClick={() => setShowCreate(value => !value)}><Plus size={15}/> Create a World</PrimaryButton> : undefined}/>{showCreate && <form className="account-form creation-form" onSubmit={event => void createWorld(event)}><label>World name<input maxLength={100} required value={newWorld.name} onChange={event => setNewWorld(current => ({ ...current, name: event.target.value }))}/></label><label>Description<textarea rows={3} value={newWorld.description} onChange={event => setNewWorld(current => ({ ...current, description: event.target.value }))}/></label><label>Category<input maxLength={60} value={newWorld.category} onChange={event => setNewWorld(current => ({ ...current, category: event.target.value }))}/></label><label>Visibility<select value={newWorld.visibility} onChange={event => setNewWorld(current => ({ ...current, visibility: event.target.value }))}><option value="public">Public</option><option value="private">Private</option></select></label><div className="creation-actions"><button className="toolbar-link" type="button" onClick={() => setShowCreate(false)}>Cancel</button><PrimaryButton type="submit" disabled={creating}>{creating ? 'Creating…' : 'Create World'}</PrimaryButton></div></form>}<div className="directory-controls"><label className="inline-search"><Search size={15}/><input type="search" aria-label="Search Worlds" placeholder="Search worlds" value={query} onChange={e => setQuery(e.target.value)}/></label></div>{loading && <div className="empty-search" role="status">Loading Worlds…</div>}{error && <div className="empty-search" role="alert">{error}<button type="button" onClick={retry}>Retry</button></div>}{joinError && <p role="alert" className="form-error">{joinError}</p>}<div className="world-directory">{visible.map(w => <article className={`world-card${w.slug === focusSlug ? ' world-card-focused' : ''}`} id={`world-${w.slug}`} key={w.slug}><div className="world-card-body"><div className="world-card-kicker">{w.category}</div><h3><Link className="world-card-link" to={`/worlds/${w.slug}`}>{w.name}</Link></h3><p>{w.description}</p><div className="world-card-footer"><span><Users size={14}/>{w.member_count} {w.member_count === 1 ? 'member' : 'members'}</span>{userId === null ? <Link className="join-button" to="/login">Sign in to join</Link> : <button type="button" className="join-button" disabled={busySlug !== null} aria-busy={busySlug === w.slug} onClick={() => void toggleMembership(w)}>{busySlug === w.slug ? (w.is_member ? 'Leaving…' : 'Joining…') : w.is_member ? 'Leave world' : 'Join world'}</button>}</div></div></article>)}</div>{!loading && !error && visible.length === 0 && <div className="empty-search"><h3>No Worlds found</h3></div>}</div>
}

export function DiscussionsPage({ authenticated, userId }: { authenticated: boolean; userId: number | null }) {
  const [sort, setSort] = useState('Recent')
  const [worldId, setWorldId] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [formError, setFormError] = useState('')
  const [creating, setCreating] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const expanded = useExpanded()
  const worlds = useAPIList<{ id: number; name: string; owner: { id: number } }>('/worlds/')
  // World pages link here as /discussions?world=<id>&channel=<id>.
  const [discussionParams] = useSearchParams()
  const filter = new URLSearchParams()
  for (const key of ['world', 'channel']) { const value = discussionParams.get(key); if (value && /^\d+$/.test(value)) filter.set(key, value) }
  const filterQuery = filter.toString()
  const { items, loading, error, retry } = useAPIList<DiscussionItem>(`/discussions/${filterQuery ? `?${filterQuery}` : ''}`)
  const rows = [...items].sort((a, b) => sort === 'Recent' ? new Date(b.created_at).getTime() - new Date(a.created_at).getTime() : b.reply_count - a.reply_count)
  const createDiscussion = async (event: React.FormEvent) => { event.preventDefault(); if (!title.trim() || !body.trim() || !worldId || creating) return; setCreating(true); setFormError(''); try { await apiRequest('/discussions/', { method: 'POST', body: JSON.stringify({ title, body, world: Number(worldId) }) }); setTitle(''); setBody(''); setShowCreate(false); retry() } catch { setFormError('Discussion could not be created. You need owner or moderator permissions in that World.') } finally { setCreating(false) } }
  const ownedWorlds = worlds.items.filter(world => world.owner.id === userId)
  return <div className="page-content experience-page discussions-page"><PageIntro title="Discussions" accent="" action={authenticated ? <PrimaryButton onClick={() => setShowCreate(value => !value)}><Plus size={15}/> New discussion</PrimaryButton> : undefined}/>{showCreate && <form className="account-form creation-form" onSubmit={event => void createDiscussion(event)}>{!worlds.loading && ownedWorlds.length === 0 ? <p className="empty-search" role="status">Discussions live inside a World you manage, and you don’t manage any yet. <Link to="/worlds">Create a World</Link> first.</p> : <label>World<select required value={worldId} onChange={event => setWorldId(event.target.value)}><option value="">Choose a World you manage</option>{ownedWorlds.map(world => <option key={world.id} value={world.id}>{world.name}</option>)}</select></label>}<label>Title<input required maxLength={180} value={title} onChange={event => setTitle(event.target.value)}/></label><label>Discussion<textarea required rows={5} value={body} onChange={event => setBody(event.target.value)}/></label><div className="creation-actions"><button className="toolbar-link" type="button" onClick={() => setShowCreate(false)}>Cancel</button><PrimaryButton type="submit" disabled={creating || !worldId}>{creating ? 'Publishing…' : 'Publish discussion'}</PrimaryButton></div></form>}{formError && <p role="alert" className="form-error">{formError}</p>}<div className="experience-toolbar"><div className="experience-tabs">{['Recent', 'Active'].map(t => <button type="button" className={sort === t ? 'active' : ''} aria-pressed={sort === t} key={t} onClick={() => setSort(t)}>{t}</button>)}</div></div>{loading && <div className="empty-search" role="status">Loading discussions…</div>}{error && <div className="empty-search" role="alert">{error}<button type="button" onClick={retry}>Retry</button></div>}
    <div className="discussion-list">{rows.map(d => <article className={`discussion-row${authenticated ? ' has-votes' : ''}`} key={d.id}>
      {authenticated && <DiscussionVotes discussion={d} onChange={retry} onError={setFormError}/>}
      <div className="discussion-row-copy">
        <DisclosureTitle id={`discussion-${d.id}`} open={expanded.isOpen(d.id)} onToggle={() => expanded.toggle(d.id)}>{d.title}</DisclosureTitle>
        <div className="discussion-row-meta"><span>{d.author.display_name || d.author.handle}</span><span>{d.reply_count} {d.reply_count === 1 ? 'reply' : 'replies'}</span><span>{new Date(d.created_at).toLocaleDateString()}</span><Link className="thread-open" to={`/discussions/${d.id}`}>Open page <ArrowUpRight size={11}/></Link></div>
        {expanded.isOpen(d.id) && <div id={`discussion-${d.id}`} className="disclosure-panel"><p>{d.body}</p><DiscussionThread discussion={d} authenticated={authenticated} onChange={retry} onError={setFormError}/></div>}
      </div>
    </article>)}</div>
    {!loading && !error && rows.length === 0 && <div className="empty-search"><h3>No discussions yet</h3><p>Start a thread in a World you manage.</p></div>}</div>
}

export function AnswersPage({ authenticated, userId }: { authenticated: boolean; userId: number | null }) {
  const [question, setQuestion] = useState('')
  const [questionBody, setQuestionBody] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const expanded = useExpanded()
  const { items, loading, error, retry } = useAPIList<QuestionItem>('/questions/')
  const ask = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!question.trim() || submitting) return
    setSubmitting(true)
    setSubmitError('')
    try {
      await apiRequest('/questions/', { method: 'POST', body: JSON.stringify({ title: question.trim(), body: questionBody.trim(), topics: [] }) })
      setQuestion('')
      setQuestionBody('')
      retry()
    } catch {
      setSubmitError('Question could not be submitted. Sign in and try again.')
    } finally { setSubmitting(false) }
  }
  return <div className="page-content experience-page answers-page"><PageIntro title="Answers" accent=""/>{authenticated && <form className="account-form creation-form" onSubmit={ask}><label>Question title<input value={question} onChange={e => setQuestion(e.target.value)} placeholder="What would you like to know?" maxLength={180} required/></label><label>Details<textarea value={questionBody} onChange={event => setQuestionBody(event.target.value)} placeholder="Add context, what you've tried, or what a good answer should cover…" rows={4}/></label><div className="creation-actions"><span></span><PrimaryButton type="submit" disabled={!question.trim() || submitting}>{submitting ? 'Publishing…' : 'Publish question'} <ArrowRight size={15}/></PrimaryButton></div></form>}{submitError && <p role="alert" className="form-error">{submitError}</p>}{loading && <div className="empty-search">Loading questions…</div>}{error && <div className="empty-search" role="alert">{error}<button onClick={retry}>Retry</button></div>}
    <div className="answer-list">{items.map(q => <article className="answer-row" key={q.id}><div>
      <DisclosureTitle id={`question-${q.id}`} open={expanded.isOpen(q.id)} onToggle={() => expanded.toggle(q.id)}>{q.title}</DisclosureTitle>
      <p>{q.author.display_name || q.author.handle} · {new Date(q.created_at).toLocaleDateString()}</p>
      <div className="answer-meta"><span><MessageCircle size={13}/>{q.answers.length} {q.answers.length === 1 ? 'answer' : 'answers'}</span>{q.answers.some(a => a.is_accepted) && <span className="accepted-label"><Check size={13}/> Answer accepted</span>}<Link className="thread-open" to={`/answers/${q.id}`}>Open page <ArrowUpRight size={11}/></Link></div>
      {expanded.isOpen(q.id) && <div id={`question-${q.id}`} className="disclosure-panel">{q.body && <p className="question-body">{q.body}</p>}<QuestionThread question={q} authenticated={authenticated} userId={userId} onChange={retry} onError={setSubmitError}/></div>}
    </div></article>)}</div>{!loading && !error && items.length === 0 && <div className="empty-search"><h3>No questions yet</h3><p>Ask a question to start a conversation.</p></div>}</div>
}

type DirectoryBlog = { id: number; slug: string; title: string; description: string; accent: string; cover: string | null; owner: { handle: string; display_name: string; avatar: string | null }; article_count: number; latest_article: { title: string; slug: string; published_at: string | null } | null }
export function BlogsPage({ authenticated }: { authenticated: boolean }) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [blogs, setBlogs] = useState<DirectoryBlog[]>([])
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [query])
  const key = `${search}|${attempt}`
  useEffect(() => {
    let active = true
    apiRequest<{ results: DirectoryBlog[] }>(`/blogs/directory/${search ? `?q=${encodeURIComponent(search)}` : ''}`)
      .then(data => { if (active) { setBlogs(data.results); setError('') } })
      .catch(() => { if (active) setError('Blogs could not be loaded.') })
      .finally(() => { if (active) setLoadedKey(key) })
    return () => { active = false }
  }, [search, key])
  const loading = loadedKey !== key
  return <div className="page-content experience-page blogs-page">
    <PageIntro title="Blogs" accent="" action={authenticated ? <Link className="experience-button" to="/studio?kind=blog&id=new"><Plus size={15}/> Start a blog</Link> : undefined}/>
    <label className="blog-search"><Search size={15}/><input type="search" aria-label="Search blogs" placeholder="Search blogs and writers" value={query} onChange={event => setQuery(event.target.value)}/></label>
    {error && <div className="empty-search" role="alert">{error} <button type="button" onClick={() => setAttempt(count => count + 1)}>Retry</button></div>}
    {loading && !error && <div className="empty-search" role="status">Loading blogs…</div>}
    <div className="blog-directory">{blogs.map(blog => <Link className={`blog-card blog-card-${blog.accent}`} key={blog.id} to={`/blogs/@${blog.owner.handle}/${blog.slug}`}>
      <div className="blog-card-cover">{blog.cover ? <img src={blog.cover} alt="" loading="lazy"/> : <span aria-hidden="true">{blog.title.slice(0, 1).toUpperCase()}</span>}</div>
      <div className="blog-card-body">
        <h3>{blog.title}</h3>
        {blog.description && <p>{blog.description}</p>}
        <div className="blog-row-byline"><span>{blog.owner.display_name || `@${blog.owner.handle}`}</span><i>·</i><span>{blog.article_count} {blog.article_count === 1 ? 'article' : 'articles'}</span></div>
        {blog.latest_article && <small className="blog-card-latest">Latest: {blog.latest_article.title}{blog.latest_article.published_at ? `, ${new Date(blog.latest_article.published_at).toLocaleDateString()}` : ''}</small>}
      </div>
    </Link>)}</div>
    {!loading && !error && blogs.length === 0 && <div className="empty-search"><h3>{search ? 'No blogs match your search' : 'No blogs yet'}</h3><p>{search ? 'Try a different name or topic.' : 'Blogs appear here once they have a published article.'}</p></div>}
  </div>
}
export function ExplorePage() {
  // The top-bar search sends people here as /explore?q=…, so the URL is the source of truth for the submitted query.
  const [searchParams, setSearchParams] = useSearchParams()
  const submittedQuery = searchParams.get('q') ?? ''
  // The field shows what was typed since the last search, or the URL's query when it changed underneath (top-bar search).
  const [draft, setDraft] = useState<{ base: string; text: string } | null>(null)
  const query = draft && draft.base === submittedQuery ? draft.text : submittedQuery
  const [kind, setKind] = useState('Everything')
  const params =`?search=${encodeURIComponent(submittedQuery)}`
  const worlds = useAPIList<{ slug: string; name: string; description: string }>(`/worlds/${params}`)
  const profiles = useAPIList<{ handle: string; display_name: string; bio: string }>(`/profiles/${params}`)
  const blogs = useAPIList<DirectoryBlog>(`/blogs/directory/${submittedQuery ? `?q=${encodeURIComponent(submittedQuery)}` : ''}`)
  const results = [
    ...(kind === 'Everything' || kind === 'World' ? worlds.items.map(item => ({ type: 'World', title: item.name, detail: item.description, path: `/worlds?world=${encodeURIComponent(item.slug)}` })) : []),
    ...(kind === 'Everything' || kind === 'Person' ? profiles.items.map(item => ({ type: 'Person', title: item.display_name || `@${item.handle}`, detail: item.bio || `@${item.handle}`, path: `/profiles/${item.handle}` })) : []),
    ...(kind === 'Everything' || kind === 'Blog' ? blogs.items.map(item => ({ type: 'Blog', title: item.title, detail: item.description, path: `/blogs/@${item.owner.handle}/${item.slug}` })) : []),
  ]
  const loading = worlds.loading || profiles.loading || blogs.loading
  const error = worlds.error || profiles.error || blogs.error
  const retry = () => { worlds.retry(); profiles.retry(); blogs.retry() }
  return <div className="page-content experience-page explore-page"><PageIntro title="Explore" accent=""/><form className="explore-search" onSubmit={event => { event.preventDefault(); const next = query.trim(); setSearchParams(next ? { q: next } : {}) }}><Search size={20}/><input type="search" aria-label="Search people, Worlds, and blogs" value={query} onChange={event => setDraft({ base: submittedQuery, text: event.target.value })} placeholder="Search people, Worlds, and articles…"/><button type="submit">Search</button></form><div className="explore-categories">{['Everything', 'World', 'Person', 'Blog'].map(t => <button type="button" key={t} className={kind === t ? 'active' : ''} aria-pressed={kind === t} onClick={() => setKind(t)}>{t === 'Everything' ? 'Everything' : `${t}s`}</button>)}</div><div className="explore-results-head"><h2>{submittedQuery ? 'Search results' : 'Public content'}</h2><span>{results.length} found</span></div>{loading && <div className="empty-search">Loading results…</div>}{error && <div className="empty-search" role="alert">{error}<button onClick={retry}>Retry</button></div>}<div className="explore-result-list">{results.map((result, index) => <Link to={result.path} className="explore-result" key={`${result.type}-${result.title}-${index}`}><span className="explore-result-icon tone-sky"><Globe2/></span><span><small>{result.type}</small><strong>{result.title}</strong><em>{result.detail}</em></span><ArrowUpRight size={17}/></Link>)}</div>{!loading && !error && results.length === 0 && <div className="empty-search"><h3>No matching content</h3></div>}</div>
}

type ProfileData = { id: number; handle: string; display_name: string; bio: string; website: string; avatar: string | null; cover: string | null; follower_count: number; following_count: number; is_following: boolean }
export function ProfilePage({ viewerId }: { viewerId: number | null }) {
  const { handle = '' } = useParams()
  // Keyed by handle so follow, menu and report state never leak from one profile to the next.
  return <ProfileView key={handle} viewerId={viewerId}/>
}
function ProfileView({ viewerId }: { viewerId: number | null }) {
  const { handle = '' } = useParams()
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [loadedProfileHandle, setLoadedProfileHandle] = useState('')
  const [pageSite, setPageSite] = useState<StudioSite | null>(null)
  const [loadedPageHandle, setLoadedPageHandle] = useState('')
  const [followId, setFollowId] = useState<number | null>(null)
  const [followAccepted, setFollowAccepted] = useState(false)
  const [followingBusy, setFollowingBusy] = useState(false)
  const [relationIds, setRelationIds] = useState<{ block: number | null; mute: number | null }>({ block: null, mute: null })
  const [menuOpen, setMenuOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('harassment')
  const [reportDetails, setReportDetails] = useState('')
  const [reportMessage, setReportMessage] = useState('')
  const [error, setError] = useState('')
  const [profileLoadError, setProfileLoadError] = useState('')
  const profileReady = loadedProfileHandle === handle && profile?.handle === handle
  const currentProfile = profileReady ? profile : null
  const posts = useAPIList<StudioPost>(`/posts/?author=${currentProfile?.id ?? 0}&visibility=public`, profileReady)
  const articles = useAPIList<StudioArticle>(`/blogs/?author=${currentProfile?.id ?? 0}&status=published`, profileReady)
  const moments = useAPIList<StudioMoment>(`/moments/?author=${currentProfile?.id ?? 0}&visibility=public`, profileReady)
  useEffect(() => {
    let active = true
    apiRequest<ProfileData>(`/profiles/${encodeURIComponent(handle)}/`).then(async data => {
      if (!active) return
      setProfile(data)
      setProfileLoadError('')
      apiRequest<StudioSite>(`/profiles/${encodeURIComponent(handle)}/page/`).then(site => { if (active) setPageSite(site) }).catch(() => { if (active) setPageSite(null) }).finally(() => { if (active) setLoadedPageHandle(handle) })
      if (viewerId !== null) {
        try { const follows = await apiRequestAllPages<{ id: number; following: number; accepted: boolean }>('/follows/'); const existing = follows.find(item => item.following === data.id); if (active) { setFollowId(existing?.id ?? null); setFollowAccepted(existing?.accepted ?? false) } }
        catch { if (active) { setFollowId(null); setFollowAccepted(false) } }
        try { const relations = await apiRequestAllPages<{ id: number; target: number; kind: 'block' | 'mute' }>('/relations/'); if (active) setRelationIds({ block: relations.find(item => item.target === data.id && item.kind === 'block')?.id ?? null, mute: relations.find(item => item.target === data.id && item.kind === 'mute')?.id ?? null }) }
        catch { if (active) setRelationIds({ block: null, mute: null }) }
      }
    }).catch(() => { if (active) { setProfileLoadError('This profile is unavailable or not public.'); setLoadedPageHandle(handle) } }).finally(() => { if (active) setLoadedProfileHandle(handle) })
    return () => { active = false }
  }, [handle, viewerId])
  const dropFollow = (wasAccepted: boolean) => {
    setFollowId(null); setFollowAccepted(false)
    setProfile(current => current ? { ...current, is_following: false, follower_count: Math.max(0, current.follower_count - (wasAccepted ? 1 : 0)) } : current)
  }
  const toggleFollow = async () => {
    if (!currentProfile || followingBusy) return
    setFollowingBusy(true); setError('')
    try {
      if (followId) { await apiRequest(`/follows/${followId}/`, { method: 'DELETE' }); dropFollow(followAccepted) }
      else {
        const result = await apiRequest<{ id: number; accepted: boolean }>('/follows/', { method: 'POST', body: JSON.stringify({ following: currentProfile.id }) })
        setFollowId(result.id); setFollowAccepted(result.accepted)
        setProfile(current => current ? { ...current, is_following: result.accepted, follower_count: current.follower_count + (result.accepted ? 1 : 0) } : current)
      }
    } catch { setError('Follow status could not be updated. Try again.') } finally { setFollowingBusy(false) }
  }
  const toggleRelation = async (kind: 'block' | 'mute') => {
    setMenuOpen(false)
    if (!currentProfile || viewerId === null) return
    const existing = relationIds[kind]
    if (kind === 'block' && !existing && !await confirmDialog({ title: `Block @${currentProfile.handle}?`, message: 'You will stop following each other and no longer see each other\u2019s content.', confirmLabel: 'Block', danger: true })) return
    setError('')
    try {
      if (existing) { await apiRequest(`/relations/${existing}/`, { method: 'DELETE' }); setRelationIds(current => ({ ...current, [kind]: null })) }
      else {
        const created = await apiRequest<{ id: number }>('/relations/', { method: 'POST', body: JSON.stringify({ target: currentProfile.id, kind }) })
        setRelationIds(current => ({ ...current, [kind]: created.id }))
        if (kind === 'block' && followId) dropFollow(followAccepted)
      }
    } catch { setError(`${kind === 'block' ? 'Block' : 'Mute'} could not be updated. Try again.`) }
  }
  const submitReport = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!currentProfile || viewerId === null) return
    setReportMessage('')
    try {
      await apiRequest('/reports/', { method: 'POST', body: JSON.stringify({ target_type: 'profile', target_id: String(currentProfile.id), reason: reportReason, details: reportDetails }) })
      setReportMessage('Report sent. Moderators will review it.'); setReportDetails(''); setReportOpen(false)
    } catch { setReportMessage('The report could not be sent. Try again.') }
  }
  const site: StudioSite | null = currentProfile ? (loadedPageHandle === handle && pageSite?.owner.handle === handle ? pageSite : {
    title: currentProfile.display_name || `@${currentProfile.handle}`, subtitle: '', show_hero: true, about: '', custom_css: '', accent: 'graphite', sections: ['about', 'writing', 'posts', 'moments', ...(currentProfile.website ? ['links' as const] : [])], elements: [], links: currentProfile.website ? [{ label: 'Website', url: currentProfile.website }] : [], visibility: 'public', updated_at: '',
    owner: { handle: currentProfile.handle, display_name: currentProfile.display_name, bio: currentProfile.bio, avatar: currentProfile.avatar, cover: currentProfile.cover, website: currentProfile.website },
    articles: articles.items, posts: posts.items, moments: moments.items,
  }) : null
  if (loadedProfileHandle === handle && profileLoadError && !currentProfile) return <div className="page-content experience-page"><PageIntro title="Profile unavailable" accent=""/><p role="alert">{profileLoadError}</p><Link className="text-link" to="/">Back to Home <ArrowRight size={14}/></Link></div>
  if (!currentProfile || !site || loadedPageHandle !== handle) return <div className="page-content experience-page"><p role="status">Loading profile…</p></div>
  const isOwner = viewerId === currentProfile.id
  const actions = <div className="pf-actions">
    <div className="pf-buttons">
      {isOwner ? <Link className="pf-btn pf-btn-primary" to={pageSite && pageSite.mode && pageSite.mode !== 'standard' ? '/studio/designer' : '/studio/page'}>Edit page</Link>
        : viewerId === null ? <Link className="pf-btn pf-btn-primary" to="/login">Sign in to follow</Link>
        : <>
          <button className={`pf-btn${followId ? '' : ' pf-btn-primary'}`} type="button" onClick={() => void toggleFollow()} disabled={followingBusy} aria-pressed={!!followId}>{followingBusy ? 'Updating…' : followId ? followAccepted ? 'Following' : 'Requested' : 'Follow'}</button>
          <div className="pf-menu" onKeyDown={event => { if (event.key === 'Escape') setMenuOpen(false) }}>
            <button className="pf-btn pf-btn-icon" type="button" aria-label="More actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}><MoreHorizontal size={18}/></button>
            {menuOpen && <>
              <button className="pf-menu-backdrop" type="button" tabIndex={-1} aria-label="Close menu" onClick={() => setMenuOpen(false)}/>
              <div className="pf-menu-panel" role="menu">
                <button type="button" role="menuitem" onClick={() => void toggleRelation('mute')}>{relationIds.mute ? 'Unmute' : 'Mute'} @{currentProfile.handle}</button>
                <button type="button" role="menuitem" className="pf-danger" onClick={() => void toggleRelation('block')}>{relationIds.block ? 'Unblock' : 'Block'} @{currentProfile.handle}</button>
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setReportOpen(true) }}>Report profile</button>
              </div>
            </>}
          </div>
        </>}
    </div>
    <div className="pf-feedback" aria-live="polite">{error && <p className="pf-error" role="alert">{error}</p>}{reportMessage && <p className="pf-note">{reportMessage}</p>}</div>
    {reportOpen && <form className="pf-report" onSubmit={event => void submitReport(event)}>
      <label>Reason<select value={reportReason} onChange={event => setReportReason(event.target.value)}><option value="spam">Spam</option><option value="harassment">Harassment</option><option value="hate">Hate or discrimination</option><option value="violence">Violence or threats</option><option value="illegal">Illegal content</option><option value="other">Other</option></select></label>
      <label>Details<textarea rows={3} maxLength={3000} value={reportDetails} onChange={event => setReportDetails(event.target.value)} placeholder="What should moderators know?"/></label>
      <div className="pf-buttons"><button className="pf-btn pf-btn-primary" type="submit">Send report</button><button className="pf-btn" type="button" onClick={() => setReportOpen(false)}>Cancel</button></div>
    </form>}
  </div>
  const details = <ul className="pf-counts" aria-label="Followers"><li><strong>{currentProfile.follower_count}</strong> {currentProfile.follower_count === 1 ? 'follower' : 'followers'}</li><li><strong>{currentProfile.following_count}</strong> following</li></ul>
  // Owners can replace the page builder with a free-form canvas or their own HTML/CSS. An empty design falls back to the standard page.
  const customCanvas = site.mode === 'canvas' && (site.canvas?.layers?.length ?? 0) > 0
  const customCode = site.mode === 'code' && !!site.custom_html?.trim()
  if (customCanvas || customCode) {
    const profile = profileFromSite(site, { followers: currentProfile.follower_count, following: currentProfile.following_count, stats: details, actions })
    // Follow, report and block must stay reachable even if the owner removes or hides the actions element.
    const actionsPlaced = customCanvas && (site.canvas?.layers ?? []).some(layer => layer.type === 'actions' && !layer.hidden)
    return <div className="profile-page profile-custom">
      {!actionsPlaced && <div className="pcv-safety">{actions}</div>}
      {customCanvas ? <ProfileCanvasView canvas={site.canvas ?? {}} profile={profile} css={site.custom_css}/> : <ProfileCodeView html={site.custom_html ?? ''} css={site.custom_css} profile={profile}/>}
    </div>
  }
  return <div className={`public-studio-page studio-theme-${site.accent} profile-page`}><StudioSiteContent site={site} actions={actions} details={details}/></div>
}
type ConversationPost = SharedPost

export function PostDetailPage({ authenticated, viewerId, onRequireAuth }: { authenticated: boolean; viewerId: number | null; onRequireAuth: () => void }) {
  const navigate = useNavigate()
  const { postId = '' } = useParams()
  const [postData, setPostData] = useState<ConversationPost | null>(null)
  const [loadedPostId, setLoadedPostId] = useState('')
  const [postErrorState, setPostErrorState] = useState<{ id: string; message: string } | null>(null)
  const [reply, setReply] = useState('')
  const [replyError, setReplyError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editBody, setEditBody] = useState('')
  const [ownerBusy, setOwnerBusy] = useState(false)
  const [ownerNotice, setOwnerNotice] = useState('')
  const postRequestKey = `${postId}:${authenticated ? 'signed-in' : 'anonymous'}`
  const post = loadedPostId === postRequestKey ? postData : null
  const loadingPost = loadedPostId !== postRequestKey
  const postError = postErrorState?.id === postId ? postErrorState.message : ''
  const replies = useAPIList<ConversationPost>(`/posts/?reply_to=${encodeURIComponent(postId)}`, !!postId && !!post)

  useEffect(() => {
    let active = true
    apiRequest<ConversationPost>(`/posts/${encodeURIComponent(postId)}/`).then(result => { if (active) setPostData(result) }).catch(caught => {
      if (active) setPostErrorState({ id: postId, message: (caught as { status?: number }).status === 404 ? 'This post is unavailable or you do not have permission to view it.' : 'The post could not be loaded. Check your connection and try again.' })
    }).finally(() => { if (active) setLoadedPostId(postRequestKey) })
    return () => { active = false }
  }, [postId, authenticated, postRequestKey])

  // A plain repost has no page of its own: show the original instead.
  useEffect(() => {
    if (post && !post.body && post.reposted_post && !isUnavailable(post.reposted_post)) navigate(`/posts/${post.reposted_post.id}`, { replace: true })
  }, [post, navigate])

  const toggleRepost = async () => {
    if (!post) return
    if (!authenticated) { onRequireAuth(); return }
    try {
      const result = await apiRequest<{ reposted: boolean; repost_count: number }>(`/posts/${post.id}/repost/`, { method: 'POST' })
      setPostData(current => current ? { ...current, reposted: result.reposted, repost_count: result.repost_count } : current)
    } catch (caught) { setOwnerNotice((caught as { message?: string }).message || 'The repost could not be saved.') }
  }

  const toggleLike = async () => {
    if (!post) return
    if (!authenticated) { onRequireAuth(); return }
    try {
      const result = await apiRequest<{ liked: boolean; like_count: number }>(`/posts/${post.id}/like/`, { method: 'POST' })
      setPostData(current => current ? { ...current, liked: result.liked, like_count: result.like_count } : current)
    } catch { setPostErrorState({ id: postId, message: 'Like status could not be saved. Try again.' }) }
  }
  const toggleBookmark = async () => {
    if (!post) return
    if (!authenticated) { onRequireAuth(); return }
    try {
      if (post.bookmarked) await apiRequest(`/posts/${post.id}/unbookmark/`, { method: 'DELETE' })
      else await apiRequest(`/posts/${post.id}/bookmark/`, { method: 'POST' })
      setPostData(current => current ? { ...current, bookmarked: !current.bookmarked } : current)
    } catch { setPostErrorState({ id: postId, message: 'Bookmark could not be saved. Try again.' }) }
  }
  const updateOwnPost = async (changes: { body?: string; visibility?: ConversationPost['visibility'] }) => {
    if (!post) return false
    setOwnerBusy(true); setOwnerNotice('')
    try {
      const updated = await apiRequest<ConversationPost>(`/posts/${post.id}/`, { method: 'PATCH', body: JSON.stringify(changes) })
      setPostData(current => current ? { ...current, ...updated } : current)
      return true
    } catch { setOwnerNotice(changes.body !== undefined ? 'The post could not be saved.' : 'Visibility could not be updated.'); return false }
    finally { setOwnerBusy(false) }
  }
  const deleteOwnPost = async () => {
    if (!post) return
    setOwnerBusy(true); setOwnerNotice('')
    try { await apiRequest<void>(`/posts/${post.id}/`, { method: 'DELETE' }); navigate('/', { replace: true }) }
    catch { setOwnerNotice('The post could not be deleted.'); setOwnerBusy(false) }
  }
  const submitReply = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!authenticated) { onRequireAuth(); return }
    if (!post || !reply.trim() || submitting) return
    setSubmitting(true); setReplyError('')
    try {
      await apiRequest('/posts/', { method: 'POST', body: JSON.stringify({ body: reply.trim(), reply_to: post.id, visibility: 'public' }) })
      setReply(''); setPostData(current => current ? { ...current, reply_count: current.reply_count + 1 } : current); replies.retry()
    } catch (caught) { setReplyError((caught as { message?: string }).message || 'Your reply could not be published. Try again.') }
    finally { setSubmitting(false) }
  }

  return <div className="page-content experience-page post-detail-page">
    <header className="post-detail-heading"><Link to="/" aria-label="Back to Home"><ArrowLeft size={18}/></Link><h1>Post</h1></header>
    {loadingPost && <div className="feed-state" role="status">Loading post…</div>}
    {postError && <div className="feed-state feed-error" role="alert">{postError}<button type="button" onClick={() => { setLoadedPostId(''); setPostErrorState(null); apiRequest<ConversationPost>(`/posts/${encodeURIComponent(postId)}/`).then(result => setPostData(result)).catch(() => setPostErrorState({ id: postId, message: 'The post could not be loaded. Try again.' })).finally(() => setLoadedPostId(postRequestKey)) }}>Retry</button></div>}
    {post && <>
      <article className="post-detail-original">
        <header><Link to={`/profiles/${post.author.handle}`} className="post-detail-avatar">{post.author.avatar ? <img src={post.author.avatar} alt=""/> : (post.author.display_name || post.author.handle).slice(0,1).toUpperCase()}</Link><div><Link to={`/profiles/${post.author.handle}`}><strong>{post.author.display_name || `@${post.author.handle}`}</strong></Link><small>@{post.author.handle}</small></div>{post.author.id === viewerId && <PostOwnerMenu postId={post.id} visibility={post.visibility} busy={ownerBusy} open={menuOpen}
            onOpenChange={open => { setMenuOpen(open); if (open) setOwnerNotice('') }}
            onEdit={() => { setEditBody(post.body); setEditing(true); setOwnerNotice('') }}
            onVisibility={visibility => void updateOwnPost({ visibility })}
            onDelete={() => void deleteOwnPost()}
            onNotice={setOwnerNotice}/>}</header>
        {editing ? <form className="post-inline-editor post-detail-editor" onSubmit={event => { event.preventDefault(); if (!editBody.trim()) return; void updateOwnPost({ body: editBody.trim() }).then(saved => { if (saved) setEditing(false) }) }}><textarea aria-label="Edit post" autoFocus maxLength={5000} rows={4} value={editBody} onChange={event => setEditBody(event.target.value)}/><div><span>{editBody.length}/5000</span><button type="button" onClick={() => setEditing(false)}>Cancel</button><button type="submit" disabled={!editBody.trim() || ownerBusy}>{ownerBusy ? 'Saving…' : 'Save changes'}</button></div></form> : <PostBody className="post-detail-body" value={post.body}/>}
        {post.repost_of !== null && <QuotedPost post={post.reposted_post}/>}
        {ownerNotice && <p className="post-owner-feedback" role="status">{ownerNotice}</p>}
        <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
        <div className="post-detail-stats"><span><strong>{post.reply_count}</strong> replies</span><span><strong>{post.repost_count}</strong> reposts</span><span><strong>{post.like_count}</strong> likes</span></div>
        <div className="post-detail-actions"><button type="button" onClick={() => void toggleLike()} aria-pressed={post.liked} className={post.liked ? 'liked' : ''}><Heart size={17} fill={post.liked ? 'currentColor' : 'none'}/> Like</button>{post.visibility === 'public' && <><button type="button" onClick={() => void toggleRepost()} aria-pressed={post.reposted} className={post.reposted ? 'reposted' : ''}><Repeat size={17}/> {post.reposted ? 'Reposted' : 'Repost'}</button><button type="button" onClick={() => { if (!authenticated) { onRequireAuth(); return } navigate(`/?quote=${post.id}`) }}><Quote size={17}/> Quote</button></>}<button type="button" onClick={() => void toggleBookmark()} aria-pressed={post.bookmarked}><Bookmark size={17} fill={post.bookmarked ? 'currentColor' : 'none'}/> {post.bookmarked ? 'Saved' : 'Save'}</button></div>
      </article>
      <section className="post-replies-section"><div className="post-replies-heading"><h2>Replies</h2><span>{post.reply_count}</span></div>
        {authenticated ? <form className="post-reply-composer" onSubmit={event => void submitReply(event)}><textarea rows={3} maxLength={5000} value={reply} onChange={event => setReply(event.target.value)} placeholder="Write a reply…" aria-label="Write a reply"/><div><small>{reply.length}/5000</small><PrimaryButton type="submit" disabled={!reply.trim() || submitting}>{submitting ? 'Replying…' : 'Reply'}</PrimaryButton></div>{replyError && <p className="form-error" role="alert">{replyError}</p>}</form> : <button className="post-reply-signin" type="button" onClick={onRequireAuth}>Sign in to reply</button>}
        {replies.loading && <p className="feed-state" role="status">Loading replies…</p>}{replies.error && <div className="feed-state feed-error" role="alert">{replies.error}<button type="button" onClick={replies.retry}>Retry</button></div>}
        <div className="post-replies-list">{replies.items.map(item => <article className="post-reply" key={item.id}><Link to={`/profiles/${item.author.handle}`} className="post-detail-avatar">{item.author.avatar ? <img src={item.author.avatar} alt=""/> : (item.author.display_name || item.author.handle).slice(0,1).toUpperCase()}</Link><div><header><Link to={`/profiles/${item.author.handle}`}><strong>{item.author.display_name || `@${item.author.handle}`}</strong></Link><small>@{item.author.handle} · {new Date(item.created_at).toLocaleString()}</small></header><PostBody className="post-reply-body" value={item.body}/><div className="post-reply-actions"><span><Heart size={13}/>{item.like_count}</span><span><MessageCircle size={13}/>{item.reply_count}</span></div></div></article>)}</div>
        {!replies.loading && !replies.error && replies.items.length === 0 && <p className="post-replies-empty">No replies yet. Start the conversation.</p>}
      </section>
    </>}
  </div>
}

export function AppealPage({ authenticated }: { authenticated: boolean }) {
  const { reportId = '' } = useParams()
  const [statement, setStatement] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [message, setMessage] = useState('')
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!authenticated || !statement.trim() || submitting) return
    setSubmitting(true); setMessage('')
    try { await apiRequest('/appeals/', { method: 'POST', body: JSON.stringify({ report: Number(reportId), statement }) }); setMessage('Your appeal has been submitted for review.'); setStatement('') }
    catch { setMessage('This report cannot be appealed from your account, or an appeal has already been submitted.') }
    finally { setSubmitting(false) }
  }
  return <div className="page-content experience-page"><PageIntro title="Appeal a decision" accent=""/><p>Appeal report #{reportId}. Explain why the decision should be reconsidered.</p>{!authenticated ? <p>Sign in to submit an appeal.</p> : <form className="account-form creation-form" onSubmit={event => void submit(event)}><label>Your statement<textarea rows={6} maxLength={3000} required value={statement} onChange={event => setStatement(event.target.value)} placeholder="Describe the context and why you are appealing…"/></label><div className="creation-actions"><span>{statement.length}/3000</span><PrimaryButton type="submit" disabled={submitting || !statement.trim()}>{submitting ? 'Submitting…' : 'Submit appeal'}</PrimaryButton></div></form>}{message && <p role="status">{message}</p>}</div>
}

type StudioSection = 'about' | 'writing' | 'posts' | 'moments' | 'links'
type StudioLink = { label: string; url: string }
type StudioDesign = Partial<Record<'font' | 'heading_font' | 'layout' | 'width' | 'density' | 'radius' | 'avatar' | 'cover_height' | 'link_style' | 'section_style' | 'heading_size' | 'text_align' | 'background_fit' | 'background' | 'text' | 'tone' | 'surface' | 'background_image', string>>
const designControls: { key: keyof StudioDesign; label: string; options: [string, string][] }[] = [
  { key: 'layout', label: 'Layout', options: [['sidebar-left', 'Profile on the left'], ['sidebar-right', 'Profile on the right'], ['stacked', 'Profile above content'], ['centered', 'Centered']] },
  { key: 'width', label: 'Page width', options: [['narrow', 'Narrow'], ['normal', 'Standard'], ['wide', 'Wide'], ['full', 'Edge to edge']] },
  { key: 'density', label: 'Spacing', options: [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['airy', 'Airy']] },
  { key: 'font', label: 'Body font', options: [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Monospace'], ['rounded', 'Rounded'], ['display', 'Geometric']] },
  { key: 'heading_font', label: 'Heading font', options: [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Monospace'], ['rounded', 'Rounded'], ['display', 'Geometric']] },
  { key: 'heading_size', label: 'Heading size', options: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] },
  { key: 'text_align', label: 'Text alignment', options: [['left', 'Left'], ['center', 'Centered']] },
  { key: 'radius', label: 'Corners', options: [['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round']] },
  { key: 'avatar', label: 'Photo shape', options: [['circle', 'Circle'], ['rounded', 'Rounded square'], ['square', 'Square']] },
  { key: 'cover_height', label: 'Cover height', options: [['short', 'Short'], ['medium', 'Medium'], ['tall', 'Tall']] },
  { key: 'section_style', label: 'Sections', options: [['plain', 'Plain'], ['cards', 'Cards'], ['outlined', 'Outlined']] },
  { key: 'link_style', label: 'Links', options: [['underline', 'Underlined'], ['plain', 'Plain'], ['pill', 'Pills']] },
]
const designColors: { key: 'background' | 'text' | 'tone' | 'surface'; label: string }[] = [
  { key: 'background', label: 'Page background' }, { key: 'text', label: 'Text' }, { key: 'tone', label: 'Accent' }, { key: 'surface', label: 'Cards and panels' },
]
const normalizeDesign = (design: StudioDesign | undefined) => JSON.stringify(Object.entries(design || {}).filter(([, value]) => value).sort(([a], [b]) => a.localeCompare(b)))
function designAttributes(design: StudioDesign | undefined) {
  const value = design || {}
  const style: Record<string, string> = {}
  if (value.background) style['--studio-page-bg'] = value.background
  if (value.text) style['--studio-page-text'] = value.text
  if (value.tone) { style['--studio-tone'] = value.tone; style['--studio-tone-soft'] = `color-mix(in srgb, ${value.tone} 14%, ${value.background || 'var(--studio-page-bg)'})` }
  if (value.background || value.text) { style['--studio-page-muted'] = 'color-mix(in srgb, var(--studio-page-text) 62%, var(--studio-page-bg))'; style['--studio-page-line'] = 'color-mix(in srgb, var(--studio-page-text) 16%, var(--studio-page-bg))' }
  if (value.surface) style['--pf-surface'] = value.surface
  if (value.background_image) style.backgroundImage = `url("${value.background_image}")`
  const data: Record<string, string> = {}
  for (const control of designControls) if (value[control.key]) data[`data-${control.key.replace('_', '-')}`] = value[control.key] as string
  if (value.background_fit) data['data-background-fit'] = value.background_fit
  return { style: style as React.CSSProperties, data }
}
type StudioElementType = 'heading' | 'text' | 'button' | 'image' | 'divider' | 'spacer' | 'quote' | 'html'
type StudioElement = { id: string; type: StudioElementType; content: string; url?: string; alt?: string; align: 'left' | 'center' | 'right'; size: 'small' | 'medium' | 'large'; level?: 2 | 3 }
type StudioArticle = { title: string; slug: string; excerpt: string; body: string; cover: string | null; path?: string | null; published_at: string | null }
type StudioPost = { id: number; body: string; created_at: string; like_count: number; reply_count: number }
type StudioMoment = { id: number; caption: string; media: string; media_type: 'image' | 'video'; alt_text: string }
type StudioSite = {
  mode?: ProfileMode; canvas?: ProfileCanvas; custom_html?: string
  title: string; subtitle: string; show_hero?: boolean; design?: StudioDesign; about: string; custom_css: string; accent: string; sections: StudioSection[]; elements: StudioElement[]; links: StudioLink[]; visibility: 'public' | 'private'; updated_at: string
  owner: { handle: string; display_name: string; bio: string; avatar: string | null; cover: string | null; website: string }
  articles: StudioArticle[]; posts: StudioPost[]; moments: StudioMoment[]
}

const studioSectionOptions: { key: StudioSection; label: string; description: string }[] = [
  { key: 'about', label: 'About', description: 'A short introduction' },
  { key: 'writing', label: 'Writing', description: 'Published blog articles' },
  { key: 'posts', label: 'Posts', description: 'Public notes from your feed' },
  { key: 'moments', label: 'Moments', description: 'Active public photos and videos' },
  { key: 'links', label: 'Links', description: 'Your external destinations' },
]
const studioThemes = [{ key: 'graphite', label: 'Graphite' }, { key: 'stone', label: 'Stone' }, { key: 'olive', label: 'Olive' }, { key: 'clay', label: 'Clay' }]
const studioElementOptions: { type: StudioElementType; label: string; hint: string }[] = [
  { type: 'heading', label: 'Heading', hint: 'A title or section heading' },
  { type: 'text', label: 'Text', hint: 'A paragraph of writing' },
  { type: 'button', label: 'Button', hint: 'A link with a clear action' },
  { type: 'image', label: 'Image', hint: 'An image from a web address' },
  { type: 'quote', label: 'Quote', hint: 'A featured passage' },
  { type: 'divider', label: 'Divider', hint: 'A simple visual break' },
  { type: 'spacer', label: 'Spacer', hint: 'Add breathing room' },
  { type: 'html', label: 'Custom HTML', hint: 'Your own markup, sandboxed' },
]

function makeStudioElement(type: StudioElementType): StudioElement {
  const defaults: Record<StudioElementType, string> = {
    heading: 'A new heading', text: 'Write something worth sharing.', button: 'Explore more',
    image: '', quote: 'A thought worth keeping.', divider: '', spacer: '', html: '<p>Write your own HTML here.</p>',
  }
  return { id: `page-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, type, content: defaults[type], align: 'left', size: 'medium', ...(type === 'heading' ? { level: 2 as const } : {}), ...(type === 'button' || type === 'image' ? { url: '' } : {}), ...(type === 'image' ? { alt: '' } : {}) }
}

function StudioElementView({ element, editing = false, selected = false, onSelect }: { element: StudioElement; editing?: boolean; selected?: boolean; onSelect?: () => void }) {
  const style = { textAlign: element.align } as const
  const content = element.content || (element.type === 'image' ? '' : ' ')
  const className = `studio-element studio-element-${element.type} studio-element-${element.size}${selected ? ' is-selected' : ''}`
  const inner = (() => {
    if (element.type === 'heading') return element.level === 3 ? <h3>{content}</h3> : <h2>{content}</h2>
    if (element.type === 'text') return <p>{content}</p>
    if (element.type === 'button') return element.url && !editing ? <a href={element.url} target="_blank" rel="noreferrer">{content}</a> : <span className="studio-button-label">{content}</span>
    if (element.type === 'image') return element.url ? <img src={element.url} alt={element.alt || ''} loading="lazy"/> : <div className="studio-image-empty">Add an image URL in the element settings</div>
    if (element.type === 'quote') return <blockquote>{content}</blockquote>
    if (element.type === 'divider') return <hr/>
    if (element.type === 'html') return <SandboxedHtml html={element.content} title="Custom HTML"/>
    return <div aria-hidden="true" className="studio-element-spacer"/>
  })()
  return <div className={className} style={style} onClick={editing ? onSelect : undefined} onKeyDown={editing ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect?.() } } : undefined} role={editing ? 'button' : undefined} tabIndex={editing ? 0 : undefined} aria-label={editing ? `Select ${element.type} element` : undefined}>{inner}</div>
}

function formatPageDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Published'
}
function linkHost(url: string) { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }
function StudioSiteContent({ site, actions, details, editing = false, selectedElementId, onElementSelect, onElementDrop }: { site: StudioSite; actions?: React.ReactNode; details?: React.ReactNode; editing?: boolean; selectedElementId?: string | null; onElementSelect?: (id: string) => void; onElementDrop?: (index: number, type: StudioElementType | null, id: string | null) => void }) {
  const ownerName = site.owner.display_name || `@${site.owner.handle}`
  // When the page title is just the owner's name, the name itself is the heading; otherwise the title leads the content.
  const titleIsName = !site.title.trim() || site.title === ownerName || site.title === 'Untitled site'
  // The hero is the cover plus avatar, name, handle and bio. Follow/edit controls, counts and the website link always stay.
  const showHero = site.show_hero !== false
  const filled: Record<StudioSection, boolean> = { about: !!site.about, writing: site.articles.length > 0, posts: site.posts.length > 0, moments: site.moments.length > 0, links: site.links.length > 0 }
  // Visitors only see sections that have something in them; the editor shows every enabled section.
  const sections = site.sections.filter(section => editing || filled[section])
  const dropSlot = (index: number) => editing ? <div className="studio-drop-slot" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const type = event.dataTransfer.getData('application/x-studio-type') as StudioElementType | ''; const id = event.dataTransfer.getData('application/x-studio-id'); if (type || id) onElementDrop?.(index, type || null, id || null) }}><span>Drop here</span></div> : null
  const heading = (title: string, count?: number) => <div className="studio-public-heading"><h2>{title}</h2>{count ? <span className="pf-count">{count}</span> : null}</div>
  const empty = (text: string) => editing ? <p className="studio-empty-content">{text}</p> : null
  const look = designAttributes(site.design)
  return <div className="studio-frame"><div className={`studio-site-root pf${showHero ? '' : ' pf-compact'}`} style={look.style} {...look.data}>
    {site.custom_css && <style>{scopeCss(site.custom_css)}</style>}
    <header className="studio-site-header">
      <Link to="/" className="studio-site-brand">Elsewhere</Link>
      <nav aria-label="Page sections">{sections.map(section => <a key={section} href={`#studio-${section}`}>{studioSectionOptions.find(option => option.key === section)?.label}</a>)}</nav>
    </header>
    {showHero && <div className="studio-site-cover">{site.owner.cover && <img src={site.owner.cover} alt=""/>}</div>}
    <div className="pf-layout">
      <aside className="studio-site-owner pf-rail" aria-label="Profile">
        {showHero ? <>
          {site.owner.avatar ? <img className="pf-avatar" src={site.owner.avatar} alt=""/> : <span className="pf-avatar" aria-hidden="true">{ownerName.replace('@', '').slice(0, 1).toUpperCase()}</span>}
          <div className="pf-identity">
            {titleIsName ? <h1 className="pf-name">{ownerName}</h1> : <p className="pf-name">{ownerName}</p>}
            {site.owner.display_name && <p className="pf-handle">@{site.owner.handle}</p>}
          </div>
          {site.owner.bio && <p className="pf-bio">{site.owner.bio}</p>}
        </> : titleIsName && <h1 className="sr-only">{ownerName}</h1>}
        {details}
        {actions}
        {site.owner.website && <a className="studio-site-home-link" href={site.owner.website} target="_blank" rel="noreferrer">{linkHost(site.owner.website) || 'Website'} <ArrowUpRight size={14}/></a>}
      </aside>
      <main className="studio-site-main">
        {(!titleIsName || site.subtitle) && <section className="studio-site-hero">
          {!titleIsName && <h1>{site.title}</h1>}
          {site.subtitle && <p className="studio-site-subtitle">{site.subtitle}</p>}
        </section>}
        {dropSlot(0)}
        {site.elements?.map((element, index) => <Fragment key={element.id}>
          <div className={`studio-builder-element${selectedElementId === element.id ? ' is-selected' : ''}`} draggable={editing} onDragStart={event => { event.dataTransfer.setData('application/x-studio-id', element.id); event.dataTransfer.effectAllowed = 'move' }} onClick={editing ? () => onElementSelect?.(element.id) : undefined}>
            <StudioElementView element={element} editing={editing} selected={selectedElementId === element.id} onSelect={() => onElementSelect?.(element.id)}/>
          </div>
          {dropSlot(index + 1)}
        </Fragment>)}
        {!editing && sections.length === 0 && !site.elements?.length && <p className="studio-empty-content pf-blank">Nothing has been added to this page yet.</p>}
        {sections.map(section => {
          if (section === 'about') return <section className="studio-public-section" id="studio-about" key={section}>{heading('About')}{site.about ? <p className="studio-about-copy">{site.about}</p> : empty('Write a short introduction in Page settings.')}</section>
          if (section === 'writing') return <section className="studio-public-section" id="studio-writing" key={section}>{heading('Writing', site.articles.length)}{site.articles.length ? <div className="studio-writing-list">{site.articles.map(article => <article key={article.slug}><time className="pf-date">{formatPageDate(article.published_at)}</time><div className="pf-article"><h3>{article.title}</h3>{article.excerpt && <p>{article.excerpt}</p>}<details><summary>Read article</summary><div className="studio-article-body"><MarkdownPreview value={article.body}/></div></details></div>{article.cover && <img src={article.cover} alt="" loading="lazy"/>}</article>)}</div> : empty('Published articles appear here.')}</section>
          if (section === 'posts') return <section className="studio-public-section" id="studio-posts" key={section}>{heading('Posts', site.posts.length)}{site.posts.length ? <div className="studio-post-list">{site.posts.map(post => <article key={post.id}><Link to={`/posts/${post.id}`} className="studio-post-link"><p>{post.body}</p><div className="studio-post-meta"><time dateTime={post.created_at}>{formatPageDate(post.created_at)}</time><span><Heart size={13}/>{post.like_count}</span><span><MessageCircle size={13}/>{post.reply_count}</span></div></Link></article>)}</div> : empty('Public posts appear here.')}</section>
          if (section === 'moments') return <section className="studio-public-section" id="studio-moments" key={section}>{heading('Moments', site.moments.length)}{site.moments.length ? <div className="studio-moment-grid">{site.moments.map(moment => <figure key={moment.id}>{moment.media_type === 'video' ? <video src={moment.media} controls preload="metadata" aria-label={moment.alt_text || moment.caption || 'Shared video'}/> : <img src={moment.media} alt={moment.alt_text || moment.caption || 'Shared moment'} loading="lazy"/>}{moment.caption && <figcaption>{moment.caption}</figcaption>}</figure>)}</div> : empty('Active public moments appear here.')}</section>
          return <section className="studio-public-section" id="studio-links" key={section}>{heading('Links', site.links.length)}{site.links.length ? <div className="studio-link-list">{site.links.map((item, index) => <a key={`${item.url}-${index}`} href={item.url} target="_blank" rel="noreferrer"><span>{item.label}</span><small>{linkHost(item.url)}</small><ArrowUpRight size={16}/></a>)}</div> : empty('Add links in Page settings.')}</section>
        })}
        <footer className="studio-site-footer"><span>Made on Elsewhere</span><Link to="/">Explore Elsewhere</Link></footer>
      </main>
    </div>
  </div></div>
}
export function ProfilePageEditor({ authenticated, handle }: { authenticated: boolean; handle: string }) {
  const navigate = useNavigate()
  const [siteTitle, setSiteTitle] = useState('Untitled site')
  const [subtitle, setSubtitle] = useState('')
  const [showHero, setShowHero] = useState(true)
  const [design, setDesign] = useState<StudioDesign>({})
  const [about, setAbout] = useState('')
  const [customCss, setCustomCss] = useState('')
  const [publicPage, setPublicPage] = useState(true)
  const [accent, setAccent] = useState('graphite')
  const [sections, setSections] = useState<StudioSection[]>(['about', 'writing', 'posts'])
  const [links, setLinks] = useState<StudioLink[]>([])
  const [siteContent, setSiteContent] = useState<StudioSite | null>(null)
  const [elements, setElements] = useState<StudioElement[]>([])
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null)
  const [loadedHandle, setLoadedHandle] = useState('')
  const [savingSite, setSavingSite] = useState(false)
  const [siteError, setSiteError] = useState('')
  const [siteLoadError, setSiteLoadError] = useState('')
  const [savedSite, setSavedSite] = useState(false)

  const applySite = useCallback((site: StudioSite) => {
    setSiteTitle(site.title); setSubtitle(site.subtitle); setShowHero(site.show_hero !== false); setDesign(site.design || {}); setAbout(site.about); setCustomCss(site.custom_css); setAccent(site.accent); setSections(site.sections); setElements(site.elements || []); setLinks(site.links); setPublicPage(site.visibility === 'public'); setSiteContent(site)
  }, [])
  const loadSite = useCallback(async () => {
    setLoadedHandle(''); setSiteLoadError('')
    try {
      const site = await apiRequest<StudioSite>('/studio/site/')
      applySite(site)
    } catch { setSiteLoadError('Studio could not be loaded. Check your connection and retry.') }
    finally { setLoadedHandle(handle) }
  }, [handle, applySite])
  useEffect(() => {
    if (!authenticated) return
    let active = true
    apiRequest<StudioSite>('/studio/site/').then(site => {
      if (!active) return
      applySite(site)
    }).catch(() => { if (active) setSiteLoadError('Studio could not be loaded. Check your connection and retry.') }).finally(() => { if (active) setLoadedHandle(handle) })
    return () => { active = false }
  }, [authenticated, handle, applySite])

  const saveSite = async () => {
    if (!authenticated || loadedHandle !== handle || siteContent?.owner.handle !== handle || savingSite || !siteTitle.trim()) return
    setSavingSite(true); setSavedSite(false); setSiteError('')
    try {
      const saved = await apiRequest<StudioSite>('/studio/site/', { method: 'PATCH', body: JSON.stringify({ title: siteTitle.trim(), subtitle: subtitle.trim(), show_hero: showHero, design: Object.fromEntries(Object.entries(design).filter(([, value]) => value)), about: about.trim(), custom_css: customCss, accent, sections, elements, links, visibility: publicPage ? 'public' : 'private' }) })
      applySite(saved); setSavedSite(true)
    } catch (caught) {
      const details = (caught as { details?: { [key: string]: unknown } }).details
      const firstError = details && Object.values(details).flat().find(value => typeof value === 'string')
      setSiteError(typeof firstError === 'string' ? firstError : details && Object.values(details).flat(2).find(value => typeof value === 'string') as string | undefined || 'Studio changes could not be saved. Check your fields and try again.')
    } finally { setSavingSite(false) }
  }
  const addElement = (type: StudioElementType, index = elements.length) => {
    if (elements.length >= 40) { setSiteError('A Page can contain up to 40 elements.'); return }
    const element = makeStudioElement(type)
    setElements(current => [...current.slice(0, index), element, ...current.slice(index)])
    setSelectedElementId(element.id); setSavedSite(false); setSiteError('')
  }
  const dropElement = (index: number, type: StudioElementType | null, id: string | null) => {
    if (type) { addElement(type, index); return }
    if (!id) return
    setElements(current => {
      const from = current.findIndex(element => element.id === id)
      if (from < 0) return current
      const next = [...current]
      const [moved] = next.splice(from, 1)
      const target = Math.max(0, Math.min(index > from ? index - 1 : index, next.length))
      next.splice(target, 0, moved)
      return next
    })
    setSavedSite(false)
  }
  const updateElement = (id: string, patch: Partial<StudioElement>) => { setElements(current => current.map(element => element.id === id ? { ...element, ...patch } : element)); setSavedSite(false) }
  const moveElement = (offset: number) => {
    if (!selectedElementId) return
    setElements(current => { const index = current.findIndex(element => element.id === selectedElementId); const nextIndex = index + offset; if (index < 0 || nextIndex < 0 || nextIndex >= current.length) return current; const next = [...current]; [next[index], next[nextIndex]] = [next[nextIndex], next[index]]; return next })
    setSavedSite(false)
  }
  const removeElement = () => { setElements(current => current.filter(element => element.id !== selectedElementId)); setSelectedElementId(null); setSavedSite(false) }
  const selectedElement = elements.find(element => element.id === selectedElementId) || null
  const siteReady = authenticated && loadedHandle === handle && siteContent?.owner.handle === handle
  const previewSite: StudioSite = {
    title: siteReady ? siteTitle : 'Untitled site', subtitle: siteReady ? subtitle : '', show_hero: showHero, design, about: siteReady ? about : '', custom_css: siteReady ? customCss : '', accent: siteReady ? accent : 'graphite', sections: siteReady ? sections : ['about', 'writing', 'posts'], elements: siteReady ? elements : [], links: siteReady ? links : [], visibility: siteReady && publicPage ? 'public' : 'private', updated_at: siteContent?.updated_at || '',
    owner: siteReady && siteContent ? siteContent.owner : { handle, display_name: '', bio: '', avatar: null, cover: null, website: '' },
    articles: siteReady ? siteContent?.articles || [] : [], posts: siteReady ? siteContent?.posts || [] : [], moments: siteReady ? siteContent?.moments || [] : [],
  }
  const loadingSite = authenticated && loadedHandle !== handle
  const [panel, setPanel] = useState<'add' | 'page' | 'design' | 'code'>('add')
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [leftOpen, setLeftOpen] = useState(false)
  const [rightOpen, setRightOpen] = useState(false)
  const dirty = siteReady && siteContent !== null && JSON.stringify({ title: siteTitle, subtitle, show_hero: showHero, design: normalizeDesign(design), about, custom_css: customCss, accent, sections, elements, links, visibility: publicPage ? 'public' : 'private' }) !== JSON.stringify({ title: siteContent.title, subtitle: siteContent.subtitle, show_hero: siteContent.show_hero !== false, design: normalizeDesign(siteContent.design), about: siteContent.about, custom_css: siteContent.custom_css, accent: siteContent.accent, sections: siteContent.sections, elements: siteContent.elements || [], links: siteContent.links, visibility: siteContent.visibility })
  const saveRef = useRef(saveSite)
  useEffect(() => { saveRef.current = saveSite })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void saveRef.current() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])
  const touch = () => setSavedSite(false)
  const moveSection = (key: StudioSection, offset: number) => {
    setSections(current => { const index = current.indexOf(key); const next = index + offset; if (index < 0 || next < 0 || next >= current.length) return current; const copy = [...current]; [copy[index], copy[next]] = [copy[next], copy[index]]; return copy })
    touch()
  }
  const toggleSection = (key: StudioSection) => { setSections(current => current.includes(key) ? current.filter(section => section !== key) : [...current, key]); touch() }
  const orderedSections = [...sections.filter(key => studioSectionOptions.some(option => option.key === key)), ...studioSectionOptions.map(option => option.key).filter(key => !sections.includes(key))]
  const toneColors: Record<string, string> = { graphite: '#2f5d5a', stone: '#5d6359', olive: '#46634c', clay: '#7a5648' }
  const glyph = (type: StudioElementType) => type === 'heading' ? 'H' : type === 'text' ? '¶' : type === 'button' ? '↗' : type === 'image' ? '▧' : type === 'quote' ? '“' : type === 'divider' ? '―' : type === 'html' ? '</>' : '↕'
  const status = savingSite ? 'Saving…' : dirty ? 'Unsaved changes' : savedSite ? 'Saved' : 'All changes saved'
  const selectElement = (id: string | null) => { setSelectedElementId(id); if (id) setRightOpen(true) }
  const pick = (element: StudioElement) => element.type[0].toUpperCase() + element.type.slice(1)
  return <div className="pb-root" data-device={device}>
    <header className="pb-bar">
      <div className="pb-bar-group">
        <Link className="pb-back" to="/studio" onClick={event => { if (!dirty) return; event.preventDefault(); void confirmDialog({ title: 'Leave without saving?', message: 'Your changes will be lost.', confirmLabel: 'Leave', danger: true }).then(leave => { if (leave) navigate('/studio') }) }}><ArrowLeft size={16}/> Studio</Link>
        <div className="pb-heading"><h1>Profile page</h1><span className={`pb-status${dirty ? ' is-dirty' : ''}`} role="status">{status}</span></div>
      </div>
      <div className="pb-segment" role="group" aria-label="Preview width">
        <button type="button" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}>Desktop</button>
        <button type="button" aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')}>Mobile</button>
      </div>
      <div className="pb-bar-group pb-bar-end">
        <button className="pb-toggle-panel" type="button" aria-expanded={leftOpen} onClick={() => { setLeftOpen(open => !open); setRightOpen(false) }}>Tools</button>
        <button className="pb-toggle-panel" type="button" aria-expanded={rightOpen} onClick={() => { setRightOpen(open => !open); setLeftOpen(false) }}>Settings</button>
        <button className="pb-visibility" type="button" role="switch" aria-checked={publicPage} onClick={() => { setPublicPage(value => !value); touch() }} disabled={!siteReady}><span className="pb-visibility-dot" aria-hidden="true"/>{publicPage ? 'Public' : 'Private'}</button>
        <Link className="pb-ghost" to="/studio/designer">Canvas &amp; code <ArrowUpRight size={13}/></Link>
        {siteReady && publicPage && <Link className="pb-ghost" to={`/profiles/${encodeURIComponent(handle)}`} target="_blank">View page <ArrowUpRight size={13}/></Link>}
        <button className="pb-save" type="button" onClick={() => void saveSite()} disabled={!siteReady || savingSite || !siteTitle.trim() || !dirty}>{savingSite ? 'Saving…' : 'Save'}</button>
      </div>
    </header>
    {(siteLoadError || siteError || loadingSite) && <div className="pb-notices">
      {siteLoadError && <p className="pb-notice is-error" role="alert">{siteLoadError} <button type="button" onClick={() => void loadSite()}>Retry</button></p>}
      {siteError && <p className="pb-notice is-error" role="alert">{siteError}</p>}
      {loadingSite && <p className="pb-notice" role="status">Loading your page…</p>}
    </div>}
    <div className="pb-body" data-left={leftOpen} data-right={rightOpen}>
      <aside className="pb-panel pb-left" aria-label="Page tools">
        <div className="pb-tabs" role="tablist"><button type="button" role="tab" aria-selected={panel === 'add'} onClick={() => setPanel('add')}>Add</button><button type="button" role="tab" aria-selected={panel === 'page'} onClick={() => setPanel('page')}>Page</button><button type="button" role="tab" aria-selected={panel === 'design'} onClick={() => setPanel('design')}>Design</button><button type="button" role="tab" aria-selected={panel === 'code'} onClick={() => setPanel('code')}>Code</button></div>
        {panel === 'design' ? <div className="pb-scroll">
          <p className="pb-help">Everything here is optional. Leave a setting on Default to keep the standard look.</p>
          {designControls.map(control => <label className="pb-field" key={control.key}>{control.label}<select value={design[control.key] || ''} onChange={event => { setDesign(current => ({ ...current, [control.key]: event.target.value })); touch() }} disabled={!siteReady}><option value="">Default</option>{control.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>)}
          <fieldset className="pb-field"><legend>Colours</legend><div className="pb-colors">{designColors.map(color => <div className="pb-color" key={color.key}><input type="color" aria-label={color.label} value={design[color.key] || (color.key === 'text' ? '#263233' : color.key === 'tone' ? '#315f5d' : '#fbfcfb')} onChange={event => { setDesign(current => ({ ...current, [color.key]: event.target.value })); touch() }} disabled={!siteReady}/><span>{color.label}</span>{design[color.key] && <button type="button" onClick={() => { setDesign(current => ({ ...current, [color.key]: '' })); touch() }}>Reset</button>}</div>)}</div></fieldset>
          <label className="pb-field">Background image<input type="url" placeholder="https://" maxLength={500} value={design.background_image || ''} onChange={event => { setDesign(current => ({ ...current, background_image: event.target.value })); touch() }} disabled={!siteReady}/><small>An https address. It shows behind your page.</small></label>
          {design.background_image && <label className="pb-field">Background image fit<select value={design.background_fit || ''} onChange={event => { setDesign(current => ({ ...current, background_fit: event.target.value })); touch() }}><option value="">Cover the page</option><option value="tile">Tile</option><option value="fixed">Stay fixed while scrolling</option></select></label>}
          <button type="button" className="pb-reset" onClick={() => { setDesign({}); touch() }} disabled={!siteReady || !Object.values(design).some(Boolean)}>Reset all design settings</button>
        </div> : panel === 'code' ? <div className="pb-scroll">
          <label className="pb-field">Custom CSS<textarea className="pb-code" rows={16} maxLength={30000} value={customCss} onChange={event => { setCustomCss(event.target.value); touch() }} placeholder={'.pf-name { letter-spacing: .05em; }\n@media (max-width: 700px) {\n  .pf-rail { text-align: center; }\n}'} disabled={!siteReady} spellCheck={false}/><small>{customCss.length.toLocaleString()} / 30,000. Rules apply only to your page. You can use @media, @supports and @keyframes, and https:// images in url().</small></label>
          <details className="pb-advanced"><summary>Class names you can style</summary><p className="pb-help"><code>.pf-name</code> <code>.pf-handle</code> <code>.pf-bio</code> <code>.pf-avatar</code> <code>.pf-rail</code> <code>.pf-btn</code> <code>.studio-site-cover</code> <code>.studio-site-hero</code> <code>.studio-public-section</code> <code>.studio-public-heading</code> <code>.studio-writing-list article</code> <code>.studio-post-list article</code> <code>.studio-moment-grid img</code> <code>.studio-link-list a</code> <code>.studio-element</code> <code>.studio-element-heading</code> <code>.studio-element-text</code> <code>.studio-element-button</code> <code>.studio-site-footer</code>. Use <code>body</code> or <code>:root</code> to style the whole page.</p></details>
          <p className="pb-help">For your own markup, add a <strong>Custom HTML</strong> element from the Add tab. It runs in a sandbox: no scripts, forms or access to your account, so it can't affect the rest of Elsewhere.</p>
        </div> : panel === 'add' ? <div className="pb-scroll">
          <p className="pb-help">Drag an element onto the page, or select one to add it at the end.</p>
          <div className="pb-tools">{studioElementOptions.map(option => <button key={option.type} type="button" className="pb-tool" draggable={siteReady} disabled={!siteReady || elements.length >= 40} onClick={() => { addElement(option.type); setLeftOpen(false) }} onDragStart={event => { event.dataTransfer.setData('application/x-studio-type', option.type); event.dataTransfer.effectAllowed = 'copy' }}><span className="pb-tool-glyph" aria-hidden="true">{glyph(option.type)}</span><span className="pb-tool-copy"><strong>{option.label}</strong><small>{option.hint}</small></span></button>)}</div>
          <p className="pb-meter">{elements.length} of 40 elements used</p>
        </div> : <div className="pb-scroll">
          <label className="pb-field">Page title<input maxLength={120} value={siteTitle} onChange={event => { setSiteTitle(event.target.value); touch() }} disabled={!siteReady}/><small>Leave it as your name to use your name as the heading.</small></label>
          <label className="pb-check"><input type="checkbox" checked={showHero} onChange={event => { setShowHero(event.target.checked); touch() }} disabled={!siteReady}/><span><strong>Show cover and profile header</strong><small>Your cover image, photo, name, handle and bio. Turn it off to start with your own content; follow and edit buttons stay.</small></span></label>
          <label className="pb-field">Tagline<input maxLength={180} value={subtitle} onChange={event => { setSubtitle(event.target.value); touch() }} disabled={!siteReady}/></label>
          <label className="pb-field">About<textarea maxLength={3000} rows={5} value={about} onChange={event => { setAbout(event.target.value); touch() }} disabled={!siteReady}/><small>{about.length} / 3000</small></label>
          <fieldset className="pb-field pb-tone"><legend>Tone</legend><div className="pb-swatches">{studioThemes.map(theme => <button type="button" key={theme.key} className="pb-swatch" style={{ background: toneColors[theme.key] }} aria-label={`${theme.label} tone`} aria-pressed={accent === theme.key} title={theme.label} onClick={() => { setAccent(theme.key); touch() }} disabled={!siteReady}/>)}</div></fieldset>
          <fieldset className="pb-field"><legend>Sections</legend><ul className="pb-sections">{orderedSections.map(key => { const option = studioSectionOptions.find(item => item.key === key)!; const on = sections.includes(key); return <li key={key}><label><input type="checkbox" checked={on} onChange={() => toggleSection(key)} disabled={!siteReady}/><span><strong>{option.label}</strong><small>{option.description}</small></span></label>{on && <span className="pb-reorder"><button type="button" aria-label={`Move ${option.label} up`} onClick={() => moveSection(key, -1)} disabled={sections[0] === key}>↑</button><button type="button" aria-label={`Move ${option.label} down`} onClick={() => moveSection(key, 1)} disabled={sections[sections.length - 1] === key}>↓</button></span>}</li> })}</ul></fieldset>

        </div>}
      </aside>
      <section className="pb-stage" aria-label="Page preview">
        <div className={`pb-sheet studio-theme-${previewSite.accent}`}><StudioSiteContent site={previewSite} editing selectedElementId={selectedElementId} onElementSelect={selectElement} onElementDrop={dropElement}/></div>
      </section>
      <aside className="pb-panel pb-right" aria-label="Element settings">
        <div className="pb-panel-head"><h2>{selectedElement ? `${pick(selectedElement)} settings` : 'Element settings'}</h2></div>
        <div className="pb-scroll">{selectedElement ? <>
          <div className="pb-actions"><button type="button" onClick={() => moveElement(-1)} disabled={elements[0]?.id === selectedElement.id}>Move up</button><button type="button" onClick={() => moveElement(1)} disabled={elements[elements.length - 1]?.id === selectedElement.id}>Move down</button><button type="button" className="pb-danger" onClick={removeElement}>Remove</button></div>
          {selectedElement.type === 'html' && <label className="pb-field">HTML<textarea className="pb-code" rows={14} maxLength={30000} spellCheck={false} value={selectedElement.content} onChange={event => updateElement(selectedElement.id, { content: event.target.value })}/><small>{selectedElement.content.length.toLocaleString()} / 30,000. Scripts, forms and frames are removed. Images need https.</small></label>}
          {(selectedElement.type === 'heading' || selectedElement.type === 'text' || selectedElement.type === 'button' || selectedElement.type === 'quote') && <label className="pb-field">{selectedElement.type === 'button' ? 'Button label' : 'Text'}<textarea rows={selectedElement.type === 'text' || selectedElement.type === 'quote' ? 6 : 2} maxLength={3000} value={selectedElement.content} onChange={event => updateElement(selectedElement.id, { content: event.target.value })}/></label>}
          {(selectedElement.type === 'button' || selectedElement.type === 'image') && <label className="pb-field">{selectedElement.type === 'button' ? 'Link URL' : 'Image URL'}<input type="url" value={selectedElement.url || ''} onChange={event => updateElement(selectedElement.id, { url: event.target.value })} placeholder="https://"/></label>}
          {selectedElement.type === 'image' && <label className="pb-field">Image description<input value={selectedElement.alt || ''} maxLength={250} onChange={event => updateElement(selectedElement.id, { alt: event.target.value })}/><small>Read aloud by screen readers.</small></label>}
          {selectedElement.type === 'heading' && <label className="pb-field">Heading size<select value={selectedElement.level || 2} onChange={event => updateElement(selectedElement.id, { level: Number(event.target.value) as 2 | 3 })}><option value={2}>Large</option><option value={3}>Small</option></select></label>}
          {!['divider', 'spacer', 'html'].includes(selectedElement.type) && <div className="pb-pair"><label className="pb-field">Alignment<select value={selectedElement.align} onChange={event => updateElement(selectedElement.id, { align: event.target.value as StudioElement['align'] })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label><label className="pb-field">Size<select value={selectedElement.size} onChange={event => updateElement(selectedElement.id, { size: event.target.value as StudioElement['size'] })}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label></div>}
        </> : <p className="pb-help">Select an element on the page to change its text, link, alignment and size.</p>}</div>
      </aside>
    </div>
  </div>
}
type StudioPageRecord = { id: number; title: string; slug: string; description: string; content: { id: string; type: string; text: string; url?: string; alt?: string; level?: number }[]; custom_css?: string; custom_html?: string; status: 'draft' | 'published' | 'archived'; visibility: 'private' | 'unlisted' | 'public'; published_at: string | null; updated_at: string }

export function PublicStudioPagePage() {
  const { handle = '', slug = '' } = useParams()
  const [page, setPage] = useState<StudioPageRecord | null>(null)
  const [notFound, setNotFound] = useState(false)
  useEffect(() => { let active = true; apiRequest<StudioPageRecord>(`/studio/pages/${encodeURIComponent(handle)}/${encodeURIComponent(slug)}/`).then(result => { if (active) setPage(result) }).catch(() => { if (active) setNotFound(true) }); return () => { active = false } }, [handle, slug])
  if (notFound) return <div className="studio-public-page-view"><h1>Page not found</h1><Link to="/">Return to Elsewhere</Link></div>
  if (!page) return <div className="studio-public-page-view"><p>Loading page…</p></div>
  return <article className="studio-public-page-view studio-frame">{page.custom_css && <style>{scopeCss(page.custom_css, '.studio-public-page-view')}</style>}<header><Link to={`/profiles/${encodeURIComponent(handle)}`}>@{handle}</Link><span>Elsewhere page</span></header><main><h1>{page.title}</h1>{page.description && <p className="studio-public-description">{page.description}</p>}{page.content.map(block => <section key={block.id} className={`studio-public-block studio-public-block-${block.type}`}>{block.type === 'heading' ? block.level === 3 ? <h3>{block.text}</h3> : <h2>{block.text}</h2> : block.type === 'quote' ? <blockquote>{block.text}</blockquote> : block.type === 'image' ? <figure><img src={block.url} alt={block.alt || ''}/></figure> : block.type === 'button' ? <a href={block.url} target="_blank" rel="noreferrer">{block.text}</a> : block.type === 'divider' ? <hr/> : block.type === 'html' ? <SandboxedHtml html={block.text} title="Custom HTML"/> : <MarkdownPreview value={block.text}/>}</section>)}{page.custom_html && <SandboxedHtml html={page.custom_html} title="Custom page content"/>}</main></article>
}

export function PublicStudioSitePage() {
  const { handle = '' } = useParams()
  const [site, setSite] = useState<StudioSite | null>(null)
  const [loadedHandle, setLoadedHandle] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    apiRequest<StudioSite>(`/studio/sites/${encodeURIComponent(handle)}/`).then(result => {
      if (active) { setSite(result); setError('') }
    }).catch(caught => {
      if (active) setError((caught as { status?: number }).status === 404 ? 'This Studio site is unavailable.' : 'This Studio site could not be loaded. Please try again.')
    }).finally(() => { if (active) setLoadedHandle(handle) })
    return () => { active = false }
  }, [handle])
  const loading = loadedHandle !== handle
  if (loading) return <div className="page-content experience-page"><p role="status">Loading Studio site…</p></div>
  if (!site || error) return <div className="page-content experience-page"><PageIntro title="Studio site unavailable" accent=""/><p role="status">{error || 'This Studio site is unavailable.'}</p><Link className="text-link" to="/">Back to Elsewhere <ArrowRight size={15}/></Link></div>
  return <div className={`public-studio-page studio-theme-${site.accent}`}><StudioSiteContent site={site}/></div>
}

export function WelcomePage({ user, onComplete }: { user: CurrentUser; onComplete: (user: CurrentUser) => void }) {
  const [step, setStep] = useState<0 | 1>(0)
  const [displayName, setDisplayName] = useState(user.display_name)
  const [bio, setBio] = useState(user.bio)
  const [website, setWebsite] = useState(user.website)
  const [pageTitle, setPageTitle] = useState(user.display_name ? `${user.display_name}'s Page` : `@${user.handle}`)
  const [subtitle, setSubtitle] = useState('')
  const [pageAbout, setPageAbout] = useState(user.bio)
  const [accent, setAccent] = useState('graphite')
  const [sections, setSections] = useState<StudioSection[]>(['about', 'writing', 'posts', 'moments'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const finish = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      await apiRequest('/auth/me/', { method: 'PATCH', body: JSON.stringify({ display_name: displayName.trim(), bio: bio.trim(), website: website.trim() }) })
      await apiRequest('/studio/site/', { method: 'PATCH', body: JSON.stringify({ title: pageTitle.trim() || `@${user.handle}`, subtitle: subtitle.trim(), about: pageAbout.trim(), custom_css: '', accent, sections, links: website.trim() ? [{ label: 'Website', url: website.trim() }] : [], visibility: 'public' }) })
      const completed = await apiRequest<CurrentUser>('/auth/onboarding/complete/', { method: 'POST' })
      onComplete(completed)
    } catch (caught) {
      const details = (caught as { details?: Record<string, unknown> }).details
      const firstError = details && Object.values(details).flat().find(value => typeof value === 'string')
      setError(typeof firstError === 'string' ? firstError : 'Your setup could not be saved. Check the fields and try again.')
    } finally { setBusy(false) }
  }

  return <main className="welcome-page">
    <header className="welcome-header"><Link to="/" className="welcome-brand"><ElsewhereMark className="welcome-mark"/> elsewhere</Link><span>Account setup</span></header>
    <div className="welcome-layout">
      <section className="welcome-copy"><p>Welcome, @{user.handle}.</p><h1>{step === 0 ? 'Make yourself at home.' : 'Give your Page a shape.'}</h1><p>{step === 0 ? 'Set up the details people will see when they find you.' : 'Your Page brings your posts, writing and moments together. You can redesign it any time.'}</p><div className="welcome-progress" aria-label={`Step ${step + 1} of 2`}><span className={step === 0 ? 'active' : 'complete'}/><span className={step === 1 ? 'active' : ''}/></div><small>Step {step + 1} of 2</small></section>
      <form className="welcome-form" onSubmit={event => { event.preventDefault(); if (step === 0) { setPageTitle(displayName.trim() ? `${displayName.trim()}'s Page` : `@${user.handle}`); setPageAbout(bio); setStep(1) } else void finish() }}>
        {step === 0 ? <>
          <label>Display name<input maxLength={80} value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="How should people know you?"/></label>
          <label>About you<textarea rows={4} maxLength={280} value={bio} onChange={event => setBio(event.target.value)} placeholder="A few words about yourself…"/><small>{bio.length}/280</small></label>
          <label>Website <span>Optional</span><input type="url" value={website} onChange={event => setWebsite(event.target.value)} placeholder="https://example.com"/></label>
          <button className="welcome-primary" type="submit">Continue <ArrowRight size={16}/></button>
        </> : <>
          <label>Page name<input required maxLength={120} value={pageTitle} onChange={event => setPageTitle(event.target.value)} placeholder="Your Page"/></label>
          <label>Tagline<input maxLength={180} value={subtitle} onChange={event => setSubtitle(event.target.value)} placeholder="What do you share here?"/></label>
          <label>Page introduction<textarea rows={3} maxLength={3000} value={pageAbout} onChange={event => setPageAbout(event.target.value)} placeholder="Introduce your Page…"/></label>
          <div className="welcome-theme-field"><span>Page tone</span><div className="swatch-picker">{studioThemes.map(theme => <button type="button" key={theme.key} aria-label={`${theme.label} theme`} aria-pressed={accent === theme.key} className={`swatch swatch-${theme.key} ${accent === theme.key ? 'chosen' : ''}`} onClick={() => setAccent(theme.key)}/>)}</div></div>
          <div className="welcome-sections"><span>Show on your Page</span>{studioSectionOptions.map(option => <label key={option.key}><input type="checkbox" checked={sections.includes(option.key)} onChange={() => setSections(current => current.includes(option.key) ? current.filter(item => item !== option.key) : [...current, option.key])}/><span>{option.label}</span></label>)}</div>
          <div className="welcome-form-actions"><button className="welcome-back" type="button" onClick={() => setStep(0)} disabled={busy}>Back</button><button className="welcome-primary" type="submit" disabled={busy || !pageTitle.trim()}>{busy ? 'Setting things up…' : 'Create my Page'} <ArrowRight size={16}/></button></div>
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
    </div>
  </main>
}

function ControlCenterDataPanel({ section, reloadKey }: { section: string; reloadKey: number }) {
  type Member = { id: number; handle: string; display_name: string; email: string; is_active: boolean; is_staff: boolean; date_joined: string }
  type FederationInstance = { id: number; domain: string; software: string; software_version: string; is_blocked: boolean; last_seen_at: string | null; created_at: string }
  type WorldRoles = { results: { world_id: number; world_name: string; owner_id: number; members: { user_id: number; handle: string; role: 'owner' | 'moderator' | 'member' }[] }[] }
  type AuditEvent = { id: number; action: string; actor: string | null; target_type: string; target_id: string; metadata: Record<string, unknown>; ip_address: string | null; created_at: string }
  type Overview = { instance: { name: string; description: string; maintenance_mode: boolean; external_api_enabled: boolean; third_party_registration_enabled: boolean }; counts: Record<string, number> }
  type StorageStatus = { provider: string; backend: string; configured: boolean; bucket: string | null; endpoint_host: string | null; region: string | null; credentials_present: boolean | null; checked_at: string }
  const [data, setData] = useState<unknown>(null)
  const [loadedKey, setLoadedKey] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<number | null>(null)
  const key = `${section}:${query}`
  const path = section === 'Overview' ? '/control-center/overview/'
    : section === 'Members' ? `/control-center/members/?limit=100&q=${encodeURIComponent(query)}`
      : section === 'Federation' ? '/control-center/federation/'
        : section === 'Storage & media' ? '/control-center/storage/'
          : section === 'Roles & permissions' ? '/control-center/world-roles/'
            : section === 'Audit log' ? '/control-center/audit-events/?limit=100'
              : '/health/'
  useEffect(() => {
    let active = true
    apiRequest<unknown>(path).then(result => { if (active) { setData(result); setLoadedKey(key); setError('') } }).catch(() => { if (active) { setData(null); setLoadedKey(key); setError(`${section} data could not be loaded. Check administrator permissions.`) } })
    return () => { active = false }
  }, [path, key, section, reloadKey])
  const loading = loadedKey !== key
  const updateMember = async (member: Member) => {
    setBusy(member.id); setError('')
    try {
      const updated = await apiRequest<Member>(`/control-center/members/${member.id}/`, { method: 'PATCH', body: JSON.stringify({ is_active: !member.is_active }) })
      setData((current: unknown) => { const result = current as { count: number; results: Member[] } | null; return result ? { ...result, results: result.results.map(item => item.id === updated.id ? updated : item) } : result })
    } catch { setError('Member status could not be updated.') }
    finally { setBusy(null) }
  }
  const updateFederation = async (instance: FederationInstance) => {
    setBusy(instance.id); setError('')
    try {
      const updated = await apiRequest<FederationInstance>(`/control-center/federation/${instance.id}/`, { method: 'PATCH', body: JSON.stringify({ is_blocked: !instance.is_blocked }) })
      setData((current: unknown) => Array.isArray(current) ? current.map(item => (item as FederationInstance).id === updated.id ? updated : item) : current)
    } catch { setError('Remote instance status could not be updated.') }
    finally { setBusy(null) }
  }
  const updateWorldRole = async (worldId: number, userId: number, role: 'moderator' | 'member') => {
    setBusy(userId); setError('')
    try {
      await apiRequest('/control-center/world-roles/', { method: 'PATCH', body: JSON.stringify({ world_id: worldId, user_id: userId, role }) })
      setData((current: unknown) => { const result = current as WorldRoles | null; return result ? { ...result, results: result.results.map(world => world.world_id === worldId ? { ...world, members: world.members.map(member => member.user_id === userId ? { ...member, role } : member) } : world) } : result })
    } catch { setError('World role could not be updated.') }
    finally { setBusy(null) }
  }
  if (loading) return <section className="admin-card"><p>Loading {section.toLowerCase()}…</p></section>
  if (error) return <section className="admin-card"><p role="alert">{error}</p></section>
  if (section === 'Overview') {
    const overview = data as Overview
    return <section className="admin-card"><div className="admin-card-head"><h2>{overview.instance.name}</h2><span>{overview.instance.maintenance_mode ? 'Maintenance mode' : 'Operational'}</span></div><p>{overview.instance.description}</p><div className="control-center-counts">{Object.entries(overview.counts).map(([name, count]) => <div key={name}><strong>{count.toLocaleString()}</strong><small>{name.replaceAll('_', ' ')}</small></div>)}</div></section>
  }
  if (section === 'System health') {
    const health = data as { status: string; instance: string }
    return <section className="admin-card"><div className="admin-card-head"><h2>Application health</h2><span>{health.status}</span></div><div className="health-row"><span>Database-backed health endpoint</span><strong>{health.status}</strong></div><div className="health-row"><span>Instance</span><strong>{health.instance}</strong></div></section>
  }
  if (section === 'Members') {
    const members = data as { count: number; results: Member[] }
    return <section className="admin-card"><div className="admin-card-head"><h2>Member directory</h2><span>{members.count} total</span></div><label className="inline-search"><Search size={14}/><input aria-label="Search members" placeholder="Search handle, name or email" value={query} onChange={event => setQuery(event.target.value)}/></label>{members.results.map(member => <article className="moderation-row" key={member.id}><div><strong>{member.display_name || member.handle} · @{member.handle}</strong><small>{member.email} · Joined {new Date(member.date_joined).toLocaleDateString()} · {member.is_staff ? 'Staff' : 'Member'}</small></div><div className="moderation-actions"><button disabled={busy === member.id || (member.is_staff && member.is_active)} onClick={() => void updateMember(member)}>{member.is_active ? 'Suspend' : 'Reactivate'}</button></div></article>)}{members.results.length === 0 && <p>No matching members.</p>}</section>
  }
  if (section === 'Federation') {
    const instances = data as FederationInstance[]
    return <section className="admin-card"><div className="admin-card-head"><h2>Remote instances</h2><span>{instances.length} known</span></div>{instances.map(instance => <article className="moderation-row" key={instance.id}><div><strong>{instance.domain}</strong><small>{instance.software || 'Unknown software'} {instance.software_version} · Last seen {instance.last_seen_at ? new Date(instance.last_seen_at).toLocaleString() : 'Never'}</small></div><div className="moderation-actions"><button disabled={busy === instance.id} onClick={() => void updateFederation(instance)}>{instance.is_blocked ? 'Unblock' : 'Block'}</button></div></article>)}{instances.length === 0 && <p>No remote instances have connected.</p>}</section>
  }
  if (section === 'Storage & media') {
    const storage = data as StorageStatus
    return <section className="admin-card"><div className="admin-card-head"><h2>Media storage</h2><span>{storage.configured ? 'Configured' : 'Needs configuration'}</span></div><div className="health-row"><span>Provider</span><strong>{storage.provider}</strong></div><div className="health-row"><span>Backend</span><strong>{storage.backend}</strong></div>{storage.bucket && <div className="health-row"><span>Bucket</span><strong>{storage.bucket}</strong></div>}{storage.endpoint_host && <div className="health-row"><span>Endpoint</span><strong>{storage.endpoint_host}</strong></div>}{storage.region && <div className="health-row"><span>Region</span><strong>{storage.region}</strong></div>}{storage.credentials_present !== null && <div className="health-row"><span>Credentials</span><strong>{storage.credentials_present ? 'Present' : 'Missing'}</strong></div>}<p>Secrets are never displayed in Control Center.</p></section>
  }
  if (section === 'Roles & permissions') {
    const roles = data as WorldRoles
    return <section className="admin-card"><div className="admin-card-head"><h2>World roles</h2><span>{roles.results.length} Worlds</span></div><p>World owners and moderators manage their own communities. Instance-wide staff access is controlled separately.</p>{roles.results.map(world => <div className="world-role-group" key={world.world_id}><strong>{world.world_name}</strong>{world.members.map(member => <label className="health-row" key={member.user_id}><span>@{member.handle}{member.user_id === world.owner_id ? ' · Owner' : ''}</span><select aria-label={`Role for ${member.handle} in ${world.world_name}`} value={member.role} disabled={member.user_id === world.owner_id || busy === member.user_id} onChange={event => void updateWorldRole(world.world_id, member.user_id, event.target.value as 'member' | 'moderator')}><option value="member">Member</option><option value="moderator">Moderator</option><option value="owner" disabled>Owner</option></select></label>)}</div>)}{roles.results.length === 0 && <p>No Worlds have been created.</p>}</section>
  }
  const events = data as AuditEvent[]
  return <section className="admin-card"><div className="admin-card-head"><h2>Audit events</h2><span>{events.length} recent</span></div>{events.map(event => <article className="moderation-row" key={event.id}><div><strong>{event.action}</strong><small>{event.actor ? `@${event.actor}` : 'System'} · {event.target_type} {event.target_id} · {new Date(event.created_at).toLocaleString()}</small></div></article>)}{events.length === 0 && <p>No audit events recorded yet.</p>}</section>
}

export function ControlCenterPage({ authenticated }: { authenticated: boolean }) {
  type Settings = { name: string; description: string; external_api_enabled: boolean; api_docs_public: boolean; third_party_registration_enabled: boolean; default_rate_limit: number; maintenance_mode: boolean; require_email_verification: boolean }
  const [section, setSection] = useState('Overview')
  const [panelReload, setPanelReload] = useState(0)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [moderationReports, setModerationReports] = useState<{ id: number; target_type: string; target_id: string; reason: string; details: string; status: string; created_at: string; reporter: number }[]>([])
  const [moderationAppeals, setModerationAppeals] = useState<{ id: number; report: number; statement: string; status: string; created_at: string }[]>([])
  const [moderationBusy, setModerationBusy] = useState<number | null>(null)
  const [issuedResetLink, setIssuedResetLink] = useState<{ id: number; link: string } | null>(null)
  const [verificationRequests, setVerificationRequests] = useState<{ id: number; handle: string; display_name: string; email: string; created_at: string }[]>([])
  const [verificationBusy, setVerificationBusy] = useState<number | null>(null)
  type OAuthApplication = { id: number; name: string; client_id: string; redirect_uris: string[]; scopes: string[]; rate_limit_per_hour: number; is_active: boolean; created_at: string; last_used_at: string | null }
  const [oauthApplications, setOauthApplications] = useState<OAuthApplication[]>([])
  const [oauthName, setOauthName] = useState('')
  const [oauthRedirectUris, setOauthRedirectUris] = useState('')
  const [oauthRateLimit, setOauthRateLimit] = useState(1200)
  const [oauthSecret, setOauthSecret] = useState<{ name: string; client_id: string; client_secret: string } | null>(null)
  const [oauthBusy, setOauthBusy] = useState(false)
  const [oauthRateDrafts, setOauthRateDrafts] = useState<Record<number, number>>({})
  const sections = ['Overview', 'Members', 'Moderation', 'Verification', 'Federation', 'OAuth applications', 'Storage & media', 'System health', 'API configuration', 'Roles & permissions', 'Audit log']
  const load = async () => {
    try {
      const instance = await apiRequest<Settings>('/instance/settings/')
      setSettings(instance)
      setError('')
    } catch {
      setError('Control Center data could not be loaded. Sign in with an instance administrator account.')
    }
  }
  useEffect(() => {
    if (!authenticated) return
    let active = true
    apiRequest<Settings>('/instance/settings/').then(instance => {
      if (!active) return
      setSettings(instance)
    }).catch(() => {
      if (active) setError('Control Center data could not be loaded. Sign in with an instance administrator account.')
    })
    return () => { active = false }
  }, [authenticated])
  useEffect(() => {
    if (!authenticated || section !== 'Moderation') return
    let active = true
    Promise.all([
      apiRequest<APIPage<typeof moderationReports[number]>>('/reports/'),
      apiRequest<APIPage<typeof moderationAppeals[number]>>('/appeals/'),
    ]).then(([reports, appeals]) => { if (active) { setModerationReports(reports.results); setModerationAppeals(appeals.results) } }).catch(() => { if (active) setError('Moderation queues could not be loaded. Check staff permissions.') })
    return () => { active = false }
  }, [authenticated, section])
  useEffect(() => {
    if (!authenticated || section !== 'Verification') return
    let active = true
    apiRequest<{ results: typeof verificationRequests }>('/control-center/verifications/').then(result => { if (active) setVerificationRequests(result.results) }).catch(() => { if (active) setError('Verification requests could not be loaded.') })
    return () => { active = false }
  }, [authenticated, section])
  useEffect(() => {
    if (!authenticated || section !== 'OAuth applications') return
    let active = true
    apiRequest<APIPage<OAuthApplication>>('/oauth/applications/').then(page => {
      const applications = page.results
      if (active) {
        setOauthApplications(applications)
        setOauthRateDrafts(Object.fromEntries(applications.map(application => [application.id, application.rate_limit_per_hour])))
      }
    }).catch(() => { if (active) setError('OAuth applications could not be loaded. Check administrator permissions.') })
    return () => { active = false }
  }, [authenticated, section])
  const reviewReport = async (id: number, status: 'reviewing' | 'resolved' | 'dismissed') => {
    setModerationBusy(id); setError('')
    try { const updated = await apiRequest<typeof moderationReports[number]>(`/reports/${id}/review/`, { method: 'POST', body: JSON.stringify({ status }) }); setModerationReports(current => current.map(report => report.id === id ? updated : report)) }
    catch { setError('The report could not be updated. Check staff permissions.') }
    finally { setModerationBusy(null) }
  }
  const reviewAppeal = async (id: number, status: 'accepted' | 'rejected') => {
    setModerationBusy(id); setError('')
    try { const updated = await apiRequest<typeof moderationAppeals[number]>(`/appeals/${id}/review/`, { method: 'POST', body: JSON.stringify({ status }) }); setModerationAppeals(current => current.map(appeal => appeal.id === id ? updated : appeal)) }
    catch { setError('The appeal could not be updated. Check staff permissions.') }
    finally { setModerationBusy(null) }
  }
  const reviewVerification = async (id: number, decision: 'approve' | 'reject') => {
    setVerificationBusy(id); setError('')
    try {
      const reviewed = await apiRequest<{ reset_link?: string }>(`/control-center/verifications/${id}/`, { method: 'POST', body: JSON.stringify({ decision }) })
      if (reviewed.reset_link) setIssuedResetLink({ id, link: reviewed.reset_link })
      setVerificationRequests(current => current.filter(item => item.id !== id))
    } catch { setError('The password reset request could not be reviewed.') }
    finally { setVerificationBusy(null) }
  }
  const createOAuthApplication = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!oauthName.trim() || oauthBusy) return
    setOauthBusy(true); setError(''); setOauthSecret(null)
    try {
      const created = await apiRequest<OAuthApplication & { client_secret: string }>('/oauth/applications/', { method: 'POST', body: JSON.stringify({ name: oauthName.trim(), redirect_uris: oauthRedirectUris.split('\n').map(uri => uri.trim()).filter(Boolean), scopes: ['read'], rate_limit_per_hour: oauthRateLimit }) })
      setOauthApplications(current => [created, ...current])
      setOauthRateDrafts(current => ({ ...current, [created.id]: created.rate_limit_per_hour }))
      setOauthSecret({ name: created.name, client_id: created.client_id, client_secret: created.client_secret })
      setOauthName(''); setOauthRedirectUris('')
    } catch { setError('The application could not be created. Check its name, HTTPS redirect URIs, registration setting, and rate limit.') }
    finally { setOauthBusy(false) }
  }
  const saveOAuthRateLimit = async (application: OAuthApplication) => {
    const rateLimit = oauthRateDrafts[application.id]
    if (!Number.isInteger(rateLimit) || rateLimit < 1 || rateLimit > 100000) { setError('Per-application rate limits must be between 1 and 100000 requests per hour.'); return }
    setOauthBusy(true); setError('')
    try {
      const updated = await apiRequest<OAuthApplication>(`/oauth/applications/${application.id}/`, { method: 'PATCH', body: JSON.stringify({ rate_limit_per_hour: rateLimit }) })
      setOauthApplications(current => current.map(item => item.id === updated.id ? updated : item))
    } catch { setError('The application rate limit could not be saved.') }
    finally { setOauthBusy(false) }
  }
  const revokeOAuthApplication = async (application: OAuthApplication) => {
    if (oauthBusy || !application.is_active) return
    setOauthBusy(true); setError('')
    try {
      const updated = await apiRequest<OAuthApplication>(`/oauth/applications/${application.id}/`, { method: 'PATCH', body: JSON.stringify({ is_active: false }) })
      setOauthApplications(current => current.map(item => item.id === updated.id ? updated : item))
    } catch { setError('The application could not be revoked.') }
    finally { setOauthBusy(false) }
  }
  const save = async () => {
    if (!settings || saving) return
    setSaving(true); setSaved(false); setError('')
    try {
      const updated = await apiRequest<Settings>('/instance/settings/', { method: 'PATCH', body: JSON.stringify(settings) })
      setSettings(updated); setSaved(true)
    } catch {
      setError('Settings were not saved. Check administrator permissions and try again.')
    } finally { setSaving(false) }
  }
  const update = <K extends keyof Settings,>(key: K, value: Settings[K]) => setSettings(current => current ? { ...current, [key]: value } : current)
  return <div className="admin-shell"><aside className="admin-sidebar"><Link to="/" className="admin-back">← Back to Elsewhere</Link><div className="admin-brand"><span className="instance-avatar">e.</span><span><strong>Instance</strong><small>CONTROL CENTER</small></span></div><nav>{sections.map(name => <button key={name} className={section === name ? 'active' : ''} onClick={() => { setSection(name); setSaved(false); setOauthSecret(null) }}>{name}</button>)}</nav></aside><main className="admin-main"><header className="admin-topbar"><div><span>Control Center <ChevronRight size={14}/>{section}</span></div>{authenticated && <button className="toolbar-link" onClick={() => { void load(); setPanelReload(value => value + 1); if (section === 'Verification') apiRequest<{ results: typeof verificationRequests }>('/control-center/verifications/').then(result => setVerificationRequests(result.results)).catch(() => setError('Verification requests could not be loaded.')) }}>Refresh</button>}</header><div className="admin-content"><div className="admin-page-heading"><div><h1>{section}</h1></div></div>{!authenticated && <div className="api-notice" role="status">Sign in with an instance administrator account to access Control Center.</div>}{error && <div className="api-notice" role="alert">{error}</div>}{authenticated && (section === 'Overview' || section === 'System health' || section === 'Members' || section === 'Federation' || section === 'Storage & media' || section === 'Roles & permissions' || section === 'Audit log') ? <ControlCenterDataPanel section={section} reloadKey={panelReload}/> : authenticated && section === 'Verification' ? <div className="moderation-queues"><section className="admin-card api-settings"><div className="admin-card-head"><h2>Signup email verification</h2><span>{settings?.require_email_verification ? 'Required' : 'Optional'}</span></div><div className="admin-setting-row"><div><strong>Require email verification before sign-in</strong><small>Disabled by default. When enabled, new accounts receive a verification email and cannot sign in until verified.</small></div><button className={`toggle-switch ${settings?.require_email_verification ? 'on' : ''}`} aria-label="Toggle required email verification" aria-pressed={!!settings?.require_email_verification} disabled={!settings} onClick={() => update('require_email_verification', !settings?.require_email_verification)}/></div><div className="admin-save-row"><span>{saved ? 'Settings saved' : 'Changes are saved to the instance database.'}</span><PrimaryButton onClick={() => void save()} disabled={saving || !settings}>{saving ? 'Saving…' : 'Save settings'}</PrimaryButton></div></section><section className="admin-card"><div className="admin-card-head"><h2>Password reset requests</h2><span>{verificationRequests.length} awaiting review</span></div><p>The account receives an in-app notification after review. If this instance sends email, the one-time link is emailed to the account; otherwise it is shown here once, for you to pass to the owner. Verify the requester through an independent channel before approving; approval grants control of the account password.</p>{issuedResetLink && <div role="status" className="admin-reset-link"><strong>One-time reset link (valid 24 hours). Give it only to the account owner.</strong><input readOnly aria-label="Reset link" value={issuedResetLink.link} onFocus={event => event.currentTarget.select()}/><button type="button" onClick={() => { void navigator.clipboard?.writeText(issuedResetLink.link) }}>Copy</button><button type="button" onClick={() => setIssuedResetLink(null)}>Dismiss</button></div>}{verificationRequests.length === 0 ? <p>No pending password reset requests.</p> : verificationRequests.map(item => <article className="moderation-row" key={item.id}><div><strong>{item.display_name || item.handle} · @{item.handle}</strong><small>{item.email} · Requested {new Date(item.created_at).toLocaleString()}</small></div><div className="moderation-actions"><button disabled={verificationBusy === item.id} onClick={() => void reviewVerification(item.id, 'approve')}>Approve</button><button disabled={verificationBusy === item.id} onClick={() => void reviewVerification(item.id, 'reject')}>Decline</button></div></article>)}</section></div> : authenticated && section === 'Moderation' ? <div className="moderation-queues"><section className="admin-card"><div className="admin-card-head"><h2>Reports</h2><span>{moderationReports.filter(report => ['open', 'reviewing'].includes(report.status)).length} active</span></div>{moderationReports.length === 0 ? <p>No reports in the queue.</p> : moderationReports.map(report => <article className="moderation-row" key={report.id}><div><strong>Report #{report.id} · {report.reason}</strong><small>{report.target_type} {report.target_id} · {report.status} · {new Date(report.created_at).toLocaleString()}</small>{report.details && <p>{report.details}</p>}</div><div className="moderation-actions"><button disabled={moderationBusy === report.id} onClick={() => void reviewReport(report.id, 'reviewing')}>Review</button><button disabled={moderationBusy === report.id} onClick={() => void reviewReport(report.id, 'resolved')}>Resolve</button><button disabled={moderationBusy === report.id} onClick={() => void reviewReport(report.id, 'dismissed')}>Dismiss</button></div></article>)}</section><section className="admin-card"><div className="admin-card-head"><h2>Appeals</h2><span>{moderationAppeals.filter(appeal => appeal.status === 'open').length} open</span></div>{moderationAppeals.length === 0 ? <p>No appeals submitted.</p> : moderationAppeals.map(appeal => <article className="moderation-row" key={appeal.id}><div><strong>Appeal #{appeal.id} · Report #{appeal.report}</strong><small>{appeal.status} · {new Date(appeal.created_at).toLocaleString()}</small><p>{appeal.statement}</p></div><div className="moderation-actions"><button disabled={moderationBusy === appeal.id} onClick={() => void reviewAppeal(appeal.id, 'accepted')}>Accept</button><button disabled={moderationBusy === appeal.id} onClick={() => void reviewAppeal(appeal.id, 'rejected')}>Reject</button></div></article>)}</section></div> : authenticated && section === 'OAuth applications' ? <div className="moderation-queues"><section className="admin-card"><div className="admin-card-head"><h2>Register an application</h2><span>Read-only API access</span></div><form className="account-form oauth-create-form" onSubmit={event => void createOAuthApplication(event)}><label>Application name<input required maxLength={100} value={oauthName} onChange={event => setOauthName(event.target.value)} placeholder="e.g. Personal dashboard"/></label><label>Redirect URIs <small>One HTTPS URL per line. Optional for client credentials.</small><textarea rows={3} value={oauthRedirectUris} onChange={event => setOauthRedirectUris(event.target.value)} placeholder="https://example.com/oauth/callback"/></label><label>Requests per hour<input type="number" min={1} max={100000} required value={oauthRateLimit} onChange={event => setOauthRateLimit(Number(event.target.value))}/></label><p>Only the <strong>read</strong> scope is currently available. Client secrets are displayed once after creation.</p><button className="write-button" type="submit" disabled={oauthBusy || !oauthName.trim() || !settings?.third_party_registration_enabled}>{oauthBusy ? 'Creating…' : 'Create application'}</button>{!settings?.third_party_registration_enabled && <small>Enable third-party application registration in API configuration first.</small>}</form>{oauthSecret && <div className="oauth-secret-panel" role="status"><strong>Save this client secret now</strong><p>Elsewhere stores only its hash. This value cannot be shown again.</p><label>Application<input readOnly value={oauthSecret.name}/></label><label>Client ID<input readOnly value={oauthSecret.client_id}/></label><label>Client secret<input readOnly value={oauthSecret.client_secret}/></label><button className="toolbar-link" type="button" onClick={() => setOauthSecret(null)}>I have saved the secret</button></div>}</section><section className="admin-card"><div className="admin-card-head"><h2>Registered applications</h2><span>{oauthApplications.filter(application => application.is_active).length} active</span></div>{oauthApplications.length === 0 ? <p>No OAuth applications have been registered.</p> : oauthApplications.map(application => <article className="moderation-row oauth-application-row" key={application.id}><div><strong>{application.name}</strong><small>Client ID: {application.client_id}</small><small>{application.is_active ? 'Active' : 'Revoked'} · Created {new Date(application.created_at).toLocaleDateString()} · Last used {application.last_used_at ? new Date(application.last_used_at).toLocaleString() : 'Never'}</small><label>Requests per hour<input type="number" min={1} max={100000} value={oauthRateDrafts[application.id] ?? application.rate_limit_per_hour} disabled={!application.is_active || oauthBusy} onChange={event => setOauthRateDrafts(current => ({ ...current, [application.id]: Number(event.target.value) }))}/></label><span>Scope: {application.scopes.join(', ') || 'None'}</span></div><div className="moderation-actions"><button disabled={oauthBusy || !application.is_active || oauthRateDrafts[application.id] === application.rate_limit_per_hour} onClick={() => void saveOAuthRateLimit(application)}>Save limit</button><button disabled={oauthBusy || !application.is_active} onClick={() => void revokeOAuthApplication(application)}>Revoke</button></div></article>)}</section></div> : authenticated && section === 'API configuration' && settings ? <section className="admin-card api-settings"><div className="admin-setting-row"><div><strong>External API access</strong><small>First-party API and federation routes remain separate.</small></div><button className={`toggle-switch ${settings.external_api_enabled ? 'on' : ''}`} aria-label="Toggle external API access" aria-pressed={settings.external_api_enabled} onClick={() => update('external_api_enabled', !settings.external_api_enabled)}/></div><div className="admin-setting-row"><div><strong>Public API documentation</strong></div><button className={`toggle-switch ${settings.api_docs_public ? 'on' : ''}`} aria-label="Toggle public API docs" aria-pressed={settings.api_docs_public} onClick={() => update('api_docs_public', !settings.api_docs_public)}/></div><div className="admin-setting-row"><div><strong>Third-party application registration</strong><small>Allow staff to register OAuth applications.</small></div><button className={`toggle-switch ${settings.third_party_registration_enabled ? 'on' : ''}`} aria-label="Toggle third-party application registration" aria-pressed={settings.third_party_registration_enabled} onClick={() => update('third_party_registration_enabled', !settings.third_party_registration_enabled)}/></div><div className="admin-setting-row"><div><strong>Per-application rate limits</strong><small>Set a separate hourly request limit for each registered client.</small></div><button className="toolbar-link" type="button" onClick={() => setSection('OAuth applications')}>Manage applications</button></div><div className="admin-setting-row"><div><strong>Maintenance mode</strong></div><button className={`toggle-switch ${settings.maintenance_mode ? 'on' : ''}`} aria-label="Toggle maintenance mode" aria-pressed={settings.maintenance_mode} onClick={() => update('maintenance_mode', !settings.maintenance_mode)}/></div><div className="admin-save-row"><span>{saved ? 'Settings saved' : 'Changes are saved to the instance database.'}</span><PrimaryButton onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</PrimaryButton></div></section> : authenticated && section === 'API configuration' ? <div className="empty-search">Loading instance settings…</div> : authenticated && <section className="admin-card admin-placeholder"><h2>{section}</h2><p>Choose a management section.</p></section>}</div></main></div>
}

export function NotFoundPage() { return <div className="page-content experience-page"><PageIntro title="Page not found" accent=""/><Link className="text-link" to="/">Back to home <ArrowRight size={15}/></Link></div> }
