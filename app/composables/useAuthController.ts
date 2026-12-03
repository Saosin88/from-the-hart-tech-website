import { jwtDecode } from 'jwt-decode'
import type { AuthResult, DecodedIdToken, LoginResponse, RegisterResponse, VerifyEmailResponse, RefreshTokenResponse } from '~/app/types/auth'

declare global {
  interface Window {
    /** Namespaced HMR-safe markers (not reactive). */
    __fth__?: {
      idTokenStorageSync?: boolean
      setIdTokenFromStorage?: (value: string | null) => void
    }
  }
}

const idToken = ref<string | null>(null)
const tokenRefreshLoading = ref(false)

// Hoisted: shared by the emailVerified computed and all callers.
function decodeToken(token: string): DecodedIdToken | null {
  try {
    return jwtDecode<DecodedIdToken>(token)
  } catch {
    return null
  }
}

// Eager client-only hydrate: keeps the computed getter pure.
if (import.meta.client) {
  idToken.value = localStorage.getItem('id_token')
}

// Derived from idToken — its only writer.
const emailVerified = computed<boolean>(() => {
  const token = idToken.value
  if (!token) return false
  const decoded = decodeToken(token)
  return decoded?.email_verified === true
})

// Cross-tab sync: `storage` fires only in OTHER tabs; marker blocks HMR double-registration.
if (import.meta.client) {
  const ns = (window.__fth__ = window.__fth__ || {})
  ns.setIdTokenFromStorage = (value) => {
    // React only, never write; normalise '' → null.
    idToken.value = value || null
  }
  if (!ns.idTokenStorageSync) {
    ns.idTokenStorageSync = true
    window.addEventListener('storage', (event) => {
      // Key + storageArea scoped (sessionStorage also fires this event).
      if (event.key === 'id_token' && event.storageArea === localStorage) {
        window.__fth__?.setIdTokenFromStorage?.(event.newValue)
      }
    })
  }
}

export function useAuthController() {
  const api = useAuthAPI()

  function setTokenRefreshLoading(value: boolean) {
    tokenRefreshLoading.value = value
  }

  function getIdToken(): string | null {
    return idToken.value
  }

  function hasIdToken(): boolean {
    return !!getIdToken()
  }

  function setIdToken(token: string): void {
    if (import.meta.client && token) {
      idToken.value = token
      localStorage.setItem('id_token', token)
    }
  }

  function clearIdToken(): void {
    if (import.meta.client) {
      localStorage.removeItem('id_token')
    }
    idToken.value = null
  }

  function isIdTokenValid(): boolean {
    const token = getIdToken()
    if (!token) return false

    const decoded = decodeToken(token)
    if (!decoded) return false

    const currentTime = Date.now() / 1000
    return decoded.exp ? decoded.exp > currentTime : false
  }

  function isEmailVerified(): boolean {
    // Imperative alias preserved for the Route Guard's unchanged contract.
    return emailVerified.value
  }

  function getPrincipalEmail(): string | null {
    const token = getIdToken()
    if (!token) return null

    const decoded = decodeToken(token)
    if (!decoded) return null

    return decoded.email || null
  }

  function getPrincipalID(): string | null {
    const token = getIdToken()
    if (!token) return null

    const decoded = decodeToken(token)
    if (!decoded) return null

    return decoded.user_id || null
  }

  function getActingIdentity(): string | null {
    const token = getIdToken()
    if (!token) return null

    const decoded = decodeToken(token)
    if (!decoded) return null

    return decoded.acting_identity || null
  }

  /** Top-level `entitlements` claim; absent/non-array == [] (fail closed). */
  function getEntitlements(): string[] {
    const token = getIdToken()
    if (!token) return []

    const decoded = decodeToken(token)
    if (!decoded) return []

    const entitlements = decoded.entitlements
    if (!Array.isArray(entitlements)) return []

    // claim is contractually string[]; drop anything else
    return entitlements.filter((entitlement): entitlement is string => typeof entitlement === 'string')
  }

  /** UX gate for the Storage UI (service 403 is authoritative). */
  function canUseStorage(): boolean {
    return getEntitlements().includes('storage')
  }

  async function register(email: string, password: string, turnstileToken: string): Promise<AuthResult<RegisterResponse>> {
    const response = await api.register(email, password, turnstileToken)
    if (response.success) {
      setIdToken(response.data.idToken)
    }
    return response
  }

  async function login(
    email: string,
    password: string,
    turnstileToken: string,
    returnRefreshToken: boolean = false
  ): Promise<AuthResult<LoginResponse>> {
    const response = await api.login(email, password, turnstileToken, returnRefreshToken)
    if (response.success) {
      setIdToken(response.data.idToken)
    }
    return response
  }

  async function verifyEmail(token: string): Promise<AuthResult<VerifyEmailResponse>> {
    const response = await api.verifyEmail(token)
    if (response.success) {
      setIdToken(response.data.idToken)
    }
    return response
  }

  async function refreshToken(): Promise<AuthResult<RefreshTokenResponse>> {
    const response = await api.refreshToken()
    if (response.success) {
      setIdToken(response.data.idToken)
    } else {
      clearIdToken()
    }
    return response
  }

  async function logout() {
    // capture before clearing so the Auth service can revoke (best-effort)
    const token = getIdToken()
    clearIdToken()
    await api.logout(token)
  }

  return {
    tokenRefreshLoading,
    emailVerified,
    setTokenRefreshLoading,
    getIdToken,
    hasIdToken,
    setIdToken,
    clearIdToken,
    decodeToken,
    isIdTokenValid,
    isEmailVerified,
    getPrincipalEmail,
    getPrincipalID,
    getActingIdentity,
    getEntitlements,
    canUseStorage,
    register,
    login,
    verifyEmail,
    refreshToken,
    logout,
  }
}
