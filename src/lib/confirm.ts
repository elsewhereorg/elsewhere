export type ConfirmOptions = {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  /** Styles the confirm button as destructive and puts keyboard focus on Cancel. */
  danger?: boolean
}
export type PendingConfirm = ConfirmOptions & { resolve: (confirmed: boolean) => void; theme: string }

let enqueue: ((request: PendingConfirm) => void) | null = null

/** Called by <ConfirmHost/> when it mounts (and with null when it unmounts). */
export function registerConfirmHost(handler: ((request: PendingConfirm) => void) | null) { enqueue = handler }

/**
 * Asks the person to confirm, in the app's own dialog instead of the browser's.
 * Resolves true on confirm, false on Cancel, Escape or a click outside. Needs <ConfirmHost/> mounted once at the root.
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise(resolve => {
    if (!enqueue) { resolve(false); return }
    // The host sits outside the themed route wrappers, so carry the active theme over to it.
    const theme = document.querySelector('[data-theme]')?.getAttribute('data-theme') ?? 'dark'
    enqueue({ ...options, resolve, theme })
  })
}
