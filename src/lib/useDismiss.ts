import { useEffect, useRef, type RefObject } from 'react'

/**
 * Close a popover/menu when Escape is pressed or the pointer goes down outside it.
 * Pass every element that counts as "inside" (the panel and its trigger), so that
 * clicking the trigger toggles the panel instead of closing and immediately reopening it.
 */
export function useDismiss(open: boolean, onClose: () => void, inside: ReadonlyArray<RefObject<Element | null>>) {
  const closeRef = useRef(onClose)
  const insideRef = useRef(inside)
  useEffect(() => { closeRef.current = onClose; insideRef.current = inside })
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && insideRef.current.some(ref => ref.current?.contains(target))) return
      closeRef.current()
    }
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeRef.current() }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])
}
