import mongoose from 'mongoose'
import { options } from './schemaOptions.js'

const messageSchema = new mongoose.Schema(
  {
    from: { type: String, enum: ['company', 'assistant'], required: true },
    text: { type: String, required: true, maxlength: 2000 },
    at: { type: Date, default: Date.now },
    changes: { type: [mongoose.Schema.Types.Mixed], default: [] }, // [{ id, label, undo }]
  },
  { _id: true, toJSON: { virtuals: true, versionKey: false, transform: (d, r) => { delete r._id } } },
)

// The shortlist assistant conversation for one posting.
const assistantChatSchema = new mongoose.Schema(
  {
    listingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', required: true, unique: true },
    messages: { type: [messageSchema], default: [] },
  },
  options,
)

export default mongoose.model('AssistantChat', assistantChatSchema)
