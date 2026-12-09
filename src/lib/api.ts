const API_ROOT = import.meta.env.VITE_API_ROOT || '/api/v1'
let accessToken: string | null = null
let csrfToken: string | null = null
let refreshInFlight: Promise<string | null> | null = null

export type APIError = Error & { status?: number; details?: unknown }
export type CurrentUser = { id: number; handle: string; display_name: string; bio: string; avatar: string | null; cover: string | null; website: string; is_discoverable: boolean; animations_enabled: boolean; notification_preferences?: Partial<Record<'social' | 'mentions' | 'worlds' | 'moderation' | 'system', boolean>>; email_verified: boolean; onboarding_completed: boolean; is_staff: boolean }

export function apiWebSocketURL(path: string) {
  const apiOrigin = new URL(API_ROOT, window.location.origin)
  apiOrigin.protocol = apiOrigin.protocol === 'https:' ? 'wss:' : 'ws:'
  apiOrigin.pathname = path
  apiOrigin.search = ''
  apiOrigin.hash = ''
  return apiOrigin.toString()
}

export function setAccessToken(token: string | null) {
  accessToken = token
}

async function ensureCSRF() {
  if (csrfToken) return csrfToken
  const response = await fetch(`${API_ROOT}/auth/csrf/`, { credentials: 'include' })
  if (!response.ok) throw new Error('Could not initialize secure session protection.')
  const payload = await response.json() as { csrfToken: string }
  csrfToken = payload.csrfToken
  return csrfToken
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => {
    try {
      const csrf = await ensureCSRF()
      const response = await fetch(`${API_ROOT}/auth/token/refresh/`, {
        method: 'POST', credentials: 'include', headers: { 'X-CSRFToken': csrf },
      })
      if (response.status === 204) { setAccessToken(null); return null }
      if (!response.ok) { setAccessToken(null); return null }
      const payload = await response.json() as { access: string }
      setAccessToken(payload.access)
      return payload.access
    } catch {
      setAccessToken(null)
      return null
    } finally { refreshInFlight = null }
  })()
  return refreshInFlight
}

export async function apiRequest<T>(path: string, init: RequestInit = {}, retryAuth = true): Promise<T> {
  const headers = new Headers(init.headers)
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
  const method = (init.method || 'GET').toUpperCase()
  if (!['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method)) headers.set('X-CSRFToken', await ensureCSRF())
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_ROOT}${path}`, { ...init, credentials: 'include', headers })
  if (response.status === 401 && retryAuth && accessToken && !['/auth/token/', '/auth/token/refresh/', '/auth/logout/', '/auth/csrf/'].includes(path)) {
    if (await refreshAccessToken()) return apiRequest<T>(path, init, false)
  }
  if (response.status === 204) return undefined as T
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(`Elsewhere API request failed (${response.status})`) as APIError
    error.status = response.status
    error.details = payload
    throw error
  }
  return payload as T
}

/** Fetch every page of a DRF-paginated list (capped) instead of silently stopping at page one. */
export async function apiRequestAllPages<T>(path: string, maxPages = 20): Promise<T[]> {
  const items: T[] = []
  for (let page = 1; page <= maxPages; page++) {
    const separator = path.includes('?') ? '&' : '?'
    const data = await apiRequest<{ results: T[]; next: string | null } | T[]>(page === 1 ? path : `${path}${separator}page=${page}`)
    if (Array.isArray(data)) return data
    items.push(...data.results)
    if (!data.next) break
  }
  return items
}

export function registerAccount(input: { email: string; username: string; handle: string; display_name?: string; password: string }) {
  return apiRequest<{ detail: string; email_verification_required: boolean }>('/auth/register/', { method: 'POST', body: JSON.stringify(input) })
}

export async function signIn(email: string, password: string): Promise<{ access: string }> {
  await ensureCSRF()
  const tokens = await apiRequest<{ access: string }>('/auth/token/', { method: 'POST', body: JSON.stringify({ email, password }) })
  setAccessToken(tokens.access)
  return tokens
}

export async function restoreSession(): Promise<CurrentUser | null> {
  await ensureCSRF()
  const access = await refreshAccessToken()
  if (!access) return null
  return apiRequest<CurrentUser>('/auth/me/')
}

export async function signOut() {
  try {
    await apiRequest<void>('/auth/logout/', { method: 'POST' }, false)
  } finally { setAccessToken(null) }
}

export function requestPasswordReset(email: string) {
  return apiRequest<{ detail: string }>('/auth/password-reset/', { method: 'POST', body: JSON.stringify({ email }) })
}

export function confirmPasswordReset(input: { uid: string; token: string; password: string }) {
  return apiRequest<{ detail: string }>('/auth/password-reset/confirm/', { method: 'POST', body: JSON.stringify(input) })
}

export function verifyEmail(input: { uid: string; token: string }) {
  return apiRequest<{ detail: string }>('/auth/verify-email/', { method: 'POST', body: JSON.stringify(input) })
}
