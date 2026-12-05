import AuditLog from '../models/AuditLog.js'

// actor = the Account doing it (req.user), or null for automatic system actions
export function audit(actor, action, details = '') {
  return AuditLog.create({ action, details, by: actor?._id ?? null, byName: actor?.name ?? 'System' })
}
