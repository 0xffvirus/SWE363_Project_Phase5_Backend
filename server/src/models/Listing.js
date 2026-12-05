import mongoose from 'mongoose'
import { ACADEMIC_LEVELS, LISTING_SOURCE, POSTING_STATUS, TRAINING_TYPES, WORK_MODES } from '../utils/constants.js'
import { options } from './schemaOptions.js'

const questionSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 300 },
    type: { type: String, enum: ['text', 'yesno'], default: 'text' },
    required: { type: Boolean, default: false },
  },
  { toJSON: { virtuals: true, versionKey: false, transform: (d, r) => { delete r._id } } },
)

// A training posting: posted by a company (internal) or imported from an outside site (external).
const listingSchema = new mongoose.Schema(
  {
    source: { type: String, enum: Object.values(LISTING_SOURCE), default: LISTING_SOURCE.INTERNAL },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null },
    // kept on every listing (copied from the company for internal ones) so search can match it
    companyName: { type: String, default: '' },
    externalUrl: { type: String, default: null },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    summary: { type: String, default: '', maxlength: 300 },
    description: { type: String, default: '', maxlength: 5000 },
    responsibilities: { type: [String], default: [] },
    requirements: { type: [String], default: [] },
    skills: { type: [String], default: [] },
    trainingType: { type: String, enum: [...TRAINING_TYPES, ''], default: '' },
    majors: { type: [String], default: [] },
    academicLevels: { type: [{ type: String, enum: ACADEMIC_LEVELS }], default: [] },
    city: { type: String, default: '' },
    workMode: { type: String, enum: [...WORK_MODES, ''], default: '' },
    durationWeeks: { type: Number, min: 1, max: 104, default: null },
    startDate: { type: Date, default: null },
    deadline: { type: Date, required: true },
    openings: { type: Number, min: 1, default: 1 },
    paid: { type: Boolean, default: false },
    stipend: { type: Number, min: 0, default: null },
    screeningQuestions: { type: [questionSchema], default: [] },
    status: { type: String, enum: Object.values(POSTING_STATUS), default: POSTING_STATUS.OPEN },
    removedReason: { type: String, default: '' },
    suspendedFrom: { type: String, enum: [POSTING_STATUS.OPEN, POSTING_STATUS.CLOSED, null], default: null }, // status before the company was suspended (FR-AD2)
    postedAt: { type: Date, default: Date.now },
    shortlistApprovedAt: { type: Date, default: null },
    finalizedAt: { type: Date, default: null },
  },
  options,
)

listingSchema.virtual('company', { ref: 'Company', localField: 'companyId', foreignField: '_id', justOne: true })

listingSchema.index({ status: 1, deadline: 1 })
listingSchema.index({ companyId: 1, status: 1 })
listingSchema.index(
  { title: 'text', companyName: 'text', skills: 'text', summary: 'text', majors: 'text', city: 'text' },
  { weights: { title: 10, companyName: 8, skills: 6, majors: 3, city: 3, summary: 1 }, name: 'listing_search' },
)

export default mongoose.model('Listing', listingSchema)
