import { useEffect, useRef, useState } from 'react'
import { registerConfirmHost, type PendingConfirm } from '../lib/confirm'
import './confirm.css'

export function ConfirmHost() {
  const [queue, setQueue] = useState<PendingConfirm[]>([])
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const current = queue[0]
  const answerRef = useRef<(confirmed: boolean) => void>(() => {})
  useEffect(() => { answerRef.current = confirmed => { current?.resolve(confirmed); setQueue(items => items.slice(1)) } })

  useEffect(() => {
    registerConfirmHost(request => setQueue(items => [...items, request]))
    return () => registerConfirmHost(null)
  }, [])

  useEffect(() => {
    if (!current) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ;(current.danger ? cancelRef.current : confirmRef.current)?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); answerRef.current(false); return }
      if (event.key !== 'Tab') return
      // Keep focus inside the dialog: two buttons, so Tab simply swaps between them.
      const buttons = [cancelRef.current, confirmRef.current].filter((button): button is HTMLButtonElement => !!button)
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      event.preventDefault()
      buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown); opener?.focus() }
  }, [current])

  if (!current) return null
  return <div className="confirm-backdrop" data-theme={current.theme} onMouseDown={event => { if (event.target === event.currentTarget) answerRef.current(false) }}>
    <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={current.message ? 'confirm-message' : undefined}>
      <h2 id="confirm-title">{current.title}</h2>
      {current.message && <p id="confirm-message">{current.message}</p>}
      <div className="confirm-actions">
        <button type="button" ref={cancelRef} className="confirm-cancel" onClick={() => answerRef.current(false)}>{current.cancelLabel ?? 'Cancel'}</button>
        <button type="button" ref={confirmRef} className={current.danger ? 'confirm-accept confirm-danger' : 'confirm-accept'} onClick={() => answerRef.current(true)}>{current.confirmLabel ?? 'Confirm'}</button>
      </div>
    </div>
  </div>
}
