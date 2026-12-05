import mongoose from 'mongoose'
import { options } from './schemaOptions.js'

// An outside job feed the platform imports listings from (FR-AD5).
const externalSourceSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
    schedule: { type: String, default: 'Daily' },
    status: { type: String, enum: ['enabled', 'disabled', 'error'], default: 'enabled' },
    lastSyncAt: { type: Date, default: null },
    imported: { type: Number, default: 0 },
    lastError: { type: String, default: null },
    lastErrorAt: { type: Date, default: null },
  },
  options,
)

export default mongoose.model('ExternalSource', externalSourceSchema)
