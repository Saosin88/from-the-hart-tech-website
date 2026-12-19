const CORRELATION_ID_KEY = 'x_correlation_id'

/**
 * Domain-agnostic fetch wrapper: echoes the session's correlation ID
 * (`X-Correlation-Id`) on the request and persists the response's value back
 * to sessionStorage, so the same session ID survives across API calls.
 */
export async function correlatedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers)
  if (import.meta.client) {
    try {
      const correlationId = sessionStorage.getItem(CORRELATION_ID_KEY)
      if (correlationId) headers.set('X-Correlation-Id', correlationId)
    } catch {
      // sessionStorage unavailable — no echo
    }
  }

  const response = await fetch(input, { ...init, headers })

  if (import.meta.client) {
    const correlationId = response.headers.get('X-Correlation-Id')
    if (correlationId) {
      try {
        sessionStorage.setItem(CORRELATION_ID_KEY, correlationId)
      } catch {
        // sessionStorage unavailable — no persistence
      }
    }
  }

  return response
}
