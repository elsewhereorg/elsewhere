import { useRef } from 'react'
import { MoreHorizontal } from './icons'
import { confirmDialog } from '../lib/confirm'
import { useDismiss } from '../lib/useDismiss'

export type PostVisibility = 'public' | 'followers' | 'private'
const visibilityLabels: Record<PostVisibility, string> = { public: 'Everyone', followers: 'Followers', private: 'Only me' }

type Props = {
  postId: number
  visibility: PostVisibility
  /** True while an edit, visibility change or delete for this post is in flight. */
  busy: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: () => void
  onVisibility: (visibility: PostVisibility) => void
  /** Called only after the person confirmed in the dialog. */
  onDelete: () => void
  /** Short result messages such as "Link copied." */
  onNotice: (message: string) => void
}

/** The owner's three-dots menu for a post: edit, copy link, change who can see it, delete. Shared by the feed and the post page. */
export function PostOwnerMenu({ postId, visibility, busy, open, onOpenChange, onEdit, onVisibility, onDelete, onNotice }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  useDismiss(open, () => onOpenChange(false), [rootRef])
  const copyLink = () => {
    onOpenChange(false)
    void navigator.clipboard.writeText(`${window.location.origin}/posts/${postId}`).then(() => onNotice('Link copied.')).catch(() => onNotice('Could not copy the post link.'))
  }
  const requestDelete = async () => {
    onOpenChange(false)
    const confirmed = await confirmDialog({ title: 'Delete this post?', message: 'The post and all of its replies will be removed. This cannot be undone.', confirmLabel: 'Delete post', danger: true })
    if (confirmed) onDelete()
  }
  return <div className="post-owner-menu" ref={rootRef} onClick={event => event.stopPropagation()}>
    <button className="post-owner-menu-trigger" type="button" aria-label="Post options" aria-haspopup="menu" aria-expanded={open} onClick={() => onOpenChange(!open)}><MoreHorizontal size={19}/></button>
    {open && <div className="post-owner-menu-panel" role="menu">
      <button type="button" role="menuitem" onClick={() => { onOpenChange(false); onEdit() }}>Edit post</button>
      <button type="button" role="menuitem" onClick={copyLink}>Copy link</button>
      <div className="post-owner-menu-divider"/>
      <span className="post-owner-menu-label">Who can see this?</span>
      {(Object.keys(visibilityLabels) as PostVisibility[]).map(option => <button key={option} type="button" role="menuitemradio" aria-checked={visibility === option} disabled={busy} onClick={() => { onOpenChange(false); if (option !== visibility) onVisibility(option) }}>{visibilityLabels[option]}{visibility === option ? ' ✓' : ''}</button>)}
      <div className="post-owner-menu-divider"/>
      <button className="danger-action" type="button" role="menuitem" disabled={busy} onClick={() => void requestDelete()}>Delete post</button>
    </div>}
  </div>
}
