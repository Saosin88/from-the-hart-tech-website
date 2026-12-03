import type { Result } from './common'

export interface RegisterResponse {
  idToken: string
}

export interface LoginResponse {
  idToken: string
  refreshToken?: string
}

export interface VerifyEmailResponse {
  idToken: string
}

export interface RefreshTokenResponse {
  idToken: string
}

export interface HealthCheckResponse {
  status: string
}

export interface ForgotPasswordResponse {
  message: string
}

export interface ResetPasswordResponse {
  message: string
}

export interface ResendVerificationResponse {
  message: string
}

export interface LogoutResponse {
  message: string
}

export type AuthResult<T> = Result<T>

/**
 * The subset of ID-token claims the website reads. Anything not listed here is
 * still reachable (index signature), but untyped on purpose.
 */
export interface DecodedIdToken {
  exp?: number
  email?: string
  email_verified?: boolean
  user_id?: string
  acting_identity?: string
  /** Free-form capability strings; absent == empty (Auth JWT contract). */
  entitlements?: unknown
  [claim: string]: unknown
}
