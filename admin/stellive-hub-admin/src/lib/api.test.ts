import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import { apiFetch, setUnauthorizedHandler } from './api'
import { checkAdminSession, safeRedirect, signIn, signOut } from './session'

const runtime = vi.hoisted(() => ({ desktop: false, fetch: vi.fn() }))
vi.mock('./runtime', () => ({ isTauri: () => runtime.desktop }))
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: runtime.fetch }))

beforeEach(() => {
  runtime.desktop = false
  runtime.fetch.mockReset().mockImplementation(
    async () =>
      new Response('{}', {
        headers: { 'content-type': 'application/json' },
      })
  )
  vi.stubGlobal('window', { fetch: runtime.fetch })
  useAuthStore.getState().reset()
  useAuthStore.getState().setServerUrl('https://admin.example.com')
  setUnauthorizedHandler(null)
})

afterEach(() => vi.unstubAllGlobals())

describe('admin credential boundary', () => {
  it('uses only the same-origin cookie for web admin requests', async () => {
    useAuthStore.getState().setAdminToken('desktop-token')
    useAuthStore.getState().setInternalToken('internal-token')
    await apiFetch('/v1/admin/hub-events')
    const [url, init] = runtime.fetch.mock.calls[0]
    expect(url).toBe('/v1/admin/hub-events')
    expect(init.credentials).toBe('same-origin')
    expect(init.headers.has('authorization')).toBe(false)
  })

  it('uses the desktop admin bearer only for admin endpoints', async () => {
    runtime.desktop = true
    useAuthStore.getState().setAdminToken('desktop-token')
    useAuthStore.getState().setInternalToken('internal-token')
    await apiFetch('/v1/admin/hub-events')
    const [url, init] = runtime.fetch.mock.calls[0]
    expect(url).toBe('https://admin.example.com/v1/admin/hub-events')
    expect(init.credentials).toBe('omit')
    expect(init.headers.get('authorization')).toBe('Bearer desktop-token')
    await apiFetch('/v1/members')
    expect(runtime.fetch.mock.calls[1][1].headers.has('authorization')).toBe(
      false
    )
  })

  it('requires the separate internal token before sending internal requests', async () => {
    useAuthStore.getState().setAdminToken('desktop-token')
    await expect(apiFetch('/v1/internal/admin/overview')).rejects.toMatchObject(
      {
        code: 'internal_token_missing',
      }
    )
    expect(runtime.fetch).not.toHaveBeenCalled()
    useAuthStore.getState().setInternalToken('internal-token')
    await apiFetch('/v1/internal/admin/overview')
    expect(runtime.fetch.mock.calls[0][1].headers.get('authorization')).toBe(
      'Bearer internal-token'
    )
  })

  it('clears credentials and signals session expiry on an admin 401', async () => {
    const expired = vi.fn()
    setUnauthorizedHandler(expired)
    useAuthStore.getState().setAdminToken('desktop-token')
    useAuthStore.getState().setInternalToken('internal-token')
    runtime.fetch.mockResolvedValueOnce(new Response('{}', { status: 401 }))
    await expect(apiFetch('/v1/admin/hub-events')).rejects.toMatchObject({
      status: 401,
    })
    expect(useAuthStore.getState()).toMatchObject({
      status: 'unauthenticated',
      adminToken: '',
      internalToken: '',
    })
    expect(expired).toHaveBeenCalledOnce()
  })

  it('does not discard the admin session when an internal token is rejected', async () => {
    const expired = vi.fn()
    setUnauthorizedHandler(expired)
    useAuthStore.getState().setStatus('authenticated')
    useAuthStore.getState().setInternalToken('wrong-internal-token')
    runtime.fetch.mockResolvedValueOnce(new Response('{}', { status: 401 }))
    await expect(apiFetch('/v1/internal/admin/overview')).rejects.toMatchObject(
      { status: 401 }
    )
    expect(useAuthStore.getState().status).toBe('authenticated')
    expect(expired).not.toHaveBeenCalled()
  })
})

describe('session lifecycle', () => {
  it('exchanges the web login token for a cookie without storing it', async () => {
    await signIn({ token: '  entered-token  ' })
    const [url, init] = runtime.fetch.mock.calls[0]
    expect(url).toBe('/v1/admin/session')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ token: 'entered-token' })
    expect(useAuthStore.getState()).toMatchObject({
      status: 'authenticated',
      adminToken: '',
    })
  })

  it('forgets a rejected desktop login token', async () => {
    runtime.desktop = true
    runtime.fetch.mockResolvedValueOnce(new Response('{}', { status: 401 }))
    await expect(signIn({ token: 'wrong-token' })).rejects.toMatchObject({
      code: 'invalid_admin_token',
    })
    expect(useAuthStore.getState()).toMatchObject({
      status: 'unauthenticated',
      adminToken: '',
    })
  })

  it('deduplicates concurrent session checks', async () => {
    let resolveResponse!: (response: Response) => void
    runtime.fetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveResponse = resolve
      })
    )
    const first = checkAdminSession({ force: true })
    const second = checkAdminSession({ force: true })
    await vi.waitFor(() => expect(runtime.fetch).toHaveBeenCalledOnce())
    resolveResponse(new Response('{}'))
    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
  })

  it('clears both tokens even if the web logout request fails', async () => {
    useAuthStore.getState().setAdminToken('desktop-token')
    useAuthStore.getState().setInternalToken('internal-token')
    runtime.fetch.mockRejectedValueOnce(new TypeError('offline'))
    await signOut()
    expect(useAuthStore.getState()).toMatchObject({
      status: 'unauthenticated',
      adminToken: '',
      internalToken: '',
    })
  })

  it.each([
    'https://outside.example',
    '//outside.example',
    '/\\outside.example',
    '/sign-in',
    undefined,
  ])('rejects unsafe or looping redirect %s', (target) => {
    expect(safeRedirect(target)).toBe('/')
  })

  it('preserves an in-app redirect with query parameters', () => {
    expect(safeRedirect('/admin/hub-events?category=goods')).toBe(
      '/admin/hub-events?category=goods'
    )
  })
})
