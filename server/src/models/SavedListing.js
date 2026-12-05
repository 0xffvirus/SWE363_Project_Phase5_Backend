import mongoose from 'mongoose'
import { options } from './schemaOptions.js'

// A listing a student saved, with an optional deadline reminder (FR-S7).
const savedListingSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    listingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', required: true },
    savedAt: { type: Date, default: Date.now },
    reminder: { type: Boolean, default: true },
    reminderSentFor: { type: Date, default: null }, // the deadline a reminder was already sent for
  },
  options,
)

savedListingSchema.virtual('listing', { ref: 'Listing', localField: 'listingId', foreignField: '_id', justOne: true })
savedListingSchema.index({ studentId: 1, listingId: 1 }, { unique: true })
savedListingSchema.index({ listingId: 1, reminder: 1 })

export default mongoose.model('SavedListing', savedListingSchema, 'saved')
