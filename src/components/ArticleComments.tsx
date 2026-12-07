import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiRequest, type CurrentUser } from '../lib/api'
import { confirmDialog } from '../lib/confirm'
import { PostBody } from './Markdown'

type Comment = {
  id: number
  author: { id: number; handle: string; display_name: string; avatar: string | null }
  parent: number | null
  body: string
  can_delete: boolean
  created_at: string
}

const MAX_LENGTH = 3000

function when(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function Composer({ placeholder, busy, error, onSubmit, onCancel, autoFocus = false }: { placeholder: string; busy: boolean; error: string; onSubmit: (body: string) => Promise<boolean>; onCancel?: () => void; autoFocus?: boolean }) {
  const [body, setBody] = useState('')
  return <form className="article-comment-form" onSubmit={event => { event.preventDefault(); if (!body.trim() || busy) return; void onSubmit(body.trim()).then(ok => { if (ok) setBody('') }) }}>
    <textarea aria-label={placeholder} placeholder={placeholder} rows={3} maxLength={MAX_LENGTH} value={body} autoFocus={autoFocus} onChange={event => setBody(event.target.value)}/>
    <div className="article-comment-form-foot">
      <span>{body.length > MAX_LENGTH - 300 ? `${body.length}/${MAX_LENGTH}` : 'Markdown and @mentions work'}</span>
      {onCancel && <button type="button" className="article-comment-cancel" onClick={onCancel}>Cancel</button>}
      <button type="submit" disabled={!body.trim() || busy}>{busy ? 'Posting…' : 'Post comment'}</button>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </form>
}

/**
 * Comments under a public article, one level of replies deep. `authorId` pins the article,
 * because article slugs are only unique per author.
 */
export function ArticleComments({ slug, authorId, enabled, viewer }: { slug: string; authorId: number | null; enabled: boolean; viewer: CurrentUser | null }) {
  const base = `/blogs/${encodeURIComponent(slug)}/comments/`
  const scope = authorId !== null ? `?author=${authorId}` : ''
  const [comments, setComments] = useState<Comment[]>([])
  const [open, setOpen] = useState(enabled)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replyingTo, setReplyingTo] = useState<number | null>(null)

  const load = useCallback(() => {
    apiRequest<{ comments_enabled: boolean; results: Comment[] }>(`${base}${scope}`)
      .then(result => { setComments(result.results); setOpen(result.comments_enabled); setState('ready') })
      .catch(() => setState('error'))
  }, [base, scope])
  useEffect(() => { load() }, [load])

  const threads = useMemo(() => {
    const roots = comments.filter(comment => comment.parent === null || !comments.some(other => other.id === comment.parent))
    return roots.map(root => ({ root, replies: comments.filter(comment => comment.parent === root.id) }))
  }, [comments])

  const post = async (body: string, parent: number | null) => {
    setBusy(true); setError('')
    try {
      const created = await apiRequest<Comment>(`${base}${scope}`, { method: 'POST', body: JSON.stringify({ body, parent }) })
      setComments(current => [...current, created])
      setReplyingTo(null)
      return true
    } catch (caught) {
      setError((caught as { message?: string }).message || 'Your comment could not be posted.')
      return false
    } finally { setBusy(false) }
  }

  const remove = async (comment: Comment) => {
    if (!await confirmDialog({ title: 'Delete this comment?', message: 'Replies to it are removed too.', confirmLabel: 'Delete', danger: true })) return
    try {
      await apiRequest<void>(`${base}${comment.id}/${scope}`, { method: 'DELETE' })
      setComments(current => current.filter(item => item.id !== comment.id && item.parent !== comment.id))
    } catch { setError('The comment could not be deleted.') }
  }

  const renderComment = (comment: Comment, isReply: boolean) => <li key={comment.id} className={isReply ? 'article-comment reply' : 'article-comment'}>
    <Link className="article-comment-avatar" to={`/profiles/${comment.author.handle}`} aria-hidden="true" tabIndex={-1}>{comment.author.avatar ? <img src={comment.author.avatar} alt=""/> : (comment.author.display_name || comment.author.handle).slice(0, 1).toUpperCase()}</Link>
    <div className="article-comment-main">
      <p className="article-comment-meta"><Link to={`/profiles/${comment.author.handle}`}>{comment.author.display_name || `@${comment.author.handle}`}</Link><time dateTime={comment.created_at}>{when(comment.created_at)}</time></p>
      <PostBody className="article-comment-body" value={comment.body}/>
      <div className="article-comment-actions">
        {!isReply && viewer && open && <button type="button" onClick={() => setReplyingTo(current => current === comment.id ? null : comment.id)}>Reply</button>}
        {comment.can_delete && <button type="button" onClick={() => void remove(comment)}>Delete</button>}
      </div>
    </div>
  </li>

  const count = comments.length
  return <section className="article-comments" aria-labelledby="article-comments-title">
    <h2 id="article-comments-title">{count ? `${count} ${count === 1 ? 'comment' : 'comments'}` : 'Comments'}</h2>
    {open && (viewer
      ? <Composer placeholder="Add a comment" busy={busy && replyingTo === null} error={replyingTo === null ? error : ''} onSubmit={body => post(body, null)}/>
      : <p className="article-comments-note"><Link to="/login">Sign in</Link> to join the conversation.</p>)}
    {!open && <p className="article-comments-note">Comments are turned off for this article.</p>}
    {state === 'loading' && <p className="article-comments-note" role="status">Loading comments…</p>}
    {state === 'error' && <p className="article-comments-note" role="alert">Comments could not be loaded. <button type="button" onClick={() => { setState('loading'); load() }}>Retry</button></p>}
    {state === 'ready' && count === 0 && open && <p className="article-comments-note">No comments yet. Start the conversation.</p>}
    {threads.length > 0 && <ol className="article-comment-list">{threads.map(({ root, replies }) => <li key={root.id} className="article-thread"><ol>
      {renderComment(root, false)}
      {replies.length > 0 && <li className="article-replies"><ol>{replies.map(reply => renderComment(reply, true))}</ol></li>}
      {replyingTo === root.id && <li className="article-reply-composer"><Composer autoFocus placeholder={`Reply to ${root.author.display_name || '@' + root.author.handle}`} busy={busy} error={error} onSubmit={body => post(body, root.id)} onCancel={() => setReplyingTo(null)}/></li>}
    </ol></li>)}</ol>}
  </section>
}
