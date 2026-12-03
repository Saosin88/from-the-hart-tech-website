import { jwtDecode } from 'jwt-decode'
import type { AuthResult, DecodedIdToken, LoginResponse, RegisterResponse, VerifyEmailResponse, RefreshTokenResponse } from '~/app/types/auth'

declare global {
  interface Window {
    /** Namespaced HMR-safe markers; never a reactive signal. */
    __fth__?: {
      idTokenStorageSync?: boolean
      setIdTokenFromStorage?: (value: string | null) => void
    }
  }
}

const idToken = ref<string | null>(null)
const tokenRefreshLoading = ref(false)

// Pure decoder, hoisted to module scope so the module-level `emailVerified`
// computed (and every existing caller) shares one implementation.
function decodeToken(token: string): DecodedIdToken | null {
  try {
    return jwtDecode<DecodedIdToken>(token)
  } catch {
    return null
  }
}

// Eager client-only hydration. Reading localStorage here (rather than lazily
// inside getIdToken) keeps the computed getter pure — it never mutates a
// reactive dependency while being evaluated.
if (import.meta.client) {
  idToken.value = localStorage.getItem('id_token')
}

// Single reactive source of truth for verification state; cannot drift from
// idToken because idToken is the only writer.
const emailVerified = computed<boolean>(() => {
  const token = idToken.value
  if (!token) return false
  const decoded = decodeToken(token)
  return decoded?.email_verified === true
})

// Cross-tab sync. The `storage` event fires only in OTHER tabs, so the writing
// tab never double-handles. The window marker prevents double registration
// across HMR re-evaluations, and the listener delegates to the freshest setter
// so an HMR-replaced ref can never be orphaned (stale closure).
if (import.meta.client) {
  const ns = (window.__fth__ = window.__fth__ || {})
  ns.setIdTokenFromStorage = (value) => {
    // Never writes localStorage — only reacts to another tab's write.
    // An empty string is normalised to null so the ref stays "string | null".
    idToken.value = value || null
  }
  if (!ns.idTokenStorageSync) {
    ns.idTokenStorageSync = true
    window.addEventListener('storage', (event) => {
      // Scoped to the token key AND localStorage — sessionStorage writes fire
      // storage events too and must not hijack the in-memory token.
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

  /**
   * Reads the current token's top-level `entitlements` claim.
   * Absent or non-array claim == [] (fail closed), per the Auth JWT contract.
   */
  function getEntitlements(): string[] {
    const token = getIdToken()
    if (!token) return []

    const decoded = decodeToken(token)
    if (!decoded) return []

    const entitlements = decoded.entitlements
    if (!Array.isArray(entitlements)) return []

    // The claim is contractually string[]; drop anything else defensively.
    return entitlements.filter((entitlement): entitlement is string => typeof entitlement === 'string')
  }

  /**
   * Single source of truth for "may this Principal use the Storage UI".
   * UX only — the Storage service's 403 remains the authoritative gate.
   * Exact, case-sensitive match on the literal "storage".
   */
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
    // Capture the token BEFORE clearing local state so the Auth service can
    // revoke refresh tokens (best-effort — no token yields no header).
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
