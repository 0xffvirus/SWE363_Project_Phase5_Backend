import mongoose from 'mongoose'
import { options } from './schemaOptions.js'

// "Who did what and when" for admin and shortlist actions.
const auditLogSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null }, // null = the system
    byName: { type: String, default: 'System' },
    details: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { ...options, timestamps: false },
)

auditLogSchema.index({ at: -1 })

export default mongoose.model('AuditLog', auditLogSchema, 'auditlog')
