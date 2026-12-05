import mongoose from 'mongoose'
import { ACADEMIC_LEVELS, TRAINING_TYPES } from '../utils/constants.js'
import { options } from './schemaOptions.js'

const resumeSchema = new mongoose.Schema(
  {
    fileName: { type: String, required: true },
    // PDF as a data URL; heavy, so only loaded on the resume download route
    dataUrl: { type: String, select: false },
    uploadedAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['analysed', 'pending', 'unreadable'], default: 'analysed' },
  },
  { _id: false },
)

// Student profile (FR-S1). _id is the same as the Account _id.
const studentSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, default: '' },
    university: { type: String, default: '' },
    major: { type: String, default: '' },
    academicLevel: { type: String, enum: [...ACADEMIC_LEVELS, ''], default: '' },
    graduationDate: { type: Date, default: null },
    gpa: { type: Number, min: 0, max: 5, default: null },
    gpaScale: { type: Number, enum: [4, 5], default: 4 },
    skills: { type: [String], default: [] },
    preferredCities: { type: [String], default: [] },
    preferredTypes: { type: [{ type: String, enum: TRAINING_TYPES }], default: [] },
    bio: { type: String, default: '', maxlength: 2000 },
    resume: { type: resumeSchema, default: null },
    notifyStatusUpdates: { type: Boolean, default: true },
  },
  options,
)

studentSchema.path('gpa').validate(function gpaWithinScale(v) {
  return v == null || v <= this.gpaScale
}, 'GPA must not be higher than the GPA scale.')

export default mongoose.model('Student', studentSchema)
