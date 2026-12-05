import mongoose from 'mongoose'
import { APP_STATUS } from '../utils/constants.js'
import { options } from './schemaOptions.js'

export const historySchema = new mongoose.Schema(
  {
    status: { type: String, enum: Object.values(APP_STATUS), required: true },
    at: { type: Date, default: Date.now },
    note: { type: String, default: '' },
  },
  { _id: false },
)

// An application made through InternConnect (FR-S5). One per student per listing, even after withdrawing.
const applicationSchema = new mongoose.Schema(
  {
    listingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    status: { type: String, enum: Object.values(APP_STATUS), default: APP_STATUS.APPLIED },
    appliedAt: { type: Date, default: Date.now },
    answers: { type: Map, of: String, default: {} }, // { [questionId]: 'Yes' | 'No' | text }
    history: { type: [historySchema], default: [] },
    archived: { type: Boolean, default: false }, // set when the student is suspended
  },
  options,
)

applicationSchema.virtual('listing', { ref: 'Listing', localField: 'listingId', foreignField: '_id', justOne: true })
applicationSchema.virtual('student', { ref: 'Student', localField: 'studentId', foreignField: '_id', justOne: true })

applicationSchema.index({ listingId: 1, studentId: 1 }, { unique: true })
applicationSchema.index({ studentId: 1, appliedAt: -1 })
applicationSchema.index({ listingId: 1, status: 1 })

export default mongoose.model('Application', applicationSchema)
