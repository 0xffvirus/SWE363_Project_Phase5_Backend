import mongoose from 'mongoose'
import { RULES } from '../utils/constants.js'
import { options } from './schemaOptions.js'

// A company's shortlist table for one posting (FR-C7). Holds application ids, not student ids.
const shortlistTableSchema = new mongoose.Schema(
  {
    listingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', required: true },
    name: { type: String, required: true, trim: true, maxlength: RULES.TABLE_NAME_MAX },
    applicationIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Application' }], default: [] },
    isShortlist: { type: Boolean, default: false },
    createdBy: { type: String, enum: ['company', 'assistant'], default: 'company' },
    columns: { type: [String], default: undefined },
    sortBy: { type: String, default: undefined },
  },
  options,
)

shortlistTableSchema.index({ listingId: 1, createdAt: 1 })

export default mongoose.model('ShortlistTable', shortlistTableSchema)
