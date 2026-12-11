/**
 * Shared entitlement gate for every Storage page: no entitlement → no-access,
 * no acting Identity → login, and a mismatched `owner` URL segment is replaced
 * with the acting Identity's before any storage request can fire (AC-39).
 */
export function useStorageGuard() {
  const authController = useAuthController()
  const noAccess = ref(false)

  function check(expectedOwner?: string): string | null {
    if (!authController.canUseStorage()) {
      noAccess.value = true
      return null
    }

    const actingId = authController.getActingIdentity()
    if (!actingId) {
      navigateTo('/auth/login')
      return null
    }

    if (expectedOwner !== undefined && expectedOwner !== actingId) {
      navigateTo(`/storage/${actingId}/`, { replace: true })
      return null
    }

    return actingId
  }

  return { noAccess, check }
}
