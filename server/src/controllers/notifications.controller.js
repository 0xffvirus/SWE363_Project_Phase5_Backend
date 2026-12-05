import Notification from '../models/Notification.js'
import { notFound } from '../utils/HttpError.js'

// GET /api/notifications?unread=&page=&limit= (FR-S10) - newest first, plus the unread count for the bell
export async function list(req, res) {
  const { unread, page, limit } = req.query
  const filter = { userId: req.user._id }
  if (unread !== undefined) filter.read = !unread
  const [data, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: req.user._id, read: false }),
  ])
  res.json({ data, page, limit, total, totalPages: Math.ceil(total / limit), unreadCount })
}

// PATCH /api/notifications/:id/read (FR-S10)
export async function markRead(req, res) {
  const note = await Notification.findOneAndUpdate({ _id: req.params.id, userId: req.user._id }, { read: true }, { returnDocument: 'after' })
  if (!note) throw notFound('Notification')
  res.json(note)
}

// POST /api/notifications/read-all (FR-S10)
export async function readAll(req, res) {
  const { modifiedCount } = await Notification.updateMany({ userId: req.user._id, read: false }, { read: true })
  res.json({ updated: modifiedCount })
}

// DELETE /api/notifications/:id
export async function remove(req, res) {
  const { deletedCount } = await Notification.deleteOne({ _id: req.params.id, userId: req.user._id })
  if (!deletedCount) throw notFound('Notification')
  res.status(204).end()
}
