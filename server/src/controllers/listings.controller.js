import Listing from '../models/Listing.js'
import { DURATIONS, POSTING_STATUS } from '../utils/constants.js'
import { notFound } from '../utils/HttpError.js'

const DAY = 24 * 60 * 60 * 1000
// no logo in lists (up to 2 MB each); pages load it from GET /api/companies/:id/logo
export const COMPANY_CARD_FIELDS = 'name industry city size website'

// builds the MongoDB filter for public search (FR-G1, FR-S2); only open listings before their deadline
export function buildSearchFilter({ q, major, city, type, mode, duration, start, pay, source, companyId }, now = new Date()) {
  const filter = { status: POSTING_STATUS.OPEN, deadline: { $gt: now } }
  if (q) filter.$text = { $search: q }
  if (major) filter.majors = major
  if (city) filter.city = city
  if (type) filter.trainingType = type
  if (mode) filter.workMode = mode
  if (pay) filter.paid = pay === 'Paid'
  if (source) filter.source = source
  if (companyId) filter.companyId = companyId
  if (duration) filter.durationWeeks = { $gte: DURATIONS[duration].min, $lte: DURATIONS[duration].max }
  if (start) filter.startDate = { $gte: now, $lte: new Date(now.getTime() + Number(start) * DAY) }
  return filter
}

// GET /api/listings
export async function searchListings(req, res) {
  const { q, sort, page, limit } = req.query
  const filter = buildSearchFilter(req.query)
  const projection = q ? { score: { $meta: 'textScore' } } : {}
  const order =
    q && sort === 'relevance' ? { score: { $meta: 'textScore' } } : sort === 'deadline' ? { deadline: 1 } : { postedAt: -1 }

  const [data, total] = await Promise.all([
    Listing.find(filter, projection)
      .sort(order)
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('company', COMPANY_CARD_FIELDS),
    Listing.countDocuments(filter),
  ])
  res.json({ data, page, limit, total, totalPages: Math.ceil(total / limit) })
}

// GET /api/listings/:id - closed listings stay visible (the page says "closed"); removed ones are gone
export async function getListing(req, res) {
  const listing = await Listing.findOne({ _id: req.params.id, status: { $ne: POSTING_STATUS.REMOVED } }).populate(
    'company',
    `${COMPANY_CARD_FIELDS} logo description`,
  )
  if (!listing) throw notFound('Listing')
  res.json(listing)
}
