import AuditLog from '../../models/AuditLog.js'
import { paginate } from './helpers.js'

// GET /api/admin/audit-log?page&limit - newest first
export async function listAuditLog(req, res) {
  res.json(await paginate(AuditLog, {}, { ...req.query, sort: { at: -1, _id: -1 } }))
}
