import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PostBody } from './Markdown'
import { Quote, Repeat } from './icons'
import { useDismiss } from '../lib/useDismiss'
import { isUnavailable, type PostAuthor, type SharedPost } from '../lib/reposts'

export function RepostedBy({ author }: { author: PostAuthor }) {
  return <p className="reposted-by"><Repeat size={14}/><Link to={`/profiles/${author.handle}`} onClick={event => event.stopPropagation()}>{author.display_name || `@${author.handle}`}</Link> reposted</p>
}

/** The original post embedded inside a quote, or a notice when it is no longer available. */
export function QuotedPost({ post, linked = true }: { post: SharedPost['reposted_post']; linked?: boolean }) {
  if (!post) return null
  if (isUnavailable(post)) return <div className="quoted-post unavailable">This post is unavailable.</div>
  const inner = <>
    <span className="quoted-post-author">{post.author.avatar ? <img src={post.author.avatar} alt=""/> : <span className="quoted-post-initial">{(post.author.display_name || post.author.handle).slice(0, 1).toUpperCase()}</span>}<strong>{post.author.display_name || post.author.handle}</strong><small>@{post.author.handle}</small></span>
    <PostBody className="quoted-post-body" mentions={!linked} value={post.body.length > 600 ? `${post.body.slice(0, 600)}…` : post.body}/>
  </>
  return linked
    ? <Link className="quoted-post" to={`/posts/${post.id}`} onClick={event => event.stopPropagation()}>{inner}</Link>
    : <div className="quoted-post">{inner}</div>
}

/** Repost / quote control. Only public posts can be shared; the server enforces the same rule. */
export function RepostButton({ post, onRepost, onQuote }: { post: SharedPost; onRepost: (post: SharedPost) => void; onQuote: (post: SharedPost) => void }) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), [buttonRef, menuRef])
  const shareable = post.visibility === 'public'
  return <span className="repost-control" onClick={event => event.stopPropagation()}>
    <button ref={buttonRef} type="button" className={post.reposted ? 'post-action reposted' : 'post-action'} aria-haspopup="menu" aria-expanded={open} disabled={!shareable} title={shareable ? 'Repost or quote' : 'Only public posts can be reposted'} onClick={() => setOpen(value => !value)}>
      <Repeat size={17}/><span>{post.repost_count}</span>
    </button>
    {open && <div ref={menuRef} className="repost-menu" role="menu">
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onRepost(post) }}><Repeat size={15}/>{post.reposted ? 'Undo repost' : 'Repost'}</button>
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onQuote(post) }}><Quote size={15}/>Quote</button>
    </div>}
  </span>
}
