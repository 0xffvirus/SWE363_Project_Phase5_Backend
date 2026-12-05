import ExternalSource from '../../models/ExternalSource.js'
import { audit } from '../../services/audit.js'
import { notFound } from '../../utils/HttpError.js'

// GET /api/admin/external-sources (FR-AD5)
export async function listSources(req, res) {
  res.json({ data: await ExternalSource.find().sort({ name: 1 }) })
}

// PATCH /api/admin/external-sources/:id { status?, schedule? } (FR-AD5) - a disabled source stops importing; its listings stay
export async function updateSource(req, res) {
  const { status, schedule } = req.body
  const source = await ExternalSource.findByIdAndUpdate(req.params.id, req.body, { returnDocument: 'after', runValidators: true })
  if (!source) throw notFound('External source')
  await Promise.all([
    status && audit(req.user, status === 'enabled' ? 'Source enabled' : 'Source disabled', source.name),
    schedule && audit(req.user, 'Source schedule changed', `${source.name} - ${schedule}`),
  ])
  res.json(source)
}
