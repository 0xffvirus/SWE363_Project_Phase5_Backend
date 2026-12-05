import mongoose from 'mongoose'
import { NOTIFICATION_TYPES } from '../utils/constants.js'
import { options } from './schemaOptions.js'

const notificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, default: 'system' },
    title: { type: String, required: true },
    message: { type: String, default: '' },
    link: { type: String, default: null }, // a front-end path
    read: { type: Boolean, default: false },
  },
  options,
)

notificationSchema.index({ userId: 1, createdAt: -1 })
notificationSchema.index({ userId: 1, read: 1 })

export default mongoose.model('Notification', notificationSchema)
