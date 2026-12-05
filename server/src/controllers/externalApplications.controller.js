import ExternalApplication from '../models/ExternalApplication.js'
import { notFound } from '../utils/HttpError.js'

const findMine = (req) => ExternalApplication.findOne({ _id: req.params.id, studentId: req.user._id })

// GET /api/external-applications (FR-S9) - newest first
export async function list(req, res) {
  res.json({ data: await ExternalApplication.find({ studentId: req.user._id }).sort({ appliedAt: -1 }) })
}

// POST /api/external-applications (FR-S9) - history starts with the chosen status on the applied date
export async function create(req, res) {
  const ext = new ExternalApplication({ ...req.body, studentId: req.user._id })
  ext.history.push({ status: ext.status, at: ext.appliedAt })
  await ext.save()
  res.status(201).json(ext)
}

// GET /api/external-applications/:id (FR-S9)
export async function get(req, res) {
  const ext = await findMine(req)
  if (!ext) throw notFound('Application')
  res.json(ext)
}

// PATCH /api/external-applications/:id (FR-S9) - a status change is added to the history
export async function update(req, res) {
  const ext = await findMine(req)
  if (!ext) throw notFound('Application')
  if (req.body.status && req.body.status !== ext.status) ext.history.push({ status: req.body.status, note: 'Updated by you' })
  ext.set(req.body)
  await ext.save()
  res.json(ext)
}

// DELETE /api/external-applications/:id (FR-S9)
export async function remove(req, res) {
  const { deletedCount } = await ExternalApplication.deleteOne({ _id: req.params.id, studentId: req.user._id })
  if (!deletedCount) throw notFound('Application')
  res.status(204).end()
}
