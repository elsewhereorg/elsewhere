import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, MessageCircle } from './components/icons'
import { apiRequest, type APIError } from './lib/api'

type Person = { handle: string; display_name: string }
export type DiscussionReply = { id: number; body: string; author: Person; children: DiscussionReply[] }
export type DiscussionItem = { id: number; title: string; body: string; world: number; author: Person; vote_score: number; viewer_vote: number; reply_count: number; replies: DiscussionReply[]; created_at: string }
export type AnswerItem = { id: number; body: string; is_accepted: boolean; vote_score: number; viewer_vote: number }
export type QuestionItem = { id: number; title: string; body: string; topics: string[]; answers: AnswerItem[]; author: Person & { id: number }; created_at: string }

type ThreadActions = { onChange: () => void; onError: (message: string) => void }
const nameOf = (person: Person) => person.display_name || person.handle
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/* ------------------------------------------------------------- discussions */

export function DiscussionVotes({ discussion, onChange, onError }: { discussion: DiscussionItem } & ThreadActions) {
  const [busy, setBusy] = useState(false)
  const vote = async (value: 1 | -1) => {
    if (busy) return
    setBusy(true); onError('')
    try { await apiRequest(`/discussions/${discussion.id}/vote/`, { method: 'POST', body: JSON.stringify({ value }) }); onChange() }
    catch { onError('Vote could not be saved. Check your World membership and try again.') }
    finally { setBusy(false) }
  }
  return <div className="discussion-vote-controls">
    <button className={discussion.viewer_vote === 1 ? 'vote-control voted' : 'vote-control'} type="button" aria-label="Upvote discussion" aria-pressed={discussion.viewer_vote === 1} disabled={busy} onClick={() => void vote(1)}>↑</button>
    <strong>{discussion.vote_score}</strong>
    <button className={discussion.viewer_vote === -1 ? 'vote-control voted' : 'vote-control'} type="button" aria-label="Downvote discussion" aria-pressed={discussion.viewer_vote === -1} disabled={busy} onClick={() => void vote(-1)}>↓</button>
  </div>
}

/** Replies (nested) and the reply forms of one discussion. */
export function DiscussionThread({ discussion, authenticated, onChange, onError }: { discussion: DiscussionItem; authenticated: boolean } & ThreadActions) {
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const keyOf = (parentId: number | null) => parentId === null ? discussion.id : -parentId
  const reply = async (parentId: number | null = null) => {
    const key = keyOf(parentId)
    const text = drafts[key]?.trim()
    if (!text) return
    onError('')
    try {
      await apiRequest(`/discussions/${discussion.id}/reply/`, { method: 'POST', body: JSON.stringify({ body: text, ...(parentId === null ? {} : { parent: parentId }) }) })
      setDrafts(current => ({ ...current, [key]: '' })); onChange()
    } catch { onError('Reply could not be posted. Check your membership and try again.') }
  }
  const renderReply = (item: DiscussionReply): React.ReactNode => <div className="discussion-reply" key={item.id}>
    <strong>{nameOf(item.author)}</strong>
    <p>{item.body}</p>
    {authenticated && <form className="discussion-reply-form nested-reply-form" onSubmit={event => { event.preventDefault(); void reply(item.id) }}>
      <input value={drafts[keyOf(item.id)] || ''} onChange={event => setDrafts(current => ({ ...current, [keyOf(item.id)]: event.target.value }))} placeholder="Reply to this comment…"/>
      <button type="submit" disabled={!drafts[keyOf(item.id)]?.trim()}>Reply</button>
    </form>}
    {item.children.map(renderReply)}
  </div>
  return <>
    {discussion.replies.map(renderReply)}
    {authenticated && <form className="discussion-reply-form" onSubmit={event => { event.preventDefault(); void reply() }}>
      <input value={drafts[discussion.id] || ''} onChange={event => setDrafts(current => ({ ...current, [discussion.id]: event.target.value }))} placeholder="Write a reply…"/>
      <button type="submit" disabled={!drafts[discussion.id]?.trim()}>Reply</button>
    </form>}
  </>
}

/* --------------------------------------------------------------- questions */

/** Answers (votes, accept) and the answer form of one question. */
export function QuestionThread({ question, authenticated, userId, onChange, onError }: { question: QuestionItem; authenticated: boolean; userId: number | null } & ThreadActions) {
  const [draft, setDraft] = useState('')
  const [voting, setVoting] = useState<number | null>(null)
  const answer = async () => {
    const body = draft.trim()
    if (!body) return
    onError('')
    try { await apiRequest(`/questions/${question.id}/answer/`, { method: 'POST', body: JSON.stringify({ body }) }); setDraft(''); onChange() }
    catch { onError('Answer could not be submitted. Sign in and try again.') }
  }
  const accept = async (answerId: number) => {
    onError('')
    try { await apiRequest(`/questions/${question.id}/accept-answer/`, { method: 'POST', body: JSON.stringify({ answer: answerId }) }); onChange() }
    catch { onError('Only the question author can accept an answer.') }
  }
  const vote = async (answerId: number, value: 1 | -1) => {
    if (!authenticated || voting !== null) return
    setVoting(answerId); onError('')
    try { await apiRequest(`/questions/${question.id}/vote-answer/`, { method: 'POST', body: JSON.stringify({ answer: answerId, value }) }); onChange() }
    catch { onError('Vote could not be saved. Sign in and try again.') }
    finally { setVoting(null) }
  }
  return <>
    {question.answers.map(item => <div className="answer-detail" key={item.id}>
      <div className="answer-vote-controls">
        <button className={item.viewer_vote === 1 ? 'answer-vote voted' : 'answer-vote'} type="button" aria-label="Upvote answer" aria-pressed={item.viewer_vote === 1} disabled={!authenticated || voting === item.id} onClick={() => void vote(item.id, 1)}>↑</button>
        <strong>{item.vote_score}</strong>
        <button className={item.viewer_vote === -1 ? 'answer-vote voted' : 'answer-vote'} type="button" aria-label="Downvote answer" aria-pressed={item.viewer_vote === -1} disabled={!authenticated || voting === item.id} onClick={() => void vote(item.id, -1)}>↓</button>
      </div>
      <p>{item.body}</p>
      {item.is_accepted && <span className="accepted-label"><Check size={13}/> Accepted answer</span>}
      {authenticated && question.author.id === userId && !item.is_accepted && <button type="button" className="toolbar-link" onClick={() => void accept(item.id)}>Accept answer</button>}
    </div>)}
    {authenticated && <form className="discussion-reply-form" onSubmit={event => { event.preventDefault(); void answer() }}>
      <textarea rows={2} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Write an answer…"/>
      <button type="submit" disabled={!draft.trim()}>Answer</button>
    </form>}
  </>
}

/* ------------------------------------------------------------ detail pages */

type ResourceState<T> = { path: string; data: T | null; failure: 'missing' | 'network' | null }

/** Loads one detail resource. A 401/403/404 means it is missing or private; anything else (offline, 5xx) is a retryable failure. */
function useResource<T>(path: string) {
  const [state, setState] = useState<ResourceState<T>>({ path: '', data: null, failure: null })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let active = true
    apiRequest<T>(path).then(data => { if (active) setState({ path, data, failure: null }) }).catch((error: APIError) => {
      if (!active) return
      const missing = error.status === 401 || error.status === 403 || error.status === 404
      // Keep what is already on screen when only a background refresh fails.
      setState(previous => ({ path, data: missing || previous.path !== path ? null : previous.data, failure: missing ? 'missing' : 'network' }))
    })
    return () => { active = false }
  }, [path, tick])
  const settled = state.path === path
  // A retry after a failure goes back to the loading state; a refresh with data on screen stays silent.
  const reload = () => { setState(previous => previous.data ? previous : { path: '', data: null, failure: null }); setTick(value => value + 1) }
  return { data: settled ? state.data : null, loading: !settled, failure: settled ? state.failure : null, reload }
}

function ThreadMissing({ noun, backTo, backLabel }: { noun: string; backTo: string; backLabel: string }) {
  return <div className="page-content experience-page thread-page">
    <Link className="thread-back" to={backTo}><ArrowLeft size={14}/> {backLabel}</Link>
    <h1 className="thread-title">{noun} not found</h1>
    <p className="thread-muted" role="alert">It may have been deleted, or you may not have access to it.</p>
  </div>
}

function ThreadLoadFailed({ noun, backTo, backLabel, onRetry }: { noun: string; backTo: string; backLabel: string; onRetry: () => void }) {
  return <div className="page-content experience-page thread-page">
    <Link className="thread-back" to={backTo}><ArrowLeft size={14}/> {backLabel}</Link>
    <h1 className="thread-title">{noun} could not be loaded</h1>
    <p className="thread-muted" role="alert">Check your connection and try again.</p>
    <button type="button" className="toolbar-link" onClick={onRetry}>Retry</button>
  </div>
}

export function DiscussionDetailPage({ authenticated }: { authenticated: boolean }) {
  const { id = '' } = useParams()
  const { data: discussion, loading, failure, reload } = useResource<DiscussionItem>(`/discussions/${encodeURIComponent(id)}/`)
  const [error, setError] = useState('')
  if (loading) return <div className="page-content experience-page thread-page"><p className="thread-muted" role="status">Loading discussion…</p></div>
  if (!discussion) return failure === 'network' ? <ThreadLoadFailed noun="Discussion" backTo="/discussions" backLabel="Discussions" onRetry={reload}/> : <ThreadMissing noun="Discussion" backTo="/discussions" backLabel="Discussions"/>
  return <div className="page-content experience-page thread-page">
    <Link className="thread-back" to="/discussions"><ArrowLeft size={14}/> Discussions</Link>
    <article className={`thread-detail${authenticated ? ' has-votes' : ''}`}>
      {authenticated && <DiscussionVotes discussion={discussion} onChange={reload} onError={setError}/>}
      <div className="thread-copy">
        <h1 className="thread-title">{discussion.title}</h1>
        <div className="discussion-row-meta"><span>{nameOf(discussion.author)}</span><span>{plural(discussion.reply_count, 'reply', 'replies')}</span><span>{new Date(discussion.created_at).toLocaleDateString()}</span></div>
        <p className="thread-body">{discussion.body}</p>
        {error && <p role="alert" className="form-error">{error}</p>}
        <DiscussionThread discussion={discussion} authenticated={authenticated} onChange={reload} onError={setError}/>
      </div>
    </article>
  </div>
}

export function QuestionDetailPage({ authenticated, userId }: { authenticated: boolean; userId: number | null }) {
  const { id = '' } = useParams()
  const { data: question, loading, failure, reload } = useResource<QuestionItem>(`/questions/${encodeURIComponent(id)}/`)
  const [error, setError] = useState('')
  if (loading) return <div className="page-content experience-page thread-page"><p className="thread-muted" role="status">Loading question…</p></div>
  if (!question) return failure === 'network' ? <ThreadLoadFailed noun="Question" backTo="/answers" backLabel="Answers" onRetry={reload}/> : <ThreadMissing noun="Question" backTo="/answers" backLabel="Answers"/>
  return <div className="page-content experience-page thread-page">
    <Link className="thread-back" to="/answers"><ArrowLeft size={14}/> Answers</Link>
    <article className="thread-detail">
      <div className="thread-copy">
        <h1 className="thread-title">{question.title}</h1>
        <p className="thread-muted">{nameOf(question.author)} · {new Date(question.created_at).toLocaleDateString()}</p>
        <div className="answer-meta"><span><MessageCircle size={13}/>{plural(question.answers.length, 'answer', 'answers')}</span>{question.answers.some(item => item.is_accepted) && <span className="accepted-label"><Check size={13}/> Answer accepted</span>}</div>
        {question.body && <p className="thread-body">{question.body}</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
        <QuestionThread question={question} authenticated={authenticated} userId={userId} onChange={reload} onError={setError}/>
      </div>
    </article>
  </div>
}
