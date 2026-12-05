import Account from '../models/Account.js'
import Application from '../models/Application.js'
import Company from '../models/Company.js'
import Listing from '../models/Listing.js'
import Student from '../models/Student.js'
import { syncCompanyName } from '../services/applications.js'
import { notify } from '../services/notify.js'
import { ACCOUNT_STATUS, APP_STATUS, POSTING_STATUS, ROLES } from '../utils/constants.js'
import { conflict, notFound } from '../utils/HttpError.js'
import { COMPANY_CARD_FIELDS } from './listings.controller.js'

const DAY = 24 * 60 * 60 * 1000
// what a company sees of an applicant in lists (no resume, no contact details)
export const APPLICANT_FIELDS = 'name university major academicLevel graduationDate gpa gpaScale skills preferredCities'

/**
 * One aggregation: application counts per listing and status (archived ones kept apart).
 * Returns Map(listingId -> { applicants, shortlisted, byStatus, recent }) where
 *   applicants  = non-withdrawn (countActiveApplicants), byStatus/recent skip archived (the pages hide them)
 */
export async function countApplications(listingIds, since = new Date(Date.now() - 7 * DAY)) {
  const rows = await Application.aggregate([
    { $match: { listingId: { $in: listingIds } } },
    {
      $group: {
        _id: { listingId: '$listingId', status: '$status', archived: { $eq: ['$archived', true] } },
        count: { $sum: 1 },
        recent: { $sum: { $cond: [{ $gte: ['$appliedAt', since] }, 1, 0] } },
      },
    },
  ])
  const empty = () => ({ applicants: 0, shortlisted: 0, recent: 0, byStatus: Object.fromEntries(Object.values(APP_STATUS).map((s) => [s, 0])) })
  const counts = new Map(listingIds.map((id) => [String(id), empty()]))
  for (const { _id, count, recent } of rows) {
    const c = counts.get(String(_id.listingId))
    if (_id.status !== APP_STATUS.WITHDRAWN) c.applicants += count
    if (_id.status === APP_STATUS.SHORT_LISTED) c.shortlisted += count
    if (_id.archived) continue
    c.byStatus[_id.status] += count
    c.recent += recent
  }
  return counts
}

const withCounts = (listing, counts) => {
  const { recent, ...c } = counts.get(String(listing._id)) // eslint-disable-line no-unused-vars
  return { ...listing.toJSON(), ...c }
}

// GET /api/companies/me (FR-C1)
export async function getMe(req, res) {
  const company = await Company.findById(req.user._id)
  if (!company) throw notFound('Company')
  res.json(company)
}

// PATCH /api/companies/me (FR-C1)
export async function updateMe(req, res) {
  const company = await Company.findByIdAndUpdate(req.user._id, req.body, { returnDocument: 'after', runValidators: true })
  if (!company) throw notFound('Company')
  res.json(company)
}

// POST /api/companies/me/resubmit (FR-A2) - a rejected company fixes its details and asks again
export async function resubmit(req, res) {
  if (req.user.status !== ACCOUNT_STATUS.REJECTED) throw conflict('Only a rejected request can be resubmitted.')
  const { name, crNumber } = req.body
  if (await Company.exists({ crNumber, _id: { $ne: req.user._id } })) {
    throw conflict('This CR number is already registered.', [{ field: 'crNumber', message: 'This CR number is already registered.' }])
  }

  const company = await Company.findByIdAndUpdate(req.user._id, { ...req.body, submittedAt: new Date() }, { returnDocument: 'after', runValidators: true })
  if (!company) throw notFound('Company')
  req.user.set({ name, status: ACCOUNT_STATUS.PENDING, rejectReason: '' })
  await Promise.all([req.user.save(), syncCompanyName(company._id, name)])

  const admins = await Account.find({ role: ROLES.ADMIN, status: ACCOUNT_STATUS.ACTIVE }).select('_id').lean()
  if (admins.length) {
    await notify(
      admins.map((a) => ({
        userId: a._id,
        type: 'system',
        title: 'Company request resubmitted',
        message: `${name} updated its details and is waiting for approval.`,
        link: '/admin/company-requests',
      })),
    )
  }
  res.json({ user: req.user, profile: company })
}

// GET /api/companies/:id - public profile of an approved company with its open listings
export async function getPublicProfile(req, res) {
  const active = await Account.exists({ _id: req.params.id, role: ROLES.COMPANY, status: ACCOUNT_STATUS.ACTIVE })
  if (!active) throw notFound('Company')
  const [company, listings] = await Promise.all([
    Company.findById(req.params.id).select(`${COMPANY_CARD_FIELDS} logo description`),
    Listing.find({ companyId: req.params.id, status: POSTING_STATUS.OPEN, deadline: { $gt: new Date() } }).sort({ postedAt: -1 }),
  ])
  if (!company) throw notFound('Company')
  res.json({ company, listings })
}

// GET /api/companies/:id/logo - the logo image itself, cacheable, so lists don't have to carry it
export async function getLogo(req, res) {
  const company = await Company.findById(req.params.id).select('logo').lean()
  const match = company?.logo?.match(/^data:(image\/[\w.+-]+);base64,(.+)$/)
  if (!match) throw notFound('Logo')
  res.type(match[1]).set('Cache-Control', 'public, max-age=3600').send(Buffer.from(match[2], 'base64'))
}

const SORTS = { newest: { postedAt: -1 }, deadline: { deadline: 1 }, applicants: { postedAt: -1 } }

// GET /api/companies/me/listings (FR-C3) - every status, with applicant counts and tab counts
export async function myListings(req, res) {
  const { status, sort } = req.query
  const all = await Listing.find({ companyId: req.user._id }).sort(SORTS[sort])
  const tabs = { all: all.length, ...Object.fromEntries(Object.values(POSTING_STATUS).map((s) => [s, 0])) }
  all.forEach((l) => tabs[l.status]++)

  const listings = status ? all.filter((l) => l.status === status) : all
  const counts = await countApplications(listings.map((l) => l._id))
  const data = listings.map((l) => withCounts(l, counts))
  if (sort === 'applicants') data.sort((a, b) => b.applicants - a.applicants)
  res.json({ data, counts: tabs })
}

// GET /api/companies/me/dashboard (FR-C3, FR-C4) - the numbers companyStats() shows
export async function dashboard(req, res) {
  const listings = await Listing.find({ companyId: req.user._id }).sort({ postedAt: -1 })
  const ids = listings.map((l) => l._id)
  const [counts, recentApplicants] = await Promise.all([
    countApplications(ids),
    Application.find({ listingId: { $in: ids }, archived: { $ne: true }, status: { $ne: APP_STATUS.WITHDRAWN } })
      .sort({ appliedAt: -1 })
      .limit(5)
      .populate('student', 'name university major')
      .populate('listing', 'title'),
  ])

  const sum = (fn) => [...counts.values()].reduce((n, c) => n + fn(c), 0)
  const monthAgo = Date.now() - 30 * DAY
  const stats = {
    activePostings: listings.filter((l) => l.status === POSTING_STATUS.OPEN).length,
    totalApplicants: sum((c) => Object.values(c.byStatus).reduce((a, b) => a + b, 0) - c.byStatus[APP_STATUS.WITHDRAWN]),
    awaitingReview: sum((c) => c.byStatus[APP_STATUS.UNDER_REVIEW]),
    shortlisted: sum((c) => c.byStatus[APP_STATUS.SHORT_LISTED]),
    recentlyPosted: listings.filter((l) => l.postedAt.getTime() >= monthAgo).length,
    recentlyApplied: sum((c) => c.recent),
    shortlistedRoles: [...counts.values()].filter((c) => c.byStatus[APP_STATUS.SHORT_LISTED] > 0).length,
  }
  const performance = listings
    .map((l) => ({ listing: { id: l.id, title: l.title, status: l.status }, count: Object.values(counts.get(l.id).byStatus).reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.count - a.count)

  res.json({ stats, recentApplicants, performance, latestPostings: listings.slice(0, 5).map((l) => withCounts(l, counts)) })
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// GET /api/companies/me/applications (FR-C5) - applicants across all own postings, searchable by name
export async function myApplications(req, res) {
  const { q, status, listingId, page, limit } = req.query
  const listingFilter = { companyId: req.user._id, ...(listingId ? { _id: listingId } : {}) }
  const ids = (await Listing.find(listingFilter).select('_id').lean()).map((l) => l._id)

  const filter = { listingId: { $in: ids }, archived: { $ne: true } }
  if (status) filter.status = status
  if (q) {
    const applicantIds = await Application.distinct('studentId', { listingId: { $in: ids } })
    const students = await Student.find({ _id: { $in: applicantIds }, name: { $regex: escapeRegex(q), $options: 'i' } })
      .select('_id')
      .lean()
    filter.studentId = { $in: students.map((s) => s._id) }
  }

  const [data, total] = await Promise.all([
    Application.find(filter)
      .sort({ appliedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('student', APPLICANT_FIELDS)
      .populate('listing', 'title status'),
    Application.countDocuments(filter),
  ])
  res.json({ data, page, limit, total, totalPages: Math.ceil(total / limit) })
}
