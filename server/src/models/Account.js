import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { ACCOUNT_STATUS, ROLES } from '../utils/constants.js'
import { options, toJSON } from './schemaOptions.js'

// Login record for every role. Students and companies share their _id with their profile document.
const accountSchema = new mongoose.Schema(
  {
    role: { type: String, enum: Object.values(ROLES), required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    status: { type: String, enum: Object.values(ACCOUNT_STATUS), default: ACCOUNT_STATUS.ACTIVE },
    rejectReason: { type: String, default: '' },
    suspendReason: { type: String, default: '' },
    statusBeforeSuspend: { type: String, enum: [...Object.values(ACCOUNT_STATUS), null], default: null },
    failedAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    // bumped when the password changes; JWTs carry it, so older tokens stop working (FR-A4)
    sessionVersion: { type: Number, default: 0 },
    verifyTokenHash: { type: String, select: false },
  },
  {
    ...options,
    // secrets never leave the server, even on a freshly created document where select:false doesn't apply
    toJSON: {
      ...toJSON,
      transform: (doc, ret) => {
        toJSON.transform(doc, ret)
        delete ret.passwordHash
        delete ret.verifyTokenHash
        delete ret.sessionVersion
        return ret
      },
    },
  },
)

accountSchema.index({ role: 1, status: 1 })
accountSchema.index({ verifyTokenHash: 1 }, { sparse: true })

const SALT_ROUNDS = process.env.NODE_ENV === 'test' ? 4 : 10

accountSchema.methods.setPassword = async function setPassword(plain) {
  this.passwordHash = await bcrypt.hash(plain, SALT_ROUNDS)
  if (!this.isNew) this.sessionVersion += 1
}

accountSchema.methods.checkPassword = function checkPassword(plain) {
  return bcrypt.compare(plain, this.passwordHash)
}

export default mongoose.model('Account', accountSchema)
