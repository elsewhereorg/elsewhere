import { useState } from 'react'
import { apiRequest } from '../lib/api'
import { MoreHorizontal } from './icons'

type FeedbackKind = 'not_interested' | 'hide_author' | 'mute_topic'

export function RecommendationMenu({ contentType, contentId, authorId, contentText, onApplied, className = '' }: {
  contentType: 'post' | 'moment'
  contentId: number
  authorId: number
  contentText: string
  onApplied: (kind: FeedbackKind, controlId: number, topic?: string) => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [topicOpen, setTopicOpen] = useState(false)
  const [topic, setTopic] = useState(contentText.match(/#([\p{L}\p{N}_-]{2,})/u)?.[1] || '')
  const [why, setWhy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const apply = async (kind: FeedbackKind, extra: Record<string, unknown> = {}) => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const result = await apiRequest<{ id: number; topic?: string }>('/recommendation-controls/', {
        method: 'POST',
        body: JSON.stringify({ kind, ...(kind === 'not_interested' ? { [contentType]: contentId } : {}), ...(kind === 'hide_author' ? { author: authorId } : {}), ...extra }),
      })
      onApplied(kind, result.id, result.topic)
      setOpen(false); setTopicOpen(false)
    } catch { setError('Your recommendation preference could not be saved.') }
    finally { setBusy(false) }
  }

  return <div className={`rec-menu ${className}`} onClick={event => event.stopPropagation()}>
    <button type="button" className="rec-menu-trigger" aria-label="Recommendation options" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><MoreHorizontal size={18}/></button>
    {open && <>
      <button type="button" className="rec-menu-backdrop" aria-label="Close recommendation options" tabIndex={-1} onClick={() => setOpen(false)}/>
      <div className="rec-menu-panel" role="menu">
        <button type="button" role="menuitem" disabled={busy} onClick={() => void apply('not_interested')}>Not interested</button>
        <button type="button" role="menuitem" disabled={busy} onClick={() => void apply('hide_author')}>Hide this author</button>
        <button type="button" role="menuitem" disabled={busy} onClick={() => setTopicOpen(value => !value)}>Mute a topic</button>
        {topicOpen && <form className="rec-topic-form" onSubmit={event => { event.preventDefault(); void apply('mute_topic', { topic }) }}>
          <input aria-label="Topic to mute" maxLength={60} value={topic} onChange={event => setTopic(event.target.value)} placeholder="e.g. photography" autoFocus/>
          <button type="submit" disabled={busy || topic.trim().length < 2}>Mute</button>
        </form>}
        <button type="button" role="menuitem" onClick={() => setWhy(value => !value)}>Why am I seeing this?</button>
        {why && <p className="rec-menu-explanation">Your For you feed considers topics in posts and Moments you like or save, accounts you follow, and recent activity. You can adjust it with these controls.</p>}
        {error && <p className="rec-menu-error" role="alert">{error}</p>}
      </div>
    </>}
  </div>
}
