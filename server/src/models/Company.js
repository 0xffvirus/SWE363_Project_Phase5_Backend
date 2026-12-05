import mongoose from 'mongoose'
import { options } from './schemaOptions.js'

// Company profile (FR-A2, FR-C1). _id is the same as the Account _id; approval status lives on the Account.
const companySchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    crNumber: { type: String, required: true, unique: true, match: [/^\d{10}$/, 'CR number must be exactly 10 digits.'] },
    industry: { type: String, default: '' },
    city: { type: String, default: '' },
    email: { type: String, required: true, lowercase: true, trim: true },
    contactPerson: { type: String, default: '' },
    phone: { type: String, default: '' },
    website: { type: String, default: '' },
    description: { type: String, default: '', maxlength: 3000 },
    size: { type: String, default: '' },
    logo: { type: String, default: null }, // image data URL, max 2 MB (checked by the validator)
    submittedAt: { type: Date, default: Date.now },
  },
  options,
)

export default mongoose.model('Company', companySchema)
