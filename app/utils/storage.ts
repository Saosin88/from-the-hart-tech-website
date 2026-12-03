/**
 * Single source of truth for the Storage no-access copy, shared by the
 * no-access component and the storage API's 403 branch so the two cannot drift.
 * UX only — the Storage service's 403 remains the authoritative gate.
 */
export const STORAGE_NO_ACCESS_MESSAGE = 'You don\'t have access to storage'
