import mongoose from 'mongoose'
import { APP_STATUS } from '../utils/constants.js'
import { historySchema } from './Application.js'
import { options } from './schemaOptions.js'

// An application the student made on another website and tracks by hand (FR-S9).
const externalApplicationSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    company: { type: String, required: true, trim: true, maxlength: 120 },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    link: { type: String, default: '' },
    appliedAt: { type: Date, required: true },
    status: { type: String, enum: Object.values(APP_STATUS), default: APP_STATUS.APPLIED },
    notes: { type: String, default: '', maxlength: 2000 },
    fromListingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', default: null },
    history: { type: [historySchema], default: [] },
  },
  options,
)

externalApplicationSchema.index({ studentId: 1, appliedAt: -1 })

export default mongoose.model('ExternalApplication', externalApplicationSchema)
