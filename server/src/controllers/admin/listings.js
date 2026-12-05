import Listing from '../../models/Listing.js'
import { audit } from '../../services/audit.js'
import { notify } from '../../services/notify.js'
import { POSTING_STATUS } from '../../utils/constants.js'
import { conflict } from '../../utils/HttpError.js'
import { containsText, missingOrConflict, paginate } from './helpers.js'

// GET /api/admin/listings?status&source&type&q&page&limit (FR-AD3) - every status, newest first
export async function listAllListings(req, res) {
  const { status, source, type, q, page, limit } = req.query
  const filter = {}
  if (status) filter.status = status
  if (source) filter.source = source
  if (type) filter.trainingType = type
  if (q) filter.$or = [{ title: containsText(q) }, { companyName: containsText(q) }]
  res.json(await paginate(Listing, filter, { page, limit, sort: { postedAt: -1 }, populate: ['company', 'name'] }))
}

// POST /api/admin/listings/:id/remove { reason } (FR-AD3) - hidden from students, the company sees the reason
export async function removeListing(req, res) {
  const { reason } = req.body
  const listing = await Listing.findOneAndUpdate(
    { _id: req.params.id, status: { $ne: POSTING_STATUS.REMOVED } },
    { status: POSTING_STATUS.REMOVED, removedReason: reason },
    { returnDocument: 'after' },
  )
  if (!listing) await missingOrConflict(Listing, { _id: req.params.id }, 'Listing', conflict('This posting is already removed.'))

  await Promise.all([
    listing.companyId &&
      notify({
        userId: listing.companyId,
        type: 'system',
        title: 'Removed by admin',
        message: `Your posting "${listing.title}" was removed. Reason: ${reason}`,
        link: '/company/postings',
      }),
    audit(req.user, 'Posting removed', `${listing.title} (${listing.companyName}) - ${reason}`),
  ])
  res.json(listing)
}
