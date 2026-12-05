import mongoose from 'mongoose'
import { options } from './schemaOptions.js'

// A listing fetched from an external job source, waiting for admin review (FR-AD4).
const importedListingSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    companyName: { type: String, default: '' },
    city: { type: String, default: '' },
    trainingType: { type: String, default: '' },
    majors: { type: [String], default: [] },
    startDate: { type: Date, default: null },
    deadline: { type: Date, default: null },
    externalUrl: { type: String, default: '' },
    importedAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['new', 'published', 'rejected'], default: 'new' },
    duplicateOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', default: null },
    publishedListingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', default: null },
  },
  options,
)

importedListingSchema.index({ status: 1, importedAt: -1 })

export default mongoose.model('ImportedListing', importedListingSchema)
