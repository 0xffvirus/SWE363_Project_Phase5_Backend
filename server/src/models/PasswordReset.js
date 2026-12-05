import mongoose from 'mongoose'
import { options } from './schemaOptions.js'

// FR-A4 reset link. Only the token's hash is stored; MongoDB deletes the row once it expires.
const passwordResetSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    expiresAt: { type: Date, required: true },
    used: { type: Boolean, default: false },
  },
  options,
)

passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export default mongoose.model('PasswordReset', passwordResetSchema)
